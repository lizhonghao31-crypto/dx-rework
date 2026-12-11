import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {isPatternRoot,patternActorCapabilities} from "../pattern-room/order-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const managementRoles=["pattern_room_supervisor","production_management","owner_group"];
const absent=():never=>{throw new ApplicationError("NOT_FOUND","任务不存在或不在授权范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
type Task={ task_id:string; source_id:string; design_style_no:string; customer_code:string|null;
 state:string; assignee_id:string|null; created_at:Date };

export class FirstDevelopmentClerkDispatch {
  constructor(private readonly db:Pool){}

  private async canDispatch(client:Pool|PoolClient,actor:TrustedActorContext,lock=false){
    if(!patternActorCapabilities(actor).includes("todo:view"))return false;
    if(isPatternRoot(actor)){
      if(lock)await lockFirstDevelopmentIdentity(client,actor.actorId);
      return (await client.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[actor.actorId])).rows[0]?.allowed===true;
    }
    for(const role of managementRoles){
      if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(client,actor.actorId,role,lock))return true;
    }
    return false;
  }

  private async work(client:Pool|PoolClient,taskId:string|null,lock=false){
    return (await client.query<Task>(`SELECT t.task_id,s.source_id,s.design_style_no,s.customer_code,t.state,a.assignee_id,t.created_at
      FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      JOIN digital_production_sources s ON s.source_id=a.source_id
      JOIN digital_development_documents d ON d.source_id=s.source_id AND d.task_id=t.task_id AND d.status='published'
      JOIN digital_development_first_publications first ON first.source_id=s.source_id
      JOIN audit_events e ON e.id=first.event_id AND e.entity_id=s.source_id::text
      WHERE t.node_key='development_materials' AND a.task_kind='development_materials'
        AND a.required_role='development_clerk' AND a.production_order_id IS NULL
        AND t.route_version=1 AND t.occurrence=1 AND s.design_style_no IS NOT NULL
        AND e.action='digital_development_first_published' AND e.after_state->>'workflowScope'=$2
        AND ($1::uuid IS NULL OR t.task_id=$1)
        ${lock?"":"AND a.assignee_id IS NULL AND t.state='ready'"}
      ORDER BY t.created_at,t.task_id ${lock?"FOR UPDATE OF s,d,t,a":""}`,[taskId,nativeFirstDevelopmentScope])).rows;
  }

  async unassigned(actor:TrustedActorContext,taskId:string|null=null){
    return await this.canDispatch(this.db,actor)?this.work(this.db,taskId):[];
  }

  async candidates(actor:TrustedActorContext,taskId:string){
    if(!(await this.unassigned(actor,taskId)).length)return absent();
    const rows=(await this.db.query<{id:string;displayName:string}>(`SELECT DISTINCT u.id,u.display_name AS "displayName"
      FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id AND r.revoked_at IS NULL
      WHERE u.enabled AND r.role_code='development_clerk' AND u.id<>$1 ORDER BY u.display_name,u.id`,[actor.actorId])).rows;
    const available=[];
    for(const row of rows)if(await firstDevelopmentActiveRole(this.db,row.id,"development_clerk"))available.push(row);
    return available;
  }

  async assign(actor:TrustedActorContext,taskId:string,assigneeId:string,key:string){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
    const client=await this.db.connect();
    try{
      await client.query("BEGIN");
      const ledger=new TaskLifecycleRepository(client);
      await ledger.holdLifecycleLock();
      if(!await this.canDispatch(client,actor,true))return absent();
      const task=(await this.work(client,taskId,true))[0]??absent();
      const command="first-development-clerk-dispatch:"+taskId;
      const hash=createHash("sha256").update(assigneeId).digest("hex");
      const old=await ledger.readReceipt(actor.actorId,command,key);
      if(old){
        if(old.payload_hash!==hash)return conflict("同一操作标识不能改派给不同人员");
        await client.query("COMMIT");
        return old.response as {taskId:string;assigneeId:string};
      }
      if(task.state!=="ready"||task.assignee_id!==null)return conflict("此原核料任务已分派或不可派，请刷新");
      if(assigneeId===actor.actorId||!await firstDevelopmentActiveRole(client,assigneeId,"development_clerk",true))
        return conflict("请选择其他仍具备原开发文员资格的人员");
      const updated=await client.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1 AND assignee_id IS NULL",[taskId,assigneeId]);
      if(updated.rowCount!==1)return conflict("此原核料任务已分派，请刷新");
      await ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:task.source_id},
        kind:"reassigned",occurredAt:new Date().toISOString(),quality:"现场登记",payload:{previousAssigneeId:null,assigneeId},corrects:null});
      await client.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,'digital_task_reassigned','digital_task',$4,$5,$6)`,
        [randomUUID(),actor.requestId,actor.actorId,taskId,JSON.stringify({assigneeId:null}),JSON.stringify({assigneeId})]);
      const result={taskId,assigneeId};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }
}

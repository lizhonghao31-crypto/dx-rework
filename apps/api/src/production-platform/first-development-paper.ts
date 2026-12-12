import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {TechnicalArtifactBodySchema,type FirstPaperComplete,type SaveTechnicalArtifact,type TechnicalArtifact} from "@dx-rework/contracts/first-development-paper";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {prepareInitialCraftPosition} from "./native-initial-craft-flow.js";
import {nativeBoardTask} from "./native-board-scope.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole,readFirstDevelopmentFixedCutter} from "./first-development-settings.js";
import {releaseFirstDevelopmentCutter} from "./development-first-handoffs.js";
import {withoutDevelopmentPrices} from "./first-development-worker-document.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const absent=():never=>{throw new ApplicationError("NOT_FOUND","纸样任务不在本人原轮次的授权范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_TECHNICAL_CONFLICT",message,409);};
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
type Scope={task_id:string;state:string;route_instance_id:string;route_version:number;version:number;document:unknown;design_style_no:string;customer_code:string|null};
type ArtifactRow={artifact_set_id:string;version:number;task_id:string;document_version:number;document_fingerprint:string;status:"draft"|"published";body:unknown;created_by:string;created_at:Date};
export function technicalDocumentFingerprint(d:DevelopmentDocument){
  return hash({unit:d.unit,sizes:d.sizes,measurements:d.measurements,craft:d.craft,washing:d.washing,
    interlining:d.interlining,placketInterlining:d.placketInterlining,stitchDensity:d.stitchDensity,
    materials:d.materials.map(m=>({id:m.materialId,category:m.category,name:m.name,specification:m.specification,width:m.width,
      weight:m.weight,composition:m.composition,color:m.color})).sort((a,b)=>a.id.localeCompare(b.id))});
}
export class FirstDevelopmentPaper{
  constructor(private readonly db:Pool,private readonly now:()=>Date=()=>new Date()){}
  private async scope(db:PoolClient,actor:TrustedActorContext,source:string,task:string|undefined,lock:boolean):Promise<Scope>{
    if(!actor.actorRoles.includes("pattern_room_worker")||!actor.authorizationCapabilities?.includes("todo:view"))return absent();
    const current=(await db.query<Scope>(`SELECT t.task_id,t.state,t.route_instance_id,t.route_version,d.version,d.document,s.design_style_no,s.customer_code
      FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
      JOIN digital_development_first_publications first USING(source_id) JOIN audit_events e ON e.id=first.event_id
      JOIN digital_production_task_access a USING(source_id) JOIN digital_production_tasks t ON t.task_id=a.task_id
      JOIN digital_production_tasks clerk ON clerk.task_id=d.task_id AND clerk.route_instance_id=t.route_instance_id AND clerk.state='completed'
      JOIN digital_development_material_verifications m ON m.source_id=s.source_id AND m.round_number=1 AND m.task_id=clerk.task_id
           AND m.document_version=d.version AND m.applied_entries IS NOT NULL
      JOIN digital_production_task_dependencies dep ON dep.task_id=t.task_id AND dep.predecessor_id=clerk.task_id
      WHERE s.source_id=$1 AND a.assignee_id=$2 AND ($3::uuid IS NULL OR t.task_id=$3) AND t.route_version=1
       AND t.occurrence=1 AND a.task_kind='development_pattern' AND a.required_role='pattern_room_worker'
       AND a.production_order_id IS NULL AND d.status='published' AND t.state IN ('ready','completed')
       AND e.after_state->>'workflowScope'=$4 AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
       ${lock?"FOR UPDATE OF s,d,t,a":""}`,[source,actor.actorId,task??null,nativeFirstDevelopmentScope])).rows[0];
    if(!current)return task?nativeBoardTask(db,actor,source,task,"development_pattern",lock):absent();
    if(!await this.activeWorker(db,actor.actorId,lock))return absent();
    return current;
  }

  private async activeWorker(db:PoolClient,id:string,lock:boolean){
    return firstDevelopmentActiveRole(db,id,"pattern_room_worker",lock);
  }

  private async rows(db:PoolClient,source:string,round:number,originalTask?:string){
    return (await db.query<ArtifactRow>(`SELECT v.* FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v USING(artifact_set_id)
       WHERE h.source_id=$1 AND h.round_number=$3 AND h.scope_ref='整款'
         AND (($2::uuid IS NULL AND v.version IN (h.current_version,h.published_version))
           OR (v.task_id=$2 AND v.version IN (
             SELECT max(history.version) FROM digital_development_artifact_versions history
               WHERE history.artifact_set_id=h.artifact_set_id AND history.task_id=$2
             UNION ALL
             SELECT max(history.version) FROM digital_development_artifact_versions history
               WHERE history.artifact_set_id=h.artifact_set_id AND history.task_id=$2 AND history.status='published'
           )))
       ORDER BY v.version DESC`,[source,originalTask??null,round])).rows;
  }
  async read(actor:TrustedActorContext,source:string,taskId?:string){
    const db=await this.db.connect();
    try{
      const task=await this.scope(db,actor,source,taskId,false);
      // The original task keeps its own published paper; a later revision is
      // read on its review task and does not rewrite this historical handoff.
      const artifacts:TechnicalArtifact[]=(await this.rows(db,source,task.route_version,task.task_id)).map(a=>({artifactSetId:a.artifact_set_id,version:a.version,
        sourceId:source,roundNumber:task.route_version,scopeRef:"整款",taskId:a.task_id,documentVersion:a.document_version,status:a.status,
        body:TechnicalArtifactBodySchema.parse(a.body),createdAt:a.created_at.toISOString(),createdBy:a.created_by}));
      return {sheet:{sourceId:source,roundNumber:task.route_version,version:task.version,document:withoutDevelopmentPrices(DevelopmentDocumentSchema.parse(task.document)),
          designStyleNo:task.design_style_no,customerCode:task.customer_code},
        task:{taskId:task.task_id,state:task.state,taskKind:"development_pattern",canExecute:task.state==="ready"},
        technical:{enrolled:true,scopeRef:"整款",artifacts}};
    }finally{db.release();}
  }
  async authorizeFileDownload(actor: TrustedActorContext, source: string, attachmentId: string, paperOriginal: boolean, taskId?:string) {
    const db = await this.db.connect();
    try {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const scope = await this.scope(db, actor, source, taskId, false);
      if (paperOriginal) {
        const purpose = await db.query(`SELECT 1 FROM digital_development_upload_purposes p
          JOIN attachments a USING (attachment_id)
          WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='纸样成果' AND a.uploaded_by=$4
            AND a.entity_type='digital_development' AND a.entity_id=$2::uuid::text`, [attachmentId, source, scope.task_id, actor.actorId]);
        if (!purpose.rowCount) return absent();
      } else if (!DevelopmentDocumentSchema.parse(scope.document).files.some(file => file.attachmentId === attachmentId)) {
        return absent();
      }
      await db.query("COMMIT");
    } catch (error) { await db.query("ROLLBACK"); throw error; } finally { db.release(); }
  }

  uploadScope(actor:TrustedActorContext,source:string,task?:string){
    return {
      authorize:async(db:PoolClient,file?:string)=>{
        await new TaskLifecycleRepository(db).holdLifecycleLock();
        const row=await this.scope(db,actor,source,task,true);
        if(row.state!=="ready")return conflict("仅可为待办理纸样任务上传原件");
        if(file&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
          WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND a.uploaded_by=$4 AND p.purpose='纸样成果'`,
        [file,source,row.task_id,actor.actorId])).rowCount)return absent();
      },
      record:async(db:PoolClient,id:string)=>{
        await db.query("INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,'纸样成果')",[id,source,task]);
      },
    };
  }
  private async command<T>(actor:TrustedActorContext,source:string,kind:string,key:string,input:{taskId:string},
    work:(db:PoolClient,ledger:TaskLifecycleRepository,task:Scope)=>Promise<T>){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
    const db=await this.db.connect();try{
      await db.query("BEGIN");
      const ledger=new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      const current=await this.scope(db,actor,source,input.taskId,true);
      const command=`development-technical:${source}:${kind}`,payload=hash(input);
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior&&prior.payload_hash!==payload)return conflict("原操作标识不能用于不同内容");
      if(!prior&&current.state!=="ready")return conflict("本轮纸样已完工或不可办理");
      const result=prior?prior.response as T:await work(db,ledger,current);
      if(!prior)await ledger.appendReceipt(actor.actorId,command,key,payload,result);
      await db.query("COMMIT");
      return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
  private async files(db:PoolClient,actor:TrustedActorContext,source:string,task:string,ids:string[],bind:boolean){
    for(const id of [...ids].sort()){
      const a=(await db.query<{entity_id:string|null;entity_type:string|null}>(`SELECT a.entity_id,a.entity_type FROM attachments a
        JOIN digital_development_upload_purposes p USING(attachment_id) WHERE a.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3
        AND a.uploaded_by=$4 AND p.purpose='纸样成果' AND a.mime_type='application/octet-stream'
        AND a.status='ready' AND a.original_filename ~* '\\.plt$' FOR UPDATE OF a`,[id,source,task,actor.actorId])).rows[0];
      if(!a||((a.entity_type||a.entity_id)&&(a.entity_type!=="digital_development"||a.entity_id!==source)))return conflict("PLT原件没有本轮纸样任务的就绪回执");
      if(!bind&&a.entity_id!==source)return conflict("纸样原件尚未绑定到当前来源");
      if(bind&&!a.entity_id){
        await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[id,source]);
        await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[id,source,actor.actorId]);
      }
    }
  }
  async save(actor:TrustedActorContext,source:string,input:SaveTechnicalArtifact,key:string){
    return this.command(actor,source,"artifact",key,input,async(db,_ledger,task)=>{
      if(input.scopeRef!=="整款"||input.expectedDocumentVersion!==task.version||input.body.basedOnFinalComment||input.body.baseSizeTable.templateRef)
        return conflict("制作依据已改变或不属于当前首轮原资料");
      const doc=DevelopmentDocumentSchema.parse(task.document),prior=(await this.rows(db,source,task.route_version))[0];
      if((prior?.version??0)!==input.expectedVersion)return conflict("技术成果已有新版本，请核对后再提交");
      if(input.body.consumptionRows.some(r=>!doc.materials.some(m=>m.materialId===r.materialId)))return conflict("结构用量必须引用本单原物料");
      await this.files(db,actor,source,task.task_id,input.body.pltAttachmentIds,true);
      const id=prior?.artifact_set_id??randomUUID(),version=input.expectedVersion+1,published=input.action==="publish";
      if(prior)await db.query("UPDATE digital_development_artifact_heads SET current_version=$2,published_version=CASE WHEN $3 THEN $2 ELSE published_version END WHERE artifact_set_id=$1",[id,version,published]);
      else await db.query("INSERT INTO digital_development_artifact_heads(artifact_set_id,source_id,round_number,scope_ref,current_version,published_version) VALUES($1,$2,$3,'整款',$4,$5)",[id,source,task.route_version,version,published?version:null]);
      const status=published?"published":"draft";
      await db.query(`INSERT INTO digital_development_artifact_versions(artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
        VALUES($1,$2,$3,$4,'整款',$5,$6,$7,$8,$9,$10,$11)`,[id,version,source,task.route_version,task.task_id,status,task.version,technicalDocumentFingerprint(doc),JSON.stringify(input.body),actor.actorId,this.now().toISOString()]);
      return {artifactSetId:id,version,status};
    });
  }
  async complete(actor:TrustedActorContext,source:string,input:FirstPaperComplete,key:string){
    return this.command(actor,source,"complete",key,input,async(db,ledger,task)=>{
      const current=(await this.rows(db,source,task.route_version))[0];
      if(!current||current.status!=="published"||current.task_id!==task.task_id||current.document_version!==task.version||
        current.document_fingerprint!==technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(task.document))||
        current.artifact_set_id!==input.artifactRef.id||current.version!==input.artifactRef.version)return conflict("请先发布同一任务、同一原资料版本的纸样三件套");
      const evidence=TechnicalArtifactBodySchema.parse(current.body);
      if(!evidence.pltAttachmentIds.length)return conflict("缺少PLT纸样原件");
      await this.files(db,actor,source,task.task_id,evidence.pltAttachmentIds,false);
      if(!await ledger.setCondition(task.task_id,"business_recorded",true,this.now().toISOString())||!await ledger.conditionsReady(task.task_id,true))return conflict("当前核料及纸样完工前置未齐");
      const successors=(await db.query<{task_id:string;state:string;assignee_id:string|null}>(`SELECT t.task_id,t.state,a.assignee_id
        FROM digital_production_task_dependencies d JOIN digital_production_tasks t USING(task_id)
        JOIN digital_production_task_access a USING(task_id)
        WHERE d.predecessor_id=$1 AND a.source_id=$2 AND a.task_kind='development_cutting'
        AND a.production_order_id IS NULL AND a.required_role='pattern_room_worker'
        AND t.route_instance_id=$3 AND t.route_version=$4 AND t.occurrence=1 FOR UPDATE OF t,a`,[task.task_id,source,task.route_instance_id,task.route_version])).rows;
      if(successors.length!==1||successors[0]?.state!=="pending")return conflict("原本轮没有唯一可交接的固定裁板");
      const next=successors[0],at=this.now().toISOString();
      if(!next.assignee_id||!await this.activeWorker(db,next.assignee_id,true)){
        // The paper worker cannot choose an assignee. Use only the latest
        // authorized fixed-cutter setting to repair this pending successor.
        const fixed=await readFirstDevelopmentFixedCutter(db,true);
        if(!fixed.valid||!fixed.assigneeId)return conflict("固定裁板人员已失效，请授权管理人重新配置，尚未交接");
        if(fixed.assigneeId!==next.assignee_id){
          const changed=await db.query(`UPDATE digital_production_task_access SET assignee_id=$3
            WHERE task_id=$1 AND source_id=$2 AND task_kind='development_cutting' AND production_order_id IS NULL
            AND required_role='pattern_room_worker' AND assignee_id IS NOT DISTINCT FROM $4::uuid`,
            [next.task_id,source,fixed.assigneeId,next.assignee_id]);
          if(changed.rowCount!==1)return conflict("原固定裁板任务已变化，尚未交接");
          const audit={taskId:next.task_id,previousAssigneeId:next.assignee_id,assigneeId:fixed.assigneeId,settingVersion:fixed.version};
          await ledger.appendEvent({actorId:actor.actorId,taskId:next.task_id,resource:{kind:"source",id:source},
            kind:"reassigned",occurredAt:at,quality:"现场登记",payload:audit,corrects:null});
          await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
            VALUES($1,$2,$3,'digital_first_development_cutter_recovered','digital_development',$4,$5)`,
            [randomUUID(),actor.requestId,actor.actorId,source,JSON.stringify(audit)]);
        }
      }

      await db.query("INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id,recorded_at) VALUES($1,$2,$3,'纸样完成',$4,$5,$6)",[randomUUID(),source,task.task_id,JSON.stringify(input),actor.actorId,at]);
      await ledger.markCompleted(task.task_id,at,"现场登记");
      const resource={kind:"source" as const,id:source};
      await ledger.appendEvent({actorId:actor.actorId,taskId:task.task_id,resource,kind:"completed",occurredAt:at,quality:"现场登记",payload:{note:input.note},corrects:null});
      await releaseFirstDevelopmentCutter(db,actor,{
        async createWithClient(){throw Error("Completing paper never creates another cutter");},
        async setConditionWithClient(_db,_actor,id,condition,satisfied,_at,note){
          if(id!==next.task_id||condition!=="handover_received")return conflict("裁板任务不属于本轮原交接");
          if(!await ledger.setCondition(id,condition,satisfied,at)||!await ledger.conditionsReady(id,false))return conflict("裁板原交接条件未齐");
          await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource,kind:"condition",occurredAt:at,quality:"现场登记",payload:{condition,satisfied,note},corrects:null});
          await ledger.markReady(id,at,"现场登记",null);
          await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource,kind:"ready",occurredAt:at,quality:"现场登记",payload:{predecessor:task.task_id},corrects:null});
          return true;
        },
      },task.task_id);
      if(task.route_version===1)await prepareInitialCraftPosition(db,ledger,actor,source,task.route_instance_id,task.version,task.task_id,at);
      return {taskId:task.task_id,state:"completed"};
    });
  }
}

import {initialCraftSteps} from "./native-initial-craft-flow.js";
import {activateFirstDevelopmentSewing} from "./first-development-sewing-activation.js";
import {createHash,randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {Pool,PoolClient} from "pg";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {MATERIAL_CHECK_FIELDS,MATERIAL_CHECK_LABELS,arrangementEntryKey,type DevelopmentArrangement,type DevelopmentArrangementInput,
  type DevelopmentCheck,type MaterialVerification,type SaveMaterialVerification} from "@dx-rework/contracts/first-development-material";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole,readFirstDevelopmentFixedCutter} from "./first-development-settings.js";
import {prepareFirstDevelopmentBoardTasks} from "./development-first-handoffs.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {assertMaterialChecks,materialBulkRules,verificationRows,type Stored} from "./first-development-material-rules.js";
import {withoutDevelopmentPrices} from "./first-development-worker-document.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const fail=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
const absent=():never=>{throw new ApplicationError("NOT_FOUND","任务不存在或不在授权范围",404);};
type Clerk={source_id:string;task_id:string;state:string;route_instance_id:string;version:number;document:unknown;design_style_no:string;designer_name:string;
  development_type:string;customer_code:string|null;temporary_style_no:string|null;published_at:Date};
type ArrangedTask={task_id:string;state:string;assignee_id:string|null;task_kind:"development_pattern"|"development_cutting"|"development_sewing"|"development_tail_check"|"development_pre_wash_check";display_name:string|null};
type BoardHandoff=Parameters<typeof prepareFirstDevelopmentBoardTasks>[2];

export class FirstDevelopmentClerk {
  constructor(private readonly db:Pool,private readonly now:()=>Date=()=>new Date(),private readonly nativeSewing=false,private readonly nativeTail=false){}
  private async active(db:PoolClient,id:string,role:string,lock=false){
    return firstDevelopmentActiveRole(db,id,role,lock);
  }
  private async scope(db:PoolClient,actor:TrustedActorContext,source:string,lock=false):Promise<Clerk>{
    if(!actor.actorRoles.includes("development_clerk")||!actor.authorizationCapabilities?.includes("todo:view")||
      !await this.active(db,actor.actorId,"development_clerk",lock))return absent();
    const value=(await db.query<Clerk>(`SELECT s.source_id,d.task_id,t.state,t.route_instance_id,d.version,d.document,s.design_style_no,
      s.development_type,s.customer_code,s.temporary_style_no,d.published_at,designer.display_name designer_name
      FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
      JOIN digital_development_first_publications first USING(source_id)
      JOIN audit_events e ON e.id=first.event_id JOIN app_users designer ON designer.id=s.created_by
      JOIN digital_production_tasks t ON t.task_id=d.task_id
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id
      WHERE s.source_id=$1 AND d.status='published' AND a.production_order_id IS NULL AND a.assignee_id=$2
       AND a.required_role='development_clerk' AND a.task_kind='development_materials' AND t.route_version=1 AND t.occurrence=1
       AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$3
       ${lock?"FOR UPDATE OF s,d,t,a":""}`,[source,actor.actorId,nativeFirstDevelopmentScope])).rows[0];
    return value??absent();
  }
  async authorizeDocumentDownload(actor: TrustedActorContext, source: string, attachmentId: string) {
    const db = await this.db.connect();
    try {
      const scope = await this.scope(db, actor, source);
      if (!DevelopmentDocumentSchema.parse(scope.document).files.some(file => file.attachmentId === attachmentId)) return absent();
    } finally { db.release(); }
  }

  private async verification(db:PoolClient,scope:Clerk,document:DevelopmentDocument){
    const saved=(await db.query<{entries:Stored[];version:number;task_id:string;draft_note:string;draft_result:"通过"|"缺项退回";draft_return_issues:MaterialVerification["returnIssues"]}>(`
      SELECT entries,version,task_id,draft_note,draft_result,draft_return_issues
      FROM digital_development_material_verifications WHERE source_id=$1 AND round_number=1`,[scope.source_id])).rows[0];
    const entries=verificationRows(document,saved?.entries??[]);
    const names=(await db.query<{id:string;display_name:string}>("SELECT id,display_name FROM app_users WHERE id=ANY($1::uuid[])",
      [entries.flatMap(row=>row.changedBy?[row.changedBy]:[])])).rows;
    for(const item of entries)item.changedBy=names.find(row=>row.id===item.changedBy)?.display_name??item.changedBy;
    // For a fresh first-round verification, the clerk attests actual physical
    // receipt manually. A missing source field cannot be bulk or manually
    // represented as matching the original benchmark.
    const rules=materialBulkRules(document,null,[],saved?.draft_return_issues??[],[]);
    for(const material of document.materials){
      const row=rules.find(item=>item.materialId===material.materialId)!;
      for(const field of ["quantity","color","specification"] as const)if(!material[field].trim())
        row.checks[field]={canSelect:false,knownConflict:true,reason:`${MATERIAL_CHECK_LABELS[field]}缺少原资料依据，不能记为相符`};
    }
    const visible:MaterialVerification={bulkRules:rules,returnIssues:saved?.draft_return_issues??[],version:saved?.version??0,
      documentVersion:scope.version,taskId:saved?.task_id??null,note:saved?.draft_note??"",result:saved?.draft_result??"通过",entries};
    return {visible,stored:saved?.entries??[]};
  }
  private async arrangement(db:PoolClient,scope:Clerk):Promise<DevelopmentArrangement>{
    const plan=(await db.query<{version:number;entries:Record<string,string|null>}>(`SELECT version,entries FROM digital_development_round_arrangements
      WHERE source_id=$1 AND round_number=1`,[scope.source_id])).rows[0];
    const tasks=(await db.query<ArrangedTask>(`SELECT a.task_id,t.state,a.assignee_id,a.task_kind,u.display_name
      FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      LEFT JOIN app_users u ON u.id=a.assignee_id WHERE a.source_id=$1 AND t.route_instance_id=$2 AND t.route_version=1
      AND (a.task_kind IN ('development_pattern','development_cutting') OR ($3::boolean AND a.task_kind='development_sewing') OR ($4::boolean AND a.task_kind IN ('development_tail_check','development_pre_wash_check')))`,
      [scope.source_id,scope.route_instance_id,this.nativeSewing,this.nativeTail])).rows;
    const checked=scope.state==="completed"&&Boolean((await db.query(`SELECT 1 FROM digital_development_execution_facts
      WHERE source_id=$1 AND task_id=$2 AND kind='核配通过'`,[scope.source_id,scope.task_id])).rowCount);
    const craft=await initialCraftSteps(db,scope.source_id,scope.version);
    const craftRows=await Promise.all(craft.map(async step=>{
      const kind="development_craft_dispatch" as const,key=arrangementEntryKey({kind,stepRef:step.step_id});
      const assignee=plan?.entries[key]??null;
      const completed=(await db.query<{state:string}>(`SELECT state FROM digital_production_tasks
       WHERE node_key='development_craft_dispatch' AND route_instance_id=$1 AND route_version=1`,[step.step_id])).rows[0]?.state==="completed";
      const name=assignee?(await db.query<{display_name:string}>("SELECT display_name FROM app_users WHERE id=$1",[assignee])).rows[0]?.display_name:null;
      return {kind,stepRef:step.step_id,label:step.basis.label+" · 工艺经办",requiredRole:"pattern_room_worker",assigneeId:assignee,
        assigneeName:name??null,valid:Boolean(assignee&&await this.active(db,assignee,"pattern_room_worker")),
        taskId:null,state:null,editable:checked&&!completed,fixed:false};
    }));
    return {roundNumber:1,documentVersion:scope.version,version:plan?.version??0,managerId:null,managerName:null,
      canEdit:checked,canTakeOver:false,readyToArrange:checked,unavailableReason:checked?null:"本轮核料尚未通过",
      rows:[...await Promise.all((["development_pattern","development_cutting",...(this.nativeSewing?["development_sewing" as const]:[]),...(["development_pre_wash_check","development_tail_check"] as const).filter(kind=>this.nativeTail&&tasks.some(t=>t.task_kind===kind))] as const).map(async kind=>{
        const task=tasks.find(t=>t.task_kind===kind),fixed=kind==="development_cutting";
        const assignee=task?task.assignee_id:plan?.entries[kind]??null;
        const requiredRole=kind==="development_tail_check"||kind==="development_pre_wash_check"?"pattern_room_tail_inspector":"pattern_room_worker";
        const name=task?.display_name??(assignee?(await db.query<{display_name:string}>("SELECT display_name FROM app_users WHERE id=$1",[assignee])).rows[0]?.display_name:null);
        return {kind,label:fixed?"固定裁板":kind==="development_sewing"?"车板":kind==="development_tail_check"?"尾查":kind==="development_pre_wash_check"?"洗前实测":"开发纸样",requiredRole,assigneeId:assignee,assigneeName:name??null,
          valid:Boolean(assignee&&await this.active(db,assignee,requiredRole)),taskId:task?.task_id??null,
          state:task?.state??null,editable:!fixed&&(kind==="development_sewing"||kind==="development_tail_check"||kind==="development_pre_wash_check"?(!task||task.state==="pending"):Boolean(task&&!["completed","cancelled"].includes(task.state))),fixed};
      })),...craftRows]};
  }

  async read(actor:TrustedActorContext,source:string){
    const db=await this.db.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const scope=await this.scope(db,actor,source),document=DevelopmentDocumentSchema.parse(scope.document);
      const materialVerification=(await this.verification(db,scope,document)).visible,arrangement=await this.arrangement(db,scope);
      const fixedCutting={...await readFirstDevelopmentFixedCutter(db),canConfigure:false};
      const people=(await db.query<{id:string;display_name:string;role_code:string}>(`SELECT DISTINCT u.id,u.display_name,r.role_code
        FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id AND r.role_code=ANY($1::text[]) AND r.revoked_at IS NULL
        WHERE u.enabled ORDER BY u.display_name,u.id,r.role_code`,[this.nativeTail?["pattern_room_worker","pattern_room_tail_inspector"]:["pattern_room_worker"]])).rows;
      const available:Array<{id:string;displayName:string;roles:string[]}>=[];
      for(const person of people)if(await this.active(db,person.id,person.role_code)){
        const existing=available.find(row=>row.id===person.id);
        if(existing)existing.roles.push(person.role_code);
        else available.push({id:person.id,displayName:person.display_name,roles:[person.role_code]});
      }
      const sheet={sourceId:source,designStyleNo:scope.design_style_no,developmentType:scope.development_type,designerName:scope.designer_name,
        temporaryStyleNo:scope.temporary_style_no,customerCode:scope.customer_code,publishedAt:scope.published_at.toISOString(),
        status:"published" as const,version:scope.version,roundNumber:1,latestRoundNumber:1,document:withoutDevelopmentPrices(document),taskId:scope.task_id,canEdit:false,materialEvents:[]};
      const tasks=(await db.query(`SELECT t.task_id AS "taskId",t.state,a.task_kind AS "taskKind",a.source_id AS "sourceId",
        t.route_version AS "routeVersion",false AS paused FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
        WHERE a.source_id=$1 AND t.route_instance_id=$2 AND t.route_version=1
        ORDER BY t.created_at,t.task_id`,[source,scope.route_instance_id])).rows;
      const result={sheet,materialVerification,arrangement,fixedCutting,canDispatch:true,tasks,people:available};
      await db.query("COMMIT");return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  private async command<T>(actor:TrustedActorContext,source:string,name:string,input:unknown,key:string,
     write:(db:PoolClient,scope:Clerk,ledger:TaskLifecycleRepository)=>Promise<T>){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return fail("缺少有效操作标识");
    const db=await this.db.connect();
    try{
      await db.query("BEGIN");
      const ledger=new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      const scope=await this.scope(db,actor,source,true),command=`development-execution:${source}:${name}`;
      const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const old=await ledger.readReceipt(actor.actorId,command,key);
      if(old&&old.payload_hash!==hash)return fail("同一操作标识不能用于不同内容");
      const response=old?old.response as T:await write(db,scope,ledger);
      if(!old)await ledger.appendReceipt(actor.actorId,command,key,hash,response);
      await db.query("COMMIT");return response;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  saveMaterials(actor:TrustedActorContext,source:string,input:SaveMaterialVerification,key:string){
    return this.command(actor,source,"material-verification",input,key,async(db,scope)=>{
      if(scope.task_id!==input.taskId||scope.state!=="ready")return absent();
      if(input.result!=="通过"||input.returnIssues?.length)return fail("本阶段不办理退回补正或补料，不会自动放行");
      const document=DevelopmentDocumentSchema.parse(scope.document),{visible,stored}=await this.verification(db,scope,document);
      if(input.expectedVersion!==visible.version||input.expectedDocumentVersion!==scope.version)return fail("材料资料或文员确认已更新，请重新读取后核对，未覆盖已有记录");
      if(input.entries.length!==visible.entries.length||input.entries.some(row=>!visible.entries.some(e=>e.materialId===row.materialId)))
        return fail("材料清单已变化，请重新读取当前核料页");
      assertMaterialChecks(visible,input.entries,input.bulkChecks??[]);
      const now=this.now().toISOString();
      const entries=input.entries.map(row=>{
        if(row.usage==="unused"&&(!row.note||!row.confirmedWith))return fail("本轮不使用的材料须记录与设计师确认的对象及说明");
        const prior=stored.find(e=>e.materialId===row.materialId),basis=document.materials.find(m=>m.materialId===row.materialId)!;
        const unchanged=prior&&isDeepStrictEqual({...prior,basis:undefined,changedBy:undefined,changedAt:undefined},{...row,basis:undefined,changedBy:undefined,changedAt:undefined})&&isDeepStrictEqual(prior.basis,basis);
        return {...row,basis,changedBy:unchanged?prior.changedBy:actor.actorId,changedAt:unchanged?prior.changedAt:now};
      });
      await db.query(`INSERT INTO digital_development_material_verifications(source_id,round_number,version,document_version,task_id,entries,changed_by,draft_note)
        VALUES($1,1,1,$2,$3,$4,$5,$6) ON CONFLICT(source_id,round_number) DO UPDATE
        SET version=digital_development_material_verifications.version+1,entries=EXCLUDED.entries,changed_by=EXCLUDED.changed_by,
          draft_note=EXCLUDED.draft_note,changed_at=CURRENT_TIMESTAMP`,[source,scope.version,input.taskId,JSON.stringify(entries),actor.actorId,input.note]);
      await this.audit(db,actor,source,"development_material_verification",{round:1,documentVersion:scope.version,entries});
      return {version:visible.version+1};
    });
  }

  check(actor:TrustedActorContext,source:string,input:DevelopmentCheck,key:string){
    return this.command(actor,source,"check",input,key,async(db,scope,ledger)=>{
      if(scope.task_id!==input.taskId||scope.state!=="ready")return absent();
      if(input.result!=="通过"||input.returnIssues?.length)return fail("本阶段不办理退回补正或补料，不会自动放行");
      const document=DevelopmentDocumentSchema.parse(scope.document),{visible}=await this.verification(db,scope,document);
      if(!visible.version||input.expectedVerificationVersion!==visible.version||visible.taskId!==scope.task_id||input.note!==visible.note)
        return fail("请先保存本轮材料使用确认，再提交核料结果；已有记录不会被覆盖");
      if(visible.entries.some(e=>e.usage==="pending"||e.invalidated.length))return fail("尚有材料使用情况或变更项待文员确认");
      assertMaterialChecks(visible,visible.entries);
      const used=visible.entries.filter(row=>row.usage==="use");
      if(used.length!==input.items.length||input.items.some(row=>{
        const s=used.find(e=>e.materialId===row.materialId);return !s||MATERIAL_CHECK_FIELDS.some(f=>row[f]!==s[f]);
      }))return fail("核验输入与已保存结果不一致，请先保存本页输入");
      if(!used.some(row=>document.materials.find(m=>m.materialId===row.materialId)?.category==="主布"))
        return fail("请先补齐本轮主布资料，不能无主料通过");
      for(const row of used){
        const material=document.materials.find(m=>m.materialId===row.materialId)!;
        const missing=MATERIAL_CHECK_FIELDS.filter(key=>!row[key]||(key!=="physical"&&!material[key].trim()));
        if(!material.name.trim()||missing.length)return fail(`${material.name||material.label}须核实${missing.map(f=>MATERIAL_CHECK_LABELS[f]).join("、")||"品名"}`);
      }
      const time=this.now().toISOString(),fixed=await readFirstDevelopmentFixedCutter(db,true);
      if(!fixed.valid||!fixed.assigneeId)return fail("固定裁板人员已失效，请授权管理人重新配置；原核料输入已保留，尚未提交核料");
      const facts=await db.query(`UPDATE digital_development_material_verifications SET applied_entries=entries
        WHERE source_id=$1 AND task_id=$2 AND round_number=1 AND applied_entries IS NULL`,[source,scope.task_id]);
      if(!facts.rowCount)return fail("核料已经采用，请核对原回执");
      await db.query(`INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id)
        VALUES($1,$2,$3,'核配通过',$4,$5)`,[randomUUID(),source,scope.task_id,JSON.stringify(input),actor.actorId]);
      if(!await ledger.setCondition(scope.task_id,"business_recorded",true,time)||!await ledger.conditionsReady(scope.task_id,true))
        return fail("核料业务事实未完整记录");
      await ledger.markCompleted(scope.task_id,time,"现场登记");
      await ledger.appendEvent({actorId:actor.actorId,taskId:scope.task_id,resource:{kind:"source",id:source},
        kind:"completed",occurredAt:time,quality:"现场登记",payload:{note:input.note},corrects:null});
      await prepareFirstDevelopmentBoardTasks(db,actor,this.handoff(db,scope,time),(id,role)=>this.active(db,id,role,true),
        {sourceId:source,routeId:scope.route_instance_id,authorizingTaskId:scope.task_id,roundNumber:1,dispatch:undefined,
          clerkReceiptRequired:true,fixedCutter:fixed});
      return {taskId:scope.task_id,result:"通过" as const};
    });
  }

  private handoff(db:PoolClient,scope:Clerk,time:string):BoardHandoff{
    const ledger=new TaskLifecycleRepository(db),resource={kind:"source" as const,id:scope.source_id};
    return {
      async createWithClient(inner,actor,input){
        if(inner!==db||input.resource.id!==scope.source_id||input.routeId!==scope.route_instance_id||input.routeVersion!==1||input.authorizingTaskId!==scope.task_id||
          !["development_pattern","development_cutting"].includes(input.kind))return fail("下道任务不属于当前首轮");
        const id=randomUUID();
        await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
          VALUES($1,$2,$3,'pattern_room_worker',$4,$5)`,[id,scope.source_id,input.kind,input.assigneeId,actor.actorId]);
        await ledger.insertTask(id,input.kind,input.routeId,1,1);
        for(const pred of input.predecessors??[])await ledger.addPredecessor(id,pred);
        await ledger.addCondition(id,"business_recorded","completion");
        await ledger.addCondition(id,"handover_received","activation");
        if(input.kind==="development_pattern")await ledger.addCondition(id,"materials_ready","activation");
        await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource,kind:"created",occurredAt:time,quality:"现场登记",payload:{},corrects:null});
        return {taskId:id};
      },
      async setConditionWithClient(inner,actor,id,condition,satisfied,_at,note){
        const same=(await db.query(`SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
           WHERE a.source_id=$1 AND t.route_instance_id=$2 AND t.task_id=$3 AND a.task_kind='development_pattern'`,[scope.source_id,scope.route_instance_id,id])).rowCount;
        if(inner!==db||!same||!await ledger.setCondition(id,condition,satisfied,time))return fail("下道任务前置条件不属于当前首轮");
        await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource,kind:"condition",occurredAt:time,quality:"现场登记",
          payload:{condition,satisfied,...(note?{note}:{})},corrects:null});
        // Native placement has no assignee yet. READY / personal clock do not
        // begin until the original arrangement names its active worker.
        return true;
      },
    };
  }

  arrange(actor:TrustedActorContext,source:string,input:DevelopmentArrangementInput,key:string){
    return this.command(actor,source,"arrangement",input,key,async(db,scope,ledger)=>{
      const before=await this.arrangement(db,scope);
      if(input.roundNumber!==1||input.expectedDocumentVersion!==scope.version||input.expectedVersion!==before.version||!before.readyToArrange)
        return fail("本轮安排条件或版本已变化，请重新读取");
      if(input.management!=="keep"||input.entries.length!==before.rows.length)return fail("当前仅办理已核料的首轮人员安排");
      for(const known of before.rows){
        const entry=input.entries.find(row=>arrangementEntryKey(row)===arrangementEntryKey(known));
        if(!entry||(known.taskId?
          !entry.expectedTask||entry.expectedTask.taskId!==known.taskId||entry.expectedTask.state!==known.state||
            entry.expectedTask.assigneeId!==known.assigneeId:entry.expectedTask!==null))
          return fail("本轮任务已变化，请重新读取");
        if(!known.editable&&known.assigneeId!==entry.assigneeId)return fail("固定或已开始的任务不能在本页改派");
      }
      const paper=before.rows.find(row=>row.kind==="development_pattern")!,next=input.entries.find(row=>row.kind==="development_pattern")!;
      const time=this.now().toISOString();
      if(next.assigneeId!==paper.assigneeId){
        if(!paper.taskId||!paper.editable||paper.state!=="pending"||paper.assigneeId||!next.assigneeId||!await this.active(db,next.assigneeId,"pattern_room_worker",true))
          return fail("须安排在职有效的原纸样岗位；已经办理的人员不可在这里更改");
        if(!await ledger.conditionsReady(paper.taskId,false))return fail("未满足真实纸样前置条件");
        await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[paper.taskId,next.assigneeId]);
        await ledger.appendEvent({actorId:actor.actorId,taskId:paper.taskId,resource:{kind:"source",id:source},
          kind:"reassigned",occurredAt:time,quality:"现场登记",payload:{assigneeId:next.assigneeId},corrects:null});
        await ledger.markReady(paper.taskId,time,"现场登记",null);
        await ledger.appendEvent({actorId:actor.actorId,taskId:paper.taskId,resource:{kind:"source",id:source},
          kind:"ready",occurredAt:time,quality:"现场登记",payload:{},corrects:null});
      }else if(!this.nativeSewing||!next.assigneeId){
        return fail("须先安排在职有效的原纸样岗位");
      }
      const sewing=before.rows.find(row=>row.kind==="development_sewing"),planned=input.entries.find(row=>row.kind==="development_sewing");
      if(planned?.assigneeId&&planned.assigneeId!==sewing?.assigneeId){
        if(!await this.active(db,planned.assigneeId,"pattern_room_worker",true))return fail("须安排在职有效的原车板岗位");
        const qualifies=(await db.query(`SELECT 1 FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'
          AND todo_user_has_direct_role(app_user_id,'pattern_room_worker','pattern_room:orders:complete') FOR SHARE`,[planned.assigneeId])).rows.length;
        if(qualifies!==1)return fail("车板经办没有唯一有效的原板房执行身份");
      }
      if(new Set(input.entries.map(arrangementEntryKey)).size!==before.rows.length)return fail("当前安排重复引用同一道工艺");
      for(const row of input.entries)if(row.stepRef&&row.assigneeId&&!await this.active(db,row.assigneeId,"pattern_room_worker",true))
        return fail("本道须安排在职有效的工艺经办人");
      const entries=Object.fromEntries(input.entries.map(row=>[arrangementEntryKey(row),row.assigneeId])),version=before.version+1;
      const saved=await db.query(`INSERT INTO digital_development_round_arrangements(source_id,round_number,document_version,version,entries,changed_by)
        VALUES($1,1,$2,$3,$4,$5) ON CONFLICT(source_id,round_number) DO UPDATE
          SET entries=EXCLUDED.entries,version=EXCLUDED.version,changed_by=EXCLUDED.changed_by,changed_at=CURRENT_TIMESTAMP
        WHERE digital_development_round_arrangements.version=$6`,[source,scope.version,version,JSON.stringify(entries),actor.actorId,before.version]);
      if(saved.rowCount!==1)return fail("本轮安排已有更新，请刷新");
      if(sewing?.taskId&&sewing.state==="pending"&&planned?.assigneeId&&planned.assigneeId!==sewing.assigneeId){
        const changes=await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1 AND assignee_id IS NOT DISTINCT FROM $3::uuid",
          [sewing.taskId,planned.assigneeId,sewing.assigneeId]);
        if(changes.rowCount!==1)return fail("原车板任务已变化，请刷新");
        await activateFirstDevelopmentSewing(db,ledger,actor,source,sewing.taskId,time);
      }
      for(const inspection of ["development_pre_wash_check","development_tail_check"] as const){
      const tail=before.rows.find(row=>row.kind===inspection),tailPick=input.entries.find(row=>row.kind===inspection);
      if(tail?.taskId&&tail.state==="pending"&&tailPick?.assigneeId&&tailPick.assigneeId!==tail.assigneeId){
        if(!await this.active(db,tailPick.assigneeId,"pattern_room_tail_inspector",true)||
           !await ledger.conditionsReady(tail.taskId,false))return fail("须使用有效原尾查人员，且原车板已完成");
        const change=await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1 AND assignee_id IS NOT DISTINCT FROM $3::uuid",
          [tail.taskId,tailPick.assigneeId,tail.assigneeId]);
        if(change.rowCount!==1)return fail("尾查任务已变化，请刷新");
        await ledger.appendEvent({actorId:actor.actorId,taskId:tail.taskId,resource:{kind:"source",id:source},
          kind:"reassigned",occurredAt:time,quality:"现场登记",payload:{assigneeId:tailPick.assigneeId},corrects:null});
        await ledger.markReady(tail.taskId,time,"现场登记",null);
        await ledger.appendEvent({actorId:actor.actorId,taskId:tail.taskId,resource:{kind:"source",id:source},
          kind:"ready",occurredAt:time,quality:"现场登记",payload:{},corrects:null});
      }
      }
      await this.audit(db,actor,source,"development_round_arranged",{...input,version});
      return {roundNumber:1,version};
    });
  }
  private async audit(db:PoolClient,actor:TrustedActorContext,source:string,action:string,after:unknown){
    await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
      VALUES($1,$2,$3,$4,'digital_development',$5,$6)`,[randomUUID(),actor.requestId,actor.actorId,action,source,JSON.stringify(after)]);
  }
}

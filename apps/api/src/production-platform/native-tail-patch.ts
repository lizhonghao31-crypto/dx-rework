import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {TechnicalArtifactBodySchema,validTechnicalMeasurement} from "@dx-rework/contracts/first-development-paper";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {createNativeBoardTask,type NativeBoardRevisions} from "./native-board-revision.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

import {tailReturnEvidence} from "./native-tail-return-evidence.js";

const mimes=["image/jpeg","image/png","image/webp"] as const;
const attachmentIds=z.array(z.uuid()).min(1).max(20).refine(xs=>new Set(xs).size===xs.length,"照片不能重复");
const patchKind={work:"development_patch",tail:"development_patch_tail_check"} as const;
const patchRole={work:"pattern_room_worker",tail:"pattern_room_tail_inspector"} as const;
const patchPhoto={work:"补做成果",tail:"尾查照片"} as const;
const supervisor="pattern_room_supervisor";
type Stage="work"|"tail";
type Actor=TrustedActorContext;
const missing=():never=>{throw new ApplicationError("NOT_FOUND","尾查退回不在原岗位授权范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
export const NativeTailPatchDecision=z.object({issueId:z.uuid(),expectedVersion:z.literal(1),decision:z.enum(["patch","new_round"]),
 reusableArtifacts:z.boolean(),reason:z.string().trim().min(1).max(2000)}).strict()
 .refine(v=>v.reusableArtifacts===(v.decision==="patch"),"关键成果不可沿用才走新轮次");
export const NativeTailPatchWork=z.object({taskId:z.uuid(),note:z.string().trim().min(1).max(2000),attachmentIds,
 measurements:z.array(z.object({name:z.string().trim().min(1),values:z.array(z.string().trim().min(1)).min(1).max(20)}).strict()).max(100).optional(),
 expectedArtifact:z.object({id:z.uuid(),version:z.number().int().positive()}).strict().optional()}).strict();
export const NativePatchPhoto=z.object({filename:z.string().min(1).max(255),mimeType:z.enum(mimes),sizeBytes:z.number().int().positive(),
 sha256:z.string().regex(/^[0-9a-f]{64}$/),taskId:z.uuid()}).strict();
type Basis={id:string;version:number;body:unknown;document_version:number;document_fingerprint:string};
type Issue={issue_id:string;source_id:string;tail_task_id:string;round_number:number;document_version:number;native_order_id:string;
 previous_native_round_id:string;route_instance_id:string;tail_actor:string;designer_id:string;material_task_id:string;document:unknown;
 native_round_id:string|null;decision:"patch"|"new_round"|null;payload:{note:string;attachmentIds:string[];inspection:{artifactRef:{id:string;version:number}}}};
type Work=Issue&{task_id:string;purpose:Stage;state:string;assignee_id:string};

export class NativeTailPatch {
 constructor(private readonly pool:Pool,private readonly patterns:PatternRoomOrderService,private readonly board:NativeBoardRevisions,
  private readonly now=()=>new Date()){}
 private async tx<T>(write:boolean,work:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const value=await work(db,ledger);await db.query("COMMIT");return value;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 /** The immutable native first publication adopts this exact technical route.
  * Do not infer enrollment from uploaded files or manufacture it for a historical source. */
 async recordReturn(db:PoolClient,source:string,tail:string,round:number,version:number,fact:string){
  const rows=(await db.query<{order_id:string;round_id:string}>(`SELECT o.order_id,n.round_id
   FROM digital_development_first_publications p JOIN audit_events e ON e.id=p.event_id
   JOIN digital_development_pattern_links l ON l.source_id=p.source_id JOIN pattern_room_orders o USING(order_id)
   JOIN pattern_room_rounds n ON n.round_id=o.current_round_id AND n.order_id=o.order_id
   JOIN digital_production_task_access a ON a.task_id=$2 AND a.source_id=p.source_id AND a.task_kind='development_tail_check'
   JOIN digital_production_tasks t ON t.task_id=a.task_id AND t.route_version=$3
   JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
   JOIN digital_development_route_facts f ON f.task_id=edge.predecessor_id AND f.source_id=p.source_id
    AND f.route_version=t.route_version AND f.kind='车板完成' AND f.payload->>'nativeRoundId'=n.round_id::text
   WHERE p.source_id=$1 AND e.action='digital_development_first_published' AND e.entity_id=p.source_id::text
     AND e.after_state->>'workflowScope'=$4 AND o.deleted_at IS NULL AND n.cancelled_at IS NULL
   FOR UPDATE OF o,n`,[source,tail,round,nativeFirstDevelopmentScope])).rows;
  if(rows.length!==1)return conflict("无法核对本单原技术采用及车板执行，不替历史单新建规则");
  const {order_id,round_id}=rows[0]!,id=randomUUID();
  await db.query(`INSERT INTO digital_development_patch_issues(issue_id,source_id,tail_task_id,tail_fact_id,round_number,document_version,native_order_id,previous_native_round_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,source,tail,fact,round,version,order_id,round_id]);
  return id;
 }
 private async supervisor(db:PoolClient,actor:Actor,lock=false){
  if(!actor.actorRoles.includes(supervisor)||!actor.authorizationCapabilities?.includes("todo:view")||
    !await firstDevelopmentActiveRole(db,actor.actorId,supervisor,lock))return missing();
 }
 private async issues(db:PoolClient,order:string,issue?:string){
  return (await db.query<Issue>(`SELECT i.*,t.route_instance_id,a.assignee_id tail_actor,s.created_by designer_id,
    coalesce(r.material_task_id,doc.task_id) material_task_id,coalesce(r.document,doc.document) document,
    d.native_round_id,d.decision,f.payload
   FROM digital_development_patch_issues i JOIN digital_production_sources s USING(source_id)
   JOIN digital_development_documents doc USING(source_id)
   JOIN digital_production_task_access a ON a.task_id=i.tail_task_id AND a.source_id=i.source_id
      AND a.task_kind='development_tail_check' AND a.required_role='pattern_room_tail_inspector'
   JOIN digital_production_tasks t ON t.task_id=a.task_id AND t.route_version=i.round_number
   JOIN digital_development_route_facts f ON f.fact_id=i.tail_fact_id AND f.task_id=t.task_id
      AND f.source_id=i.source_id AND f.route_version=i.round_number AND f.kind='尾查退回'
   LEFT JOIN digital_development_rounds r ON r.source_id=i.source_id AND r.round_number=i.round_number AND r.route_id=t.route_instance_id
   LEFT JOIN digital_development_patch_decisions d ON d.issue_id=i.issue_id
   WHERE i.native_order_id=$1 AND ($2::uuid IS NULL OR i.issue_id=$2)
   ORDER BY f.sequence DESC`,[order,issue??null])).rows;
 }
 private async basis(db:PoolClient,i:Issue,lock=false){
  const r=(await db.query<Basis>(`SELECT v.artifact_set_id id,v.version,v.document_version,v.document_fingerprint,v.body
   FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
     ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
   WHERE h.source_id=$1 AND h.round_number=$2 AND h.scope_ref='整款' AND v.status='published'
   ${lock?"FOR SHARE OF h":""}`,[i.source_id,i.round_number])).rows[0];
  if(!r||r.document_version!==i.document_version||r.document_fingerprint!==technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(i.document))||
    r.id!==i.payload.inspection.artifactRef.id||r.version!==i.payload.inspection.artifactRef.version)return null;
  const b=TechnicalArtifactBodySchema.parse(r.body);
  if(!b.pltAttachmentIds.length||!b.baseSizeTable.sizes.length||!b.baseSizeTable.measurements.length)return null;
  const ready=(await db.query(`SELECT 1 FROM attachments a JOIN digital_development_attachment_bindings f USING(attachment_id)
    WHERE a.attachment_id=ANY($1::uuid[]) AND a.status='ready' AND f.source_id=$2`,[b.pltAttachmentIds,i.source_id])).rowCount;
  return ready===b.pltAttachmentIds.length?{artifact:{id:r.id,version:r.version},table:b.baseSizeTable}:null;
 }
 list(actor:Actor,order:string){return this.tx(false,async db=>{
  await this.supervisor(db,actor);
  await this.patterns.get(actor,order);
  const results=[];
  for(const r of await this.issues(db,order))results.push({issueId:r.issue_id,roundNumber:r.round_number,documentVersion:r.document_version,
   note:r.payload.note,decision:r.decision,tailReturn:await tailReturnEvidence(db,r.source_id,r.tail_task_id,r.payload)});
  return results;
 });}
 supervisorPhotoSource(actor:Actor,order:string,issueId:string,attachment:string){return this.tx(false,async db=>{
  await this.supervisor(db,actor);
  await this.patterns.get(actor,order);
  const issue=(await this.issues(db,order,issueId))[0]??missing();
  const evidence=await tailReturnEvidence(db,issue.source_id,issue.tail_task_id,issue.payload);
  if(!evidence.photos.some(photo=>photo.attachmentId===attachment))return missing();
  return issue.source_id;
 });}
 decide(actor:Actor,order:string,input:z.infer<typeof NativeTailPatchDecision>,key:string){
  return this.tx(true,async(db,ledger)=>{
   await this.supervisor(db,actor,true);
   const scope=(await this.issues(db,order,input.issueId))[0]??missing();
   return this.execute(ledger,actor,`development-tail:${scope.source_id}:decision`,key,input,async()=>{
    const current=(await db.query<{round_number:number;current_round_id:string;status:string}>(`SELECT o.current_round_id,o.status,
      coalesce((SELECT max(round_number) FROM digital_development_rounds WHERE source_id=$2),1) round_number
      FROM pattern_room_orders o WHERE o.order_id=$1 AND o.deleted_at IS NULL FOR UPDATE`,[order,scope.source_id])).rows[0];
    if(scope.decision||current?.round_number!==scope.round_number||current.current_round_id!==scope.previous_native_round_id||
      current.status!=="pending_confirmation")return conflict("原尾查问题已经处理或在新轮，不能再次分流");
    const basis=await this.basis(db,scope,true);
    if(input.decision==="patch"&&!basis)return conflict("本轮关键成果已经不能沿用，只能按原规则重做");
    const nativeRound=randomUUID(),at=this.now().toISOString();
    await db.query(`INSERT INTO digital_development_patch_decisions(issue_id,native_order_id,native_round_id,decision,reason,decided_by)
      VALUES($1,$2,$3,$4,$5,$6)`,[scope.issue_id,order,nativeRound,input.decision,input.reason,actor.actorId]);
    await this.patterns.startNativeDevelopmentRevision(db,actor,{sourceId:scope.source_id,orderId:order,
      previousNativeRoundId:scope.previous_native_round_id,nativeRoundId:nativeRound,
      roundNumber:scope.round_number+1,reason:input.reason,tailIssueId:scope.issue_id});
    if(input.decision==="patch"){
      const work=await createNativeBoardTask(db,ledger,actor,scope.source_id,scope.route_instance_id,scope.round_number,patchKind.work,patchRole.work,null,scope.tail_task_id,at);
      await ledger.addCondition(work,"pattern_assignment_ready","activation");
      await this.link(db,scope.issue_id,"work",work);
      return {issueId:scope.issue_id,decision:input.decision,nativeOrderId:order,roundNumber:scope.round_number,taskId:work};
    }
    const made=await this.board.publishTailRedo(db,ledger,actor,{source:scope.source_id,order,
      nativeRound,previousRound:scope.round_number,version:scope.document_version,document:scope.document,
      materialTask:scope.material_task_id,reason:input.reason});
    return {issueId:scope.issue_id,decision:input.decision,nativeOrderId:order,...made};
   });
  });
 }
 private async link(db:PoolClient,issue:string,purpose:string,task:string){
  await db.query("INSERT INTO digital_development_patch_tasks(issue_id,purpose,task_id) VALUES($1,$2,$3)",[issue,purpose,task]);
 }
 private async workScope(db:PoolClient,actor:Actor,source:string,task:string,stage:Stage,lock=false):Promise<Work>{
  if(!actor.actorRoles.includes(patchRole[stage])||!actor.authorizationCapabilities?.includes("todo:view")||
     !await firstDevelopmentActiveRole(db,actor.actorId,patchRole[stage],lock))return missing();
  const w=(await db.query<Omit<Work,keyof Issue>&{order_id:string;issue_id:string}>(`SELECT i.issue_id,i.native_order_id order_id,t.task_id,t.state,p.purpose,a.assignee_id
    FROM digital_development_patch_tasks p JOIN digital_development_patch_issues i USING(issue_id)
    JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.node_key=$5 AND t.route_version=i.round_number
    JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=i.source_id AND a.production_order_id IS NULL
     AND a.task_kind=t.node_key AND a.assignee_id=$4 AND a.required_role=$6
    JOIN digital_production_tasks original ON original.task_id=i.tail_task_id AND original.route_instance_id=t.route_instance_id
    JOIN digital_development_patch_decisions d ON d.issue_id=i.issue_id
    JOIN pattern_room_orders o ON o.order_id=d.native_order_id AND o.deleted_at IS NULL
    WHERE p.task_id=$1 AND i.source_id=$2 AND p.purpose=$3 AND d.decision='patch'
      AND (t.state='completed' OR t.state='ready' AND o.current_round_id=d.native_round_id)
    ${lock?"FOR UPDATE OF a,t,o":""}`,[task,source,stage,actor.actorId,patchKind[stage],patchRole[stage]])).rows[0]??missing();
  const issue=(await this.issues(db,w.order_id,w.issue_id))[0]??missing();
  return {...issue,...w};
 }
 read(actor:Actor,source:string,task:string,stage:Stage){return this.tx(false,async db=>{
  const w=await this.workScope(db,actor,source,task,stage);
  const kind=stage==="work"?"补做完成":"尾查通过";
  const result=(await db.query<{payload:{attachmentIds:string[];note:string}}>(
    "SELECT payload FROM digital_development_route_facts WHERE task_id=$1 AND source_id=$2 AND kind=$3",[task,source,kind])).rows[0]?.payload??null;
  return {sourceId:source,taskId:task,roundNumber:w.round_number,documentVersion:w.document_version,note:w.payload.note,state:w.state,result,
   tailReturn:await tailReturnEvidence(db,w.source_id,w.tail_task_id,w.payload),
   measurementBasis:stage==="tail"?await this.basis(db,w):null};
 });}
 async taskReturnPhoto(actor:Actor,source:string,stage:Stage,task:string,attachment:string){
  const view=await this.read(actor,source,task,stage);
  if(!view.tailReturn.photos.some(photo=>photo.attachmentId===attachment))return missing();
 }
 uploadScope(actor:Actor,source:string,task:string,stage:Stage){
  return {kind:"development-photo" as const,authorize:async(db:PoolClient,attachment?:string)=>{
    const w=await this.workScope(db,actor,source,task,stage);
    if(w.state!=="ready")return conflict("这个原任务已经不能上传");
    if(attachment&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
      WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose=$4 AND a.uploaded_by=$5`,
      [attachment,source,task,patchPhoto[stage],actor.actorId])).rowCount)return missing();
   },record:async(db:PoolClient,attachment:string)=>{await db.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose)
    VALUES($1,$2,$3,$4)`,[attachment,source,task,patchPhoto[stage]]);}};
 }
 complete(actor:Actor,source:string,stage:Stage,input:z.infer<typeof NativeTailPatchWork>,key:string){
  return this.tx(true,async(db,ledger)=>{
   const i=await this.workScope(db,actor,source,input.taskId,stage,true);
   return this.execute(ledger,actor,`development-tail:${source}:${stage}`,key,input,async()=>{
    if(i.state!=="ready")return conflict("同一任务已经办理");
    const basis=await this.basis(db,i,true);
    if(!basis)return conflict("原技术成果已经变化，不能冒用旧尺寸继续补做或复检");
    if(stage==="work"&&(input.measurements||input.expectedArtifact))return conflict("实际尺寸由原尾查人复检");
    if(stage==="tail"&&(!input.expectedArtifact||input.expectedArtifact.id!==basis.artifact.id||input.expectedArtifact.version!==basis.artifact.version||
      input.measurements?.length!==basis.table.measurements.length||input.measurements.some((row,n)=>row.name!==basis.table.measurements[n]?.name||
       row.values.length!==basis.table.sizes.length||row.values.some(v=>!validTechnicalMeasurement(v,basis.table.unit)))))
      return conflict("复检须填写本轮发布尺寸表所有实际测量");
    const photos=(await db.query<{attachment_id:string}>(`SELECT a.attachment_id FROM attachments a
      JOIN digital_development_upload_purposes p USING(attachment_id)
      WHERE a.attachment_id=ANY($1::uuid[]) AND p.source_id=$2 AND p.task_id=$3 AND p.purpose=$4 AND a.uploaded_by=$5
       AND a.status='ready' AND a.entity_type IS NULL AND a.entity_id IS NULL AND a.mime_type=ANY($6::text[]) FOR UPDATE OF a`,
      [input.attachmentIds,source,input.taskId,patchPhoto[stage],actor.actorId,mimes])).rows;
    if(photos.length!==input.attachmentIds.length)return conflict("只能用本人、本任务实际就绪照片");
    const next=stage==="work"?{purpose:"tail",kind:patchKind.tail,role:patchRole.tail,actor:i.tail_actor}:
      {purpose:"confirmation",kind:"development_confirmation",role:"sample_designer",actor:i.designer_id};
    // These exact follow-up tasks have no generic reassignment path. Never finish
    // the current task unless its original successor can take over atomically.
    if(!next.actor||!await firstDevelopmentActiveRole(db,next.actor,next.role,true))
      return conflict(stage==="work"?"原尾查员当前无法接办，恢复原岗位后可重新提交补做":"原设计师当前无法接办，恢复原岗位后可重新提交复检");
    for(const a of photos){
      await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[a.attachment_id,source]);
      await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[a.attachment_id,source,actor.actorId]);
    }
    const at=this.now().toISOString(),payload={...input,issueId:i.issue_id,nativeRoundId:i.native_round_id,
      ...(stage==="tail"?{inspection:{phase:"补做尾查",unit:basis.table.unit,sizes:basis.table.sizes,
      measurements:input.measurements,artifactRef:basis.artifact}}:{})};
    await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[randomUUID(),source,input.taskId,i.round_number,stage==="work"?"补做完成":"尾查通过",JSON.stringify(payload),actor.actorId]);
    if(stage==="work")await this.patterns.completeNativeTailPatch(db,actor,source,input.taskId,i.native_round_id!);
    if(!await ledger.setCondition(input.taskId,"business_recorded",true,at)||!await ledger.conditionsReady(input.taskId,true))
      return conflict("同轮原办理前置未齐");
    await ledger.markCompleted(input.taskId,at,"现场登记");
    const resource={kind:"source" as const,id:source};
    await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource,kind:"completed",occurredAt:at,quality:"现场登记",payload,corrects:null});
    const nextTaskId=await createNativeBoardTask(db,ledger,actor,source,i.route_instance_id,i.round_number,next.kind,next.role,next.actor,input.taskId,at);
    await this.link(db,i.issue_id,next.purpose,nextTaskId);
    await ledger.markReady(nextTaskId,at,"现场登记",null);
    await ledger.appendEvent({actorId:actor.actorId,taskId:nextTaskId,resource,kind:"ready",occurredAt:at,quality:"现场登记",
      payload:{issueId:i.issue_id},corrects:null});
    return {taskId:input.taskId,state:"completed",nextTaskId};
   });
  });
 }
 private async execute<T>(ledger:TaskLifecycleRepository,actor:Actor,cmd:string,key:string,input:unknown,work:()=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
  const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const prior=await ledger.readReceipt(actor.actorId,cmd,key);
  if(prior){
    if(prior.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");
    return prior.response as T;
  }
  const result=await work();await ledger.appendReceipt(actor.actorId,cmd,key,hash,result);return result;
 }
}

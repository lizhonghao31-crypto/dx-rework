import {assertSourceCanContinue} from "./c3-resource-lifecycle.js";
import {tailReturnEvidence} from "./native-tail-return-evidence.js";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeBoardTask,nativeBoardTaskKind} from "./native-board-scope.js";
import {withoutDevelopmentPrices} from "./first-development-worker-document.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole,readFirstDevelopmentFixedCutter} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const imageMime=["image/jpeg","image/png","image/webp"];
const choiceSchema=z.object({commentId:z.uuid(),commentVersion:z.number().int().positive(),roundNumber:z.number().int().positive(),attachmentId:z.uuid()}).strict();
const briefSchema=z.object({note:z.string().trim().max(4000),references:z.array(choiceSchema).max(20)
  .refine(refs=>refs.length===new Set(refs.map(ref=>ref.attachmentId)).size,"不能重复引用图片"),
  instructions:DevelopmentDocumentSchema.shape.instructions}).strict();
export const NativeBoardDraftInput=z.object({basedOnRound:z.number().int().positive(),basisVersion:z.number().int().positive(),
  expectedDraftVersion:z.number().int().nonnegative(),brief:briefSchema}).strict();
export const NativeBoardPublishInput=z.object({basedOnRound:z.number().int().positive(),basisVersion:z.number().int().positive(),
  expectedDraftVersion:z.number().int().positive()}).strict();
export const NativeBoardArrangementInput=z.object({roundNumber:z.number().int().min(2),documentVersion:z.number().int().positive(),
 taskId:z.uuid(),assigneeId:z.uuid()}).strict();
const missing=():never=>{throw new ApplicationError("NOT_FOUND","本单板房复版不在本人权限内",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_REVISION_CONFLICT",message,409);};
type Actor=TrustedActorContext;
type Ref=z.infer<typeof choiceSchema>;
type Brief=z.infer<typeof briefSchema>;
type Basis={round_number:number;version:number;document:unknown;material_task_id:string;order_id:string;
  native_round_id:string|null;order_status:string;handed_over_at:Date|null;confirmation_task_id:string|null};
type Draft={version:number;based_on_round:number;basis_version:number;payload:Brief};
type Image=Ref&{name:string};

async function active(db:PoolClient,actor:Actor,role:string,lock:boolean){
 return actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock);
}

export class NativeBoardRevisions {
 constructor(private readonly pool:Pool,private readonly patterns:PatternRoomOrderService,private readonly now=()=>new Date()){}
 private async tx<T>(write:boolean,work:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect();const ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const v=await work(db,ledger);await db.query("COMMIT");return v;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 private async basis(db:PoolClient,actor:Actor,source:string,lock:boolean):Promise<Basis>{
  if(lock)await assertSourceCanContinue(db,source);
  if(!await active(db,actor,"sample_designer",lock))return missing();
  const rows=(await db.query<Basis>(`SELECT coalesce(latest.round_number,1) round_number,coalesce(latest.document_version,d.version) version,
      coalesce(latest.document,d.document) document,coalesce(latest.material_task_id,d.task_id) material_task_id,o.order_id,
      r.round_id native_round_id,o.status order_status,r.handed_over_at,confirmed.task_id confirmation_task_id
    FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
    JOIN digital_development_first_publications p USING(source_id) JOIN audit_events e ON e.id=p.event_id
    JOIN digital_production_tasks material ON material.task_id=d.task_id AND material.node_key='development_materials' AND material.state='completed'
    JOIN digital_production_task_access ma ON ma.task_id=material.task_id AND ma.source_id=s.source_id
    JOIN digital_development_material_verifications mv ON mv.source_id=s.source_id AND mv.round_number=1 AND mv.task_id=material.task_id
      AND mv.document_version=d.version AND mv.applied_entries IS NOT NULL
    JOIN digital_development_pattern_links link ON link.source_id=s.source_id
    JOIN pattern_room_orders o ON o.order_id=link.order_id AND o.kind='pattern' AND o.deleted_at IS NULL AND o.created_by=s.created_by
    LEFT JOIN LATERAL (SELECT n.* FROM digital_development_rounds n WHERE n.source_id=s.source_id ORDER BY n.round_number DESC LIMIT 1) latest ON true
    LEFT JOIN LATERAL (SELECT p.native_round_id,i.previous_native_round_id,i.issue_id
      FROM digital_development_patch_decisions p JOIN digital_development_patch_issues i USING(issue_id)
      WHERE i.source_id=s.source_id AND p.decision='patch' AND p.native_order_id=o.order_id
        AND p.native_round_id=o.current_round_id AND i.round_number=coalesce(latest.round_number,1)) patch ON true
    LEFT JOIN pattern_room_rounds r ON r.round_id=o.current_round_id AND r.order_id=o.order_id AND r.cancelled_at IS NULL
      AND (coalesce(patch.previous_native_round_id,r.round_id)=latest.native_round_id OR latest.round_number IS NULL AND EXISTS(SELECT 1 FROM operation_events origin
        WHERE origin.action='pattern_room.order.submitted' AND origin.entity_type='pattern_room_order' AND origin.entity_id=o.order_id::text
          AND origin.after_state->>'roundId'=coalesce(patch.previous_native_round_id,r.round_id)::text AND origin.after_state#>>'{value,developmentSourceId}'=s.source_id::text
          AND origin.after_state#>>'{value,developmentRound}'='1'))
    LEFT JOIN LATERAL (SELECT t.task_id FROM digital_development_route_facts f
      JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_version=f.route_version AND t.state='completed'
         AND t.route_instance_id=coalesce(latest.route_id,material.route_instance_id)
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id AND a.task_kind='development_confirmation'
      JOIN digital_production_task_dependencies dep ON dep.task_id=t.task_id
      JOIN digital_production_tasks tc ON tc.task_id=dep.predecessor_id AND tc.route_instance_id=t.route_instance_id
         AND tc.route_version=t.route_version AND tc.node_key IN ('development_tail_check','development_patch_tail_check') AND tc.state='completed'
      JOIN digital_production_task_access ta ON ta.task_id=tc.task_id AND ta.source_id=s.source_id
      JOIN digital_development_route_facts tf ON tf.task_id=tc.task_id AND tf.source_id=s.source_id
         AND tf.kind='尾查通过' AND tf.route_version=t.route_version
      JOIN digital_development_route_facts sf ON sf.source_id=s.source_id AND sf.route_version=t.route_version
         AND sf.kind IN ('车板完成','补做完成') AND sf.payload->>'nativeRoundId'=r.round_id::text
      JOIN digital_production_tasks st ON st.task_id=sf.task_id AND st.route_version=t.route_version
         AND st.route_instance_id=t.route_instance_id AND st.node_key IN ('development_sewing','development_patch') AND st.state='completed'
      JOIN digital_production_task_access sa ON sa.task_id=st.task_id AND sa.source_id=s.source_id
      WHERE ((patch.issue_id IS NULL AND tc.node_key='development_tail_check' AND st.node_key='development_sewing' AND sf.kind='车板完成')
        OR EXISTS(SELECT 1 FROM digital_development_patch_tasks pc
          JOIN digital_development_patch_tasks pt ON pt.issue_id=pc.issue_id AND pt.purpose='tail' AND pt.task_id=tc.task_id
          JOIN digital_development_patch_tasks pw ON pw.issue_id=pc.issue_id AND pw.purpose='work' AND pw.task_id=st.task_id
          WHERE pc.issue_id=patch.issue_id AND pc.purpose='confirmation' AND pc.task_id=t.task_id AND sf.kind='补做完成'))
        AND r.status='completed' AND r.completed_at IS NOT NULL AND r.handed_over_at IS NOT NULL
        AND f.kind='最终设计确认' AND f.source_id=s.source_id AND f.route_version=coalesce(latest.round_number,1)
        AND f.payload->>'nativeRoundId'=r.round_id::text) confirmed ON true
    WHERE s.source_id=$1 AND s.created_by=$2 AND s.design_style_no IS NOT NULL AND d.status='published'
      AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$3
    ${lock?"FOR UPDATE OF s,o":""}`,[source,actor.actorId,nativeFirstDevelopmentScope])).rows;
  if(rows.length!==1)return missing();
  return rows[0]!;
 }
 private ready(b:Basis){return Boolean(b.confirmation_task_id&&b.native_round_id&&b.order_status==="completed"&&b.handed_over_at);}
 private async images(db:PoolClient,source:string){
  return (await db.query<Image>(`SELECT c.comment_id "commentId",c.version "commentVersion",c.round_number "roundNumber",
    a.attachment_id "attachmentId",a.original_filename name
    FROM digital_development_final_comments c CROSS JOIN LATERAL unnest(c.evidence_refs) picture(id)
    JOIN attachments a ON a.attachment_id=picture.id
    JOIN digital_development_attachment_bindings b ON b.attachment_id=a.attachment_id AND b.source_id=c.source_id
    WHERE c.source_id=$1 AND c.scope_ref='整款' AND a.entity_type='digital_development'
      AND a.entity_id=c.source_id::text AND a.status='ready' AND a.mime_type=ANY($2::text[])
    ORDER BY c.round_number DESC,c.version DESC,a.original_filename,a.attachment_id`,[source,imageMime])).rows;
 }
 private async draft(db:PoolClient,source:string,lock=false){
  return (await db.query<Draft>("SELECT version,based_on_round,basis_version,payload FROM digital_development_round_drafts WHERE source_id=$1"+(lock?" FOR UPDATE":""),[source])).rows[0]??null;
 }
 read(actor:Actor,source:string){
  return this.tx(false,async db=>{
   const b=await this.basis(db,actor,source,false),doc=DevelopmentDocumentSchema.parse(b.document),draft=await this.draft(db,source);
   return {sourceId:source,roundNumber:b.round_number,documentVersion:b.version,instructions:doc.instructions,
    canStart:this.ready(b),draft:draft?{version:draft.version,basedOnRound:draft.based_on_round,basisVersion:draft.basis_version,brief:draft.payload}:null,
    referenceChoices:await this.images(db,source)};
  });
 }
 async authorizeReference(actor:Actor,source:string,attachment:string){
  return this.tx(false,async db=>{
    await this.basis(db,actor,source,false);
    if(!(await this.images(db,source)).some(image=>image.attachmentId===attachment))return missing();
  });
 }
 private async verifyRefs(db:PoolClient,source:string,refs:Ref[]){
  if(!refs.length)return;
  const choices=await this.images(db,source);
  if(refs.some(ref=>!choices.some(row=>row.attachmentId===ref.attachmentId&&row.commentId===ref.commentId&&
    row.commentVersion===ref.commentVersion&&row.roundNumber===ref.roundNumber)))return conflict("引用图片不属于本单这条已保存评语，或原件尚不就绪");
 }
 async taskBasis(actor:Actor,source:string,taskId:string){
  return this.tx(false,async db=>{
    const kind=await nativeBoardTaskKind(db,source,taskId);
    if(!kind)return missing();
    const task=await nativeBoardTask(db,actor,source,taskId,kind,false),brief=briefSchema.parse(task.board_brief);
    const choices=await this.images(db,source);
    const selected=brief.references.map(ref=>choices.find(row=>row.attachmentId===ref.attachmentId&&
      row.commentId===ref.commentId&&row.commentVersion===ref.commentVersion&&row.roundNumber===ref.roundNumber));
    if(selected.some(ref=>!ref))return conflict("本轮发布的说明原件尚未就绪，请核授权原件");
    const document=withoutDevelopmentPrices(DevelopmentDocumentSchema.parse(task.document));
    const returnIssue=(await db.query<{tail_task_id:string;payload:unknown}>(`SELECT i.tail_task_id,f.payload
      FROM digital_development_patch_decisions p JOIN digital_development_patch_issues i USING(issue_id)
      JOIN digital_development_route_facts f ON f.fact_id=i.tail_fact_id AND f.source_id=i.source_id
        AND f.task_id=i.tail_task_id AND f.route_version=i.round_number AND f.kind='尾查退回'
      WHERE p.decision='new_round' AND i.source_id=$1 AND p.native_order_id=$2 AND p.native_round_id=$3
        AND i.round_number=$4-1`,[source,task.native_order_id,task.native_round_id,task.route_version])).rows[0];
    return {sourceId:source,taskId,roundNumber:task.route_version,documentVersion:task.version,
      note:brief.note,document,referenceImages:selected.map(img=>({attachmentId:img!.attachmentId,name:img!.name})),
      ...(returnIssue?{tailReturn:await tailReturnEvidence(db,source,returnIssue.tail_task_id,returnIssue.payload)}:{})};
  });
 }
 private async arrangementTask(db:PoolClient,actor:Actor,source:string,round:number,lock:boolean,taskId:string|null){
  if(!actor.authorizationCapabilities?.includes("todo:view")||!await active(db,actor,"development_clerk",lock))return missing();
  const tasks=(await db.query<{taskId:string;documentVersion:number;assigneeId:string|null;state:string;role:"pattern_room_worker"|"pattern_room_tail_inspector"}>(`
   SELECT t.task_id "taskId",r.document_version "documentVersion",p.assignee_id "assigneeId",t.state,p.required_role role
   FROM digital_development_rounds r JOIN digital_production_task_access clerk ON clerk.task_id=r.material_task_id AND clerk.source_id=r.source_id
   JOIN digital_production_task_access p ON p.source_id=r.source_id AND
     ((p.task_kind='development_pattern' AND p.required_role='pattern_room_worker') OR
      (p.task_kind='development_tail_check' AND p.required_role='pattern_room_tail_inspector'))
   JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_instance_id=r.route_id AND t.route_version=r.round_number AND t.node_key=p.task_kind
   JOIN digital_production_tasks material ON material.task_id=clerk.task_id AND material.state='completed'
   WHERE r.source_id=$1 AND r.round_number=$2 AND clerk.assignee_id=$3 AND clerk.required_role='development_clerk'
     AND p.production_order_id IS NULL
     AND (p.task_id=$4::uuid OR ($4::uuid IS NULL AND p.task_kind='development_pattern'))
   ${lock?"FOR UPDATE OF t,p":""}`,[source,round,actor.actorId,taskId])).rows;
  if(tasks.length!==1)return missing();
  return tasks[0]!;
 }
 arrangement(actor:Actor,source:string,round:number,taskId:string|null=null){
  return this.tx(false,async db=>{
    const task=await this.arrangementTask(db,actor,source,round,false,taskId);
    const candidates=(await db.query<{id:string;name:string}>(`SELECT DISTINCT u.id,u.display_name name
     FROM app_users u JOIN user_role_assignments a ON a.user_id=u.id AND a.role_code=$1 AND a.revoked_at IS NULL
     JOIN business_roles role ON role.role_code=a.role_code AND role.enabled
     JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
     WHERE u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false) ORDER BY name,u.id`,[task.role])).rows;
    return {sourceId:source,roundNumber:round,...task,candidates};
  });
 }
 assignOriginalTask(actor:Actor,source:string,input:z.infer<typeof NativeBoardArrangementInput>,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
  return this.tx(true,async(db,ledger)=>{
    const task=await this.arrangementTask(db,actor,source,input.roundNumber,true,input.taskId);
    const cmd=`development-round:${source}:arrange`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const prior=await ledger.readReceipt(actor.actorId,cmd,key);
    if(prior){
      if(prior.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");
      return prior.response;
    }
    if(task.documentVersion!==input.documentVersion||task.taskId!==input.taskId||task.state!=="pending"||task.assigneeId||
      !await firstDevelopmentActiveRole(db,input.assigneeId,task.role,true)||!await ledger.conditionsReady(input.taskId,false))
      return conflict("本轮原任务安排已变化或办理人无有效岗位");
    const at=this.now().toISOString(),resource={kind:"source" as const,id:source};
    await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[input.taskId,input.assigneeId]);
    await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource,kind:"reassigned",occurredAt:at,
      quality:"现场登记",payload:{assigneeId:input.assigneeId},corrects:null});
    await ledger.markReady(input.taskId,at,"现场登记",null);
    await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource,kind:"ready",occurredAt:at,
      quality:"现场登记",payload:{roundNumber:input.roundNumber,documentVersion:input.documentVersion},corrects:null});
    const result={taskId:input.taskId,roundNumber:input.roundNumber,assigneeId:input.assigneeId};
    await ledger.appendReceipt(actor.actorId,cmd,key,hash,result);
    return result;
  });
 }
 private authorizedCommand<T>(actor:Actor,source:string,kind:string,key:string,input:unknown,
  work:(db:PoolClient,ledger:TaskLifecycleRepository,b:Basis)=>Promise<T>){
  return this.tx(true,async(db,ledger)=>{
   if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
   const b=await this.basis(db,actor,source,true);
   const command=`development-round:${source}:${kind}`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){
     if(prior.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");
     return prior.response as T;
   }
   const result=await work(db,ledger,b);
   await ledger.appendReceipt(actor.actorId,command,key,hash,result);return result;
  });
 }
 save(actor:Actor,source:string,input:z.infer<typeof NativeBoardDraftInput>,key:string){
  return this.authorizedCommand(actor,source,"save",key,input,async(db,_ledger,b)=>{
   const prior=await this.draft(db,source,true);
   if(b.round_number!==input.basedOnRound||b.version!==input.basisVersion||(prior?.version??0)!==input.expectedDraftVersion||
      prior&&(prior.based_on_round!==b.round_number||prior.basis_version!==b.version))return conflict("已有新轮次或复版草稿已变化");
   if(!prior&&!this.ready(b))return conflict("请先完成本轮尾查与原打板内部交接");
   await this.verifyRefs(db,source,input.brief.references);
   const version=input.expectedDraftVersion+1;
   await db.query(`INSERT INTO digital_development_round_drafts(source_id,based_on_round,basis_version,version,payload,updated_by)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source_id) DO UPDATE SET version=excluded.version,payload=excluded.payload,updated_by=excluded.updated_by`,
    [source,b.round_number,b.version,version,JSON.stringify(input.brief),actor.actorId]);
   return {draftVersion:version};
  });
 }
 publish(actor:Actor,source:string,input:z.infer<typeof NativeBoardPublishInput>,key:string){
  return this.authorizedCommand(actor,source,"publish",key,input,async(db,ledger,b)=>{
   const draft=await this.draft(db,source,true);
   if(!draft||draft.version!==input.expectedDraftVersion||draft.based_on_round!==b.round_number||draft.basis_version!==b.version||
      b.round_number!==input.basedOnRound||b.version!==input.basisVersion)return conflict("本轮正式资料或复版草稿已变化");
   if(!this.ready(b))return conflict("请先完成本轮尾查与原打板内部交接");
   const brief=briefSchema.parse(draft.payload);
   if(!brief.note&&!brief.references.length)return conflict("请写明本次修改要求或选用说明图");
   await this.verifyRefs(db,source,brief.references);
   const fixed=await readFirstDevelopmentFixedCutter(db,true);
   if(!fixed.valid||!fixed.assigneeId)return conflict("固定裁板人已失效，未建立新轮");
   const original=DevelopmentDocumentSchema.parse(b.document);
   const document:DevelopmentDocument=DevelopmentDocumentSchema.parse({...original,instructions:brief.instructions});
   const round=b.round_number+1,version=b.version+1,route=randomUUID(),nativeRound=randomUUID(),at=this.now().toISOString();
   await this.patterns.startNativeDevelopmentRevision(db,actor,{sourceId:source,orderId:b.order_id,previousNativeRoundId:b.native_round_id!,
    nativeRoundId:nativeRound,roundNumber:round,reason:(brief.note||"本轮有已保存的修改说明图").slice(0,2000)});
   await db.query(`INSERT INTO digital_development_rounds(source_id,round_number,based_on_round,document_version,basis_version,document,
     board_brief,route_id,native_order_id,native_round_id,material_task_id,created_by,published_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[source,round,b.round_number,version,b.version,JSON.stringify(document),
     JSON.stringify(brief),route,b.order_id,nativeRound,b.material_task_id,actor.actorId,at]);
   const made=await this.dispatchPublishedRound(db,ledger,actor,source,route,round,version,b.material_task_id,fixed.assigneeId,at,nativeRound);
   await db.query("DELETE FROM digital_development_round_drafts WHERE source_id=$1",[source]);
   return made;
  });
 }
 /** Called only by the original technical supervisor's locked tail decision.
     The same R2 publication/worker routing is used without fabricating customer approval. */
 async publishTailRedo(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,input:{
   source:string;order:string;nativeRound:string;previousRound:number;version:number;document:unknown;materialTask:string;reason:string;
 }){
   const {source,order,nativeRound,previousRound,version,document,materialTask,reason}=input;
   const proof=(await db.query(`SELECT 1 FROM digital_development_patch_decisions p JOIN digital_development_patch_issues i USING(issue_id)
     JOIN pattern_room_orders o ON o.order_id=p.native_order_id AND o.current_round_id=p.native_round_id
     WHERE i.source_id=$1 AND p.native_order_id=$2 AND p.native_round_id=$3 AND p.decision='new_round'
      AND p.decided_by=$4 AND i.round_number=$5 AND i.document_version=$6 AND o.status='pending_assignment'`,
     [source,order,nativeRound,actor.actorId,previousRound,version])).rowCount;
   if(!proof)return missing();
   const fixed=await readFirstDevelopmentFixedCutter(db,true);
   if(!fixed.valid||!fixed.assigneeId)return conflict("固定裁板人已失效，未建立新轮");
   if(await this.draft(db,source,true))return conflict("已有本单其他复版草稿，请先核对");
   const original=DevelopmentDocumentSchema.parse(document),round=previousRound+1,newVersion=version+1,route=randomUUID(),at=this.now().toISOString();
   const brief:Brief={note:reason,instructions:original.instructions,references:[]};
   await db.query(`INSERT INTO digital_development_rounds(source_id,round_number,based_on_round,document_version,basis_version,document,
     board_brief,route_id,native_order_id,native_round_id,material_task_id,created_by,published_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[source,round,previousRound,newVersion,version,JSON.stringify(original),
     JSON.stringify(brief),route,order,nativeRound,materialTask,actor.actorId,at]);
   return this.dispatchPublishedRound(db,ledger,actor,source,route,round,newVersion,materialTask,fixed.assigneeId,at,nativeRound);
 }
 private async dispatchPublishedRound(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,route:string,
   round:number,version:number,materials:string,cutter:string,at:string,nativeRound:string){
   const paper=await createNativeBoardTask(db,ledger,actor,source,route,round,"development_pattern","pattern_room_worker",null,materials,at);
   const cutting=await createNativeBoardTask(db,ledger,actor,source,route,round,"development_cutting","pattern_room_worker",cutter,paper,at);
   await ledger.addCondition(cutting,"handover_received","activation");
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
     VALUES($1,$2,$3,'development_round_published','digital_development',$4,$5)`,
    [randomUUID(),actor.requestId,actor.actorId,source,JSON.stringify({roundNumber:round,documentVersion:version,nativeRoundId:nativeRound,sameOrderBoardRevision:true})]);
   return {sourceId:source,roundNumber:round,documentVersion:version,taskId:paper};
 }
}
export async function createNativeBoardTask(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,route:string,
 round:number,kind:string,role:string,assignee:string|null,predecessor:string,at:string){
 const id=randomUUID();
 await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
   VALUES($1,$2,$3,$4,$5,$6)`,[id,source,kind,role,assignee,actor.actorId]);
 await ledger.insertTask(id,kind,route,round,1);
 await ledger.addPredecessor(id,predecessor);
 await ledger.addCondition(id,"business_recorded","completion");
 await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource:{kind:"source",id:source},kind:"created",occurredAt:at,
   quality:"现场登记",payload:{predecessor},corrects:null});
 return id;
}

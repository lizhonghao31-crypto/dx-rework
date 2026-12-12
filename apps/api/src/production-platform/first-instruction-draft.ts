import {nativeInstructionReadiness,nativePreparationAdoption} from "./c2-native-instruction-readiness.js";
import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {initialInstruction,instructionErrors,instructionMatchesTechnicalSizes,type PublishFirstInstruction,type FirstInstructionDraft,type InstructionDocument,type SaveFirstInstructionDraft} from "@dx-rework/contracts/first-development-instruction";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {isRootActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {formalHash} from "./formal-order-time.js";
import {C2NativeWarehouseFabric} from "./c2-native-warehouse-fabric.js";
import type {C2NativeTechnicalReview} from "./c2-native-technical-review.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

type OrderRow={production_order_id:string;source_id:string;source_round:number;source_version:number;version:number;
 design_style_no:string;customer_code:string;contract_delivery_date:string|null;primary_merchandiser_id:string;
 payload:unknown;cut_started:boolean;creation_event_id:string;published_source_version:number};
type DraftRow={version:number;published_version:number|null;order_version:number;source_version:number;source_round:number;document:InstructionDocument};
type Line=FirstInstructionDraft["order"]["lines"][number];
const conflict=(message:string):never=>{throw new ApplicationError("INSTRUCTION_CONFLICT",message,409);};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","大货制单不在本单授权范围",404);};
const invalid=(message:string):never=>{throw new ApplicationError("VALIDATION_ERROR",message,400);};
type MerchandiserOrderRow={orderId:string;orderNumber:string;poNumbers:string[];publishedVersion:number|null};
const merchandiserOrderPageSize=15;

/** Only Release's before-publication draft command. A draft never qualifies an order to cut. */
export class FirstInstructionDraftService {
 constructor(private readonly pool:Pool,private readonly technicalReview?:Pick<C2NativeTechnicalReview,"instructionBasis">,
  private readonly materialEvidence=false,readonly publishMode:"off"|"first-only"|"enabled"="off"){}
 private canPublishDraft(draft?:DraftRow){
  return this.publishMode==="enabled"||(this.publishMode==="first-only"&&draft?.published_version==null);
 }
 private async transaction<T>(write:boolean,run:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const result=await run(db,ledger);
   await db.query("COMMIT");
   return result;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 private async authorizedOrder(db:PoolClient,actor:TrustedActorContext,orderId:string,write:boolean,primaryOnly=false){
  const row=(await db.query<OrderRow>(`SELECT o.production_order_id,o.source_id,o.source_round,o.source_version,
    o.version,o.design_style_no,o.customer_code,o.contract_delivery_date::text,o.primary_merchandiser_id,o.creation_event_id,
    d.document AS payload,d.version AS published_source_version,EXISTS(
     SELECT 1 FROM digital_sourcing_budget_bindings binding JOIN cutting_orders cutting USING(sourcing_case_id)
     JOIN cutting_records record USING(cutting_order_id) WHERE binding.production_order_id=o.production_order_id
    ) AS cut_started
   FROM digital_production_orders o JOIN digital_development_documents d USING(source_id)
   WHERE o.production_order_id=$1 AND d.status='published' ${primaryOnly?"AND o.primary_merchandiser_id=$2":""}
   ${write?"FOR UPDATE OF o FOR SHARE OF d":""}`,primaryOnly?[orderId,actor.actorId]:[orderId])).rows[0]??missing();
  const root=isRootActor(actor)&&(await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[actor.actorId])).rows[0]?.allowed===true;
  const merchant=actor.actorId===row.primary_merchandiser_id&&actor.actorRoles.includes("order_merchandiser")&&await firstDevelopmentActiveRole(db,actor.actorId,"order_merchandiser",write);
  if(!root&&!merchant)missing();
  if(row.source_version!==row.published_source_version)conflict("开发资料版次已变化，须从原来源重新核对");
  return row;
 }
 private async lines(db:PoolClient,orderId:string){
  return (await db.query<Line>(`SELECT po.line_id AS "lineId",po.po_number AS "poNumber",
    po.temporary_style_no AS "temporaryStyleNo",po.color,sum(s.quantity)::int AS quantity,
    jsonb_agg(jsonb_build_object('size',s.size,'quantity',s.quantity) ORDER BY s.size COLLATE "C") AS sizes
   FROM digital_production_po_lines po JOIN digital_production_po_sizes s USING(line_id)
   WHERE po.production_order_id=$1 GROUP BY po.line_id ORDER BY po.position`,[orderId])).rows;
 }
 private source(row:OrderRow){return DevelopmentDocumentSchema.parse(row.payload);}
 private basis(row:OrderRow){return `${row.source_id}:${row.source_round}:${row.source_version}`;}
 private async imageIds(db:PoolClient,row:OrderRow,lock=false){
  const ids=this.source(row).files.filter(f=>f.kind==="款图"||f.kind==="局部图").map(f=>f.attachmentId);
  if(!ids.length)return new Set<string>();
  return new Set((await db.query<{attachment_id:string}>(`SELECT a.attachment_id FROM digital_development_attachment_bindings b
    JOIN attachments a USING(attachment_id)
    WHERE b.source_id=$1 AND a.attachment_id=ANY($2::uuid[]) AND a.status='ready' AND a.entity_type='digital_development'
      AND a.entity_id=b.source_id::text AND a.mime_type IN ('image/jpeg','image/png','image/webp')${lock?" FOR SHARE OF a,b":""}`,[row.source_id,ids])).rows.map(a=>a.attachment_id));
 }
 private async seed(db:PoolClient,row:OrderRow,lines:Line[]){
  const original=this.source(row),document=initialInstruction(),allowed=await this.imageIds(db,row);
  document.sizes=[...new Set(lines.flatMap(line=>line.sizes.map(size=>size.size)))];
  document.secondaryCraft=original.craft;
  if(original.craftSteps)document.craftSteps=original.craftSteps;
  document.unit=original.unit;
  document.comments=original.instructions;
  document.measurements=original.measurements.map(m=>({id:randomUUID(),name:m.name,tolerance:"",method:"",values:document.sizes.map(s=>m.values[original.sizes.indexOf(s)]??"")}));
  document.images=original.files.filter(f=>allowed.has(f.attachmentId)).map(f=>({attachmentId:f.attachmentId,kind:f.kind==="款图"?"款图":"其它工艺",description:""}));
  // Seed material identities from the published source, not from a budget or contract.
  document.fabrics=original.materials.filter(m=>m.category!=="辅料").map(m=>({id:m.materialId,name:m.name,part:m.label,
   colors:Object.fromEntries(lines.map(line=>[line.lineId,m.color])),remarks:[m.width,m.weight,m.composition].filter(Boolean).join("／")}));
  document.accessories=original.materials.filter(m=>m.category==="辅料").map(m=>({id:m.materialId,group:"车缝",
   garmentColors:[...new Set(lines.map(line=>line.color))].join("、"),materialColor:m.color,name:m.name,category:"",part:m.label,
   specification:m.specification,consumption:original.materialUsageSource==="published_pattern"?"":m.consumption,remarks:""}));
  return document;
 }
 private async draft(db:PoolClient,id:string){
  return (await db.query<DraftRow>(`SELECT version,(to_jsonb(i)->>'published_version')::int published_version,
   order_version,source_version,source_round,document FROM digital_instruction_documents i WHERE production_order_id=$1`,[id])).rows[0];
 }
 private orderView(row:OrderRow,lines:Line[]):FirstInstructionDraft["order"]{
  return {productionOrderId:row.production_order_id,version:row.version,designStyleNo:row.design_style_no,
   customerCode:row.customer_code,contractDeliveryDate:row.contract_delivery_date,lines};
 }
 private async publication(db:PoolClient,row:OrderRow,draft?:DraftRow){
  const adoption=this.materialEvidence?await nativePreparationAdoption(db,row):null;
  const fabric=adoption?await C2NativeWarehouseFabric.instructionBasis(db,row):null;
  const readiness=this.canPublishDraft(draft)&&this.technicalReview&&adoption&&fabric?
    await nativeInstructionReadiness(db,row,this.technicalReview,adoption,fabric):null;
  return {adoption,fabric,readiness};
 }
 private async project(db:PoolClient,row:OrderRow,draft?:DraftRow):Promise<FirstInstructionDraft>{
  const lines=await this.lines(db,row.production_order_id);
  if(draft&&(draft.source_round!==row.source_round||draft.source_version!==row.source_version||draft.order_version!==row.version))
   conflict("原制单草稿的母单或开发资料已变更，请核对原记录");
  const {fabric,readiness}=await this.publication(db,row,draft);
  const reviewed=!readiness&&this.publishMode!=="first-only"
   ?await this.technicalReview?.instructionBasis(db,row.source_id,row.source_round,row.source_version,row.customer_code):null;
  return {order:this.orderView(row,lines),version:draft?.version??0,publishedVersion:draft?.published_version??null,
   sourceRound:row.source_round,developmentBasis:this.basis(row),canEdit:!row.cut_started,
   ...(reviewed?{nativeReviewedBasis:reviewed}:{}),
   ...(fabric?{nativeFabricBasis:{purchaseScopes:fabric.purchaseScopes,reason:fabric.reason,report:fabric.report,accepted:fabric.usable}}:{}),
   ...(readiness?{readiness:{revision:readiness.revision,finalReasons:readiness.finalReasons,
     technicalRevision:readiness.technicalRevision,technicalSizeTable:readiness.technicalSizeTable}}:{}),
   document:draft?.document??await this.seed(db,row,lines)};
 }
 read(actor:TrustedActorContext,id:string){
  return this.transaction(false,async db=>this.project(db,await this.authorizedOrder(db,actor,id,false),await this.draft(db,id)));
 }
 private async requireMerchandiserLookup(db:PoolClient,actor:TrustedActorContext){
  const capabilities=actor.authorizationCapabilities??[actor.authorizationCapability];
  if(!actor.actorRoles.includes("order_merchandiser")||!capabilities.includes("todo:view")||
     !await firstDevelopmentActiveRole(db,actor.actorId,"order_merchandiser"))
   throw new ApplicationError("FORBIDDEN","当前身份无权查询本人负责的正式订单",403);
 }
 // Only the current primary assignment understood by the existing instruction
 // lane. No task, quotation, supplier case, or historic order confers access.
 merchandiserOrders(actor:TrustedActorContext,{page,search}:{page:number;search:string}){
  return this.transaction(false,async db=>{
   await this.requireMerchandiserLookup(db,actor);
   const result=(await db.query<{total:number;items:MerchandiserOrderRow[]}>(`
    WITH matches AS (
     SELECT o.production_order_id,o.design_style_no
     FROM digital_production_orders o JOIN digital_development_documents d USING(source_id)
     WHERE o.primary_merchandiser_id=$1 AND d.status='published' AND d.version=o.source_version
      AND ($2='' OR strpos(lower(o.design_style_no),lower($2))>0 OR strpos(o.production_order_id::text,lower($2))>0
       OR EXISTS(SELECT 1 FROM digital_production_po_lines po WHERE po.production_order_id=o.production_order_id
        AND strpos(lower(po.po_number),lower($2))>0))
    ), visible AS (
     SELECT * FROM matches ORDER BY design_style_no COLLATE "C",production_order_id LIMIT $3 OFFSET $4
    )
    SELECT (SELECT count(*)::int FROM matches) AS total,coalesce((
      SELECT jsonb_agg(jsonb_build_object('orderId',o.production_order_id,'orderNumber',o.design_style_no,
       'poNumbers',ARRAY(SELECT po.po_number FROM digital_production_po_lines po WHERE po.production_order_id=o.production_order_id
        AND po.po_number IS NOT NULL ORDER BY po.position,po.line_id),
       'publishedVersion',v.version) ORDER BY o.design_style_no COLLATE "C",o.production_order_id)
      FROM visible o LEFT JOIN digital_instruction_documents d ON d.production_order_id=o.production_order_id
       LEFT JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version
     ),'[]'::jsonb) AS items`,[actor.actorId,search,merchandiserOrderPageSize,(page-1)*merchandiserOrderPageSize])).rows[0]!;
   return {...result,page,pageSize:merchandiserOrderPageSize};
  });
 }
 readMerchandiserPublication(actor:TrustedActorContext,id:string,version:number):Promise<FirstInstructionDraft>{
  return this.transaction(false,async db=>{
   await this.requireMerchandiserLookup(db,actor);
   const row=await this.authorizedOrder(db,actor,id,false,true);
   const original=(await db.query<{order:FirstInstructionDraft["order"];document:InstructionDocument;sourceRound:number;sourceVersion:number}>(`
    SELECT v.order_snapshot AS "order",v.document,v.source_round AS "sourceRound",v.source_version AS "sourceVersion"
    FROM digital_instruction_documents d JOIN digital_instruction_versions v
      ON v.production_order_id=d.production_order_id AND v.version=d.published_version
    WHERE d.production_order_id=$1 AND v.version=$2`,[id,version])).rows[0];
   if(!original||original.order.productionOrderId!==id)return missing();
   const allowed=await this.imageIds(db,row);
   const document={...original.document,images:original.document.images.filter(image=>allowed.has(image.attachmentId))};
   return {order:original.order,version,publishedVersion:version,sourceRound:original.sourceRound,
    developmentBasis:`${row.source_id}:${original.sourceRound}:${original.sourceVersion}`,canEdit:false,document};
  });
 }
 /** Existing production lane reads a snapshot, never the mutable merchant draft. */
 readPublished(actor:TrustedActorContext,id:string){
  return this.transaction(false,async db=>{
   const root=isRootActor(actor)&&(await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[actor.actorId])).rows[0]?.allowed===true;
   const management=await Promise.all(["production_management","owner_group"].map(role=>actor.actorRoles.includes(role)&&firstDevelopmentActiveRole(db,actor.actorId,role)));
   if(!root&&!management.includes(true))return undefined;
   return (await db.query(`SELECT v.version,v.source_round AS "sourceRound",v.source_version AS "sourceVersion",
    v.order_snapshot AS "order",v.document,b.basis_json AS "basis"
    FROM digital_instruction_documents d JOIN digital_instruction_versions v
      ON v.production_order_id=d.production_order_id AND v.version=d.published_version
    JOIN digital_instruction_preparation_bases b ON b.production_order_id=v.production_order_id AND b.instruction_version=v.version
    WHERE d.production_order_id=$1`,[id])).rows[0]??null;
  });
 }
 save(actor:TrustedActorContext,id:string,input:SaveFirstInstructionDraft,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))invalid("缺少有效操作标识");
  return this.transaction(true,async(db,ledger)=>{
   const order=await this.authorizedOrder(db,actor,id,true);
   const command="instruction:"+id+":save", hash=formalHash(input);
   const previous=await ledger.readReceipt(actor.actorId,command,key);
   if(previous){
    if(previous.payload_hash!==hash)conflict("同一操作标识已用于不同资料");
    return previous.response as FirstInstructionDraft;
   }
   if(order.cut_started)conflict("已经开裁，制单内容只读");
   const draft=await this.draft(db,id);
   if((draft?.version??0)!==input.expectedVersion||order.version!==input.orderVersion||order.source_round!==input.sourceRound||
      this.basis(order)!==input.expectedDevelopmentBasis||(draft&&(draft.source_version!==order.source_version||draft.source_round!==order.source_round)))
    conflict("母单或制单已更新，请重新打开");
   const original=this.source(order),document=input.document,ids=await this.imageIds(db,order);
   if(document.secondaryCraft!==original.craft||formalHash(document.craftSteps??[])!==formalHash(original.craftSteps??[]))
    invalid("本批仅沿用原已确认无二次工艺的来源");
   if(document.images.some(image=>!ids.has(image.attachmentId)))throw new ApplicationError("FORBIDDEN","只能沿用本单已发布开发资料的原件",403);
   const po=new Set((await this.lines(db,id)).map(line=>line.lineId));
   if(document.fabrics.some(material=>Object.keys(material.colors).some(line=>!po.has(line))))invalid("面料颜色必须对应本单母单款色");
   const saved=(await db.query<DraftRow>(`INSERT INTO digital_instruction_documents(production_order_id,version,order_version,document,source_round,source_version,updated_by)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(production_order_id) DO UPDATE SET
    version=EXCLUDED.version,order_version=EXCLUDED.order_version,document=EXCLUDED.document,
    updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP
    WHERE digital_instruction_documents.version=$8
    RETURNING version,(to_jsonb(digital_instruction_documents)->>'published_version')::int published_version,order_version,source_version,source_round,document`,
   [id,input.expectedVersion+1,order.version,JSON.stringify(document),order.source_round,order.source_version,actor.actorId,input.expectedVersion])).rows[0]
    ??conflict("制单已更新，请重新打开");
   const value=await this.project(db,order,saved);
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'save','digital_instruction',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,id,
    JSON.stringify({version:value.version,orderVersion:order.version,sourceRound:order.source_round,sourceVersion:order.source_version})]);
   await ledger.appendReceipt(actor.actorId,command,key,hash,value);
   return value;
  });
 } publish(actor:TrustedActorContext,id:string,input:PublishFirstInstruction,key:string){
  if(this.publishMode==="off")return missing();
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return invalid("缺少有效操作标识");
  return this.transaction(true,async(db,ledger)=>{
   const row=await this.authorizedOrder(db,actor,id,true);
   const command="instruction:"+id+":publish",hash=formalHash(input);
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){
    if(prior.payload_hash!==hash)conflict("同一操作标识已用于不同资料");
    return prior.response as {publishedVersion:number};
   }
   const draft=await this.draft(db,id);
   // Recover the original command above, but do not publish again when intake is stopped.
   if(!this.canPublishDraft(draft))return missing();
   if(row.cut_started||!draft||draft.version!==input.expectedVersion||row.version!==input.orderVersion||
      draft.order_version!==row.version||draft.source_round!==row.source_round||draft.source_version!==row.source_version||
      this.basis(row)!==input.expectedDevelopmentBasis)return conflict("母单或制单已更新，请重新打开");
   if(draft.published_version===draft.version)return {publishedVersion:draft.version};
   const {readiness}=await this.publication(db,row,draft);
   if(!readiness)return missing();
   if(readiness.revision!==input.expectedReadinessRevision||
      readiness.technicalRevision!==input.expectedPatternRevision)conflict("产前依据已变化，请刷新");
   if(readiness.finalReasons.length||!readiness.technicalSizeTable||!readiness.technicalRevision||!readiness.basis)
    return conflict(readiness.finalReasons.join("；")||"本单正式制单依据未齐");
   const order=this.orderView(row,await this.lines(db,id));
   const document=draft.document;
   if(!instructionMatchesTechnicalSizes(document,order,readiness.technicalSizeTable))
    conflict("制单尺寸与当前有效技术尺寸表不一致，请在原制单采用当前技术表");
   const issues=instructionErrors(document,order);
   if(issues.length)conflict(issues.join("；"));
   const attachments=await this.imageIds(db,row,true);
   if(document.images.some(image=>!attachments.has(image.attachmentId)))conflict("本单原款图或附件已变化，请重新核对");
   await db.query(`INSERT INTO digital_instruction_versions(production_order_id,version,order_version,document,order_snapshot,source_round,source_version,published_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,draft.version,row.version,JSON.stringify(document),JSON.stringify(order),row.source_round,row.source_version,actor.actorId]);
   await db.query(`INSERT INTO digital_instruction_preparation_bases(production_order_id,instruction_version,readiness_revision,technical_revision,basis_json)
    VALUES($1,$2,$3,$4,$5)`,[id,draft.version,readiness.revision,readiness.technicalRevision,JSON.stringify(readiness.basis)]);
   await db.query("UPDATE digital_instruction_documents SET published_version=$2 WHERE production_order_id=$1 AND version=$2",[id,draft.version]);
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'publish','digital_instruction',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,id,
    JSON.stringify({version:draft.version,sourceRound:row.source_round,sourceVersion:row.source_version,readinessRevision:readiness.revision})]);
   const receipt={publishedVersion:draft.version};
   await ledger.appendReceipt(actor.actorId,command,key,hash,receipt);
   return receipt;
  });
 }
}

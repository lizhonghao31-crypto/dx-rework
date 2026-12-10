import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {formalHash} from "./formal-order-time.js";

const quantity=z.object({lineId:z.uuid().nullable(),materialId:z.uuid(),name:z.string().trim().min(1).max(200),
 quantity:z.number().positive().max(10000000),unit:z.string().trim().min(1).max(20)}).strict();
export const NativePreparationMaterialInput=z.object({
 kind:z.enum(["design_handover","material_investment"]),scopeRef:z.literal("whole").default("whole"),
 expectedVersion:z.number().int().nonnegative(),state:z.enum(["ready","partial"]),
 occurredAt:z.iso.datetime({offset:true}),note:z.string().trim().min(1).max(1000),
 quantities:z.array(quantity).max(400).default([]),evidenceIds:z.array(z.uuid()).max(40).default([]),
 sourceDocumentVersion:z.number().int().positive().nullable().default(null),
 recipientId:z.uuid().nullable().default(null),investmentMaterialId:z.uuid().optional(),
 investmentQuantityCorrection:z.object({index:z.number().int().nonnegative(),previous:quantity}).strict().optional(),
}).strict().superRefine((v,ctx)=>{
 if(new Set(v.evidenceIds).size!==v.evidenceIds.length)ctx.addIssue({code:"custom",message:"凭证不可重复",path:["evidenceIds"]});
 if(new Set(v.quantities.map(keyOf)).size!==v.quantities.length)ctx.addIssue({code:"custom",message:"同一款色物料及单位不能重复",path:["quantities"]});
 if(v.investmentQuantityCorrection&&(v.kind!=="material_investment"||v.quantities.length!==1))
  ctx.addIssue({code:"custom",message:"投面辅料订正必须明确原明细且只提交一条",path:["investmentQuantityCorrection"]});
 if(v.investmentMaterialId&&!v.quantities.some(q=>q.materialId===v.investmentMaterialId))
  ctx.addIssue({code:"custom",message:"本次投料物料不在实际明细中",path:["investmentMaterialId"]});
});
type Input=z.infer<typeof NativePreparationMaterialInput>;
type Quantity=z.infer<typeof quantity>;
type Actor=TrustedActorContext;
type Target={kind:"source"|"order";id:string};
type Material=DevelopmentDocument["materials"][number];
type Occurrence={fingerprint:string;occurredAt:string};
type HandoverMaterial={materialId:string;category:string;supplier:string;name:string;quantity:string;color:string;
 specification:string;width:string;weight:string;composition:string;quantityUnit:string;garmentColor:string;supplierId?:string|undefined};
type Basis={materialIds:string[];materialFingerprints:Record<string,string>;sourceDocumentVersion:number;fingerprint:string;
 handoverRecordId:string;handoverVersion:number};
type Body=Omit<Input,"investmentQuantityCorrection">&{investmentScopeBasis:Basis;handoverMaterials?:HandoverMaterial[];
 investmentQuantityOccurrences?:Record<string,Occurrence>;investmentMaterialOccurrences?:Record<string,Occurrence>};
type Head={record_id:string;version:number;body:Body};
type Scope={production_order_id:string;source_id:string;source_version:number;designer_id:string;primary_merchandiser_id:string;document:unknown};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","物料不在本单原岗位范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("PREPARATION_CONFLICT",message,409);};
const fingerprint=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function keyOf(row:Quantity){return JSON.stringify([row.materialId,row.lineId,row.unit,null]);}
function materialScope(materials:Material[]){
 return materials.filter(m=>m.name.trim()&&m.quantity.trim())
 .map(m=>[m.materialId,m.category,m.name,m.quantity,m.color,m.specification,m.supplier,m.width??"",m.weight??"",m.composition??""] as const)
 .sort((a,b)=>a[0].localeCompare(b[0],"en"));
}
function handoverMaterial(m:Material):HandoverMaterial{
 return {materialId:m.materialId,category:m.category,supplier:m.supplier,name:m.name,quantity:m.quantity,color:m.color,
  specification:m.specification,width:m.width??"",weight:m.weight??"",composition:m.composition??"",quantityUnit:m.quantityUnit??"",
  garmentColor:m.garmentColor??"",...(m.supplierReference?{supplierId:m.supplierReference.supplierId}:{})};
}
function applyQuantities(previous:Quantity[],input:Input){
 const correction=input.investmentQuantityCorrection;
 if(correction){
  const original=previous[correction.index],expected=correction.previous,replacement=input.quantities[0]!;
  if(!original||keyOf(original)!==keyOf(expected)||original.name!==expected.name||original.quantity!==expected.quantity)
   conflict("所选原投料明细已变化，请刷新");
  if(previous.some((row,index)=>index!==correction.index&&keyOf(row)===keyOf(replacement)))conflict("订正后已有同款色物料记录");
  return previous.map((row,index)=>index===correction.index?replacement:row);
 }
 const merged=new Map(previous.map(row=>[keyOf(row),row]));
 for(const row of input.quantities)merged.set(keyOf(row),row);
 return [...merged.values()];
}

export class NativePreparationMaterialService{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async withTransaction<T>(write:boolean,run:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const value=await run(db,ledger);await db.query("COMMIT");return value;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 private async scope(db:PoolClient,actor:Actor,target:Target,lock:boolean){
  const scope=(await db.query<Scope>(`SELECT o.production_order_id,o.source_id,o.source_version,s.created_by AS designer_id,o.primary_merchandiser_id,d.document
   FROM digital_production_orders o JOIN digital_production_sources s ON s.source_id=o.source_id
   JOIN digital_development_documents d ON d.source_id=o.source_id AND d.status='published' AND d.version=o.source_version
   JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
     AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101' AND a.revision=1
   WHERE ${target.kind==="source"?"o.source_id":"o.production_order_id"}=$1 AND o.source_round=1
     ${lock?"FOR UPDATE OF o,d":""}`,[target.id])).rows[0]??missing();
  const designer=target.kind==="source",role=designer?"sample_designer":"order_merchandiser";
  if(actor.actorId!==(designer?scope.designer_id:scope.primary_merchandiser_id)||!actor.actorRoles.includes(role)||
     !await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return missing();
  return scope;
 }
 async hasAdoptedOrder(orderId:string){
  return Boolean((await this.pool.query(`SELECT 1 FROM digital_production_orders o JOIN digital_preparation_rule_adoptions a
   ON a.resource_kind='order' AND a.resource_id=o.production_order_id AND a.creation_event_id=o.creation_event_id
   AND a.rule_version='production-readiness-20261101' AND a.revision=1
   WHERE o.production_order_id=$1 AND o.source_round=1`,[orderId])).rowCount);
 }
 private async head(db:PoolClient,source:string,kind:Input["kind"]){
  return (await db.query<Head>(`SELECT record_id,version,body FROM digital_preparation_material_versions
   WHERE resource_kind='source' AND resource_id=$1 AND kind=$2 AND scope_ref='whole' ORDER BY version DESC LIMIT 1`,[source,kind])).rows[0];
 }
 private async lines(db:PoolClient,id:string){
  return (await db.query<{lineId:string;poNumber:string|null;color:string}>(`SELECT line_id AS "lineId",po_number AS "poNumber",color
    FROM digital_production_po_lines WHERE production_order_id=$1 ORDER BY position`,[id])).rows;
 }
 read(actor:Actor,target:Target){
  return this.withTransaction(false,async db=>{
   const s=await this.scope(db,actor,target,false);
   const handed=await this.head(db,s.source_id,"design_handover"),investment=await this.head(db,s.source_id,"material_investment");
   return {sourceId:s.source_id,orderId:s.production_order_id,sourceVersion:s.source_version,recipientId:s.primary_merchandiser_id,
    handover:handed??null,investment:target.kind==="order"?investment??null:null,lines:await this.lines(db,s.production_order_id)};
  });
 }
 record(actor:Actor,target:Target,input:Input,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  return this.withTransaction(true,async(db,ledger)=>{
   const s=await this.scope(db,actor,target,true),handoff=target.kind==="source",kind=handoff?"design_handover":"material_investment";
   if(input.kind!==kind||Date.parse(input.occurredAt)>this.now().getTime())conflict("请从原入口登记实际办理时间");
   const command=`preparation:${target.kind}:${target.id}:record`,hash=formalHash(input);
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){if(prior.payload_hash!==hash)conflict("操作标识已用于不同内容");return prior.response;}
   const last=await this.head(db,s.source_id,kind);
   if((last?.version??0)!==input.expectedVersion)conflict("原记录已更新，请重新读取");
   const materials=DevelopmentDocumentSchema.parse(s.document).materials,scope=materialScope(materials),version=input.expectedVersion+1;
   const recordId=last?.record_id??randomUUID();
   if(input.evidenceIds.length&&(await db.query(`SELECT a.attachment_id FROM digital_development_attachment_bindings b
     JOIN attachments a USING(attachment_id) WHERE b.source_id=$1 AND a.entity_type='digital_development' AND a.entity_id=b.source_id::text
     AND a.attachment_id=ANY($2::uuid[]) AND a.status='ready' FOR SHARE OF a`,[s.source_id,input.evidenceIds])).rows.length!==input.evidenceIds.length)
    conflict("凭证不属于本单已授权的原资料");
   let body:Body;
   if(handoff){
    if(input.state!=="ready"||input.sourceDocumentVersion!==s.source_version||input.recipientId!==s.primary_merchandiser_id||
       input.quantities.length||input.investmentMaterialId||!await firstDevelopmentActiveRole(db,s.primary_merchandiser_id,"order_merchandiser",true))
     conflict("请将本轮有效发布资料交给本单在岗主跟单");
    const ids=scope.map(row=>row[0]);
    if(!scope.some(row=>row[1]==="主布")||new Set(ids).size!==ids.length)conflict("没有唯一有效的本轮主料");
    body={...input,handoverMaterials:materials.filter(m=>ids.includes(m.materialId)).map(handoverMaterial),investmentScopeBasis:{
     materialIds:ids,materialFingerprints:Object.fromEntries(scope.map(row=>[row[0],fingerprint(row)])),
     sourceDocumentVersion:s.source_version,fingerprint:fingerprint(scope),handoverRecordId:recordId,handoverVersion:version}};
   }else{
    if(input.sourceDocumentVersion!==null||input.recipientId!==null||!input.quantities.length||!input.investmentMaterialId)
     conflict("请从本单选择需登记的实际投料");
    const handed=await this.head(db,s.source_id,"design_handover")??conflict("请先由原设计师交接本轮有效物料");
    const basis=handed.body.investmentScopeBasis;
    if(handed.body.recipientId!==actor.actorId||handed.body.state!=="ready"||basis.sourceDocumentVersion!==s.source_version||
       basis.handoverRecordId!==handed.record_id||basis.handoverVersion!==handed.version||basis.fingerprint!==fingerprint(scope))
     conflict("设计交资料版本已变化，请核原交接");
    if(last&&last.body.investmentScopeBasis.handoverVersion!==basis.handoverVersion)
     conflict("已有实投记录与新交接版本不同，请先核原物料");
    const previous=last?.body.quantities??[],quantities=applyQuantities(previous,input),lines=await this.lines(db,s.production_order_id);
    const poMode=new Map<string,"shared"|"perLine">();
    for(const row of quantities){
     const original=handed.body.handoverMaterials?.find(m=>m.materialId===row.materialId);
     if(!original||row.name!==original.name||!original.quantityUnit||row.unit!==original.quantityUnit)
      conflict("投料必须沿本次交接的原物料和数量单位");
     if(row.lineId){
      const line=lines.find(l=>l.lineId===row.lineId);
      if(!line||original?.garmentColor&&original.garmentColor!==line.color)conflict("该原物料不属于所选母单款色");
     }else if(original?.garmentColor)conflict("按款色指定的原料不能登记为整单共享");
     const mode=row.lineId?"perLine":"shared";
     if(poMode.has(row.materialId)&&poMode.get(row.materialId)!==mode)conflict("同一物料不能混用共享和分 PO 采购范围");
     poMode.set(row.materialId,mode);
    }
    const occurrences={...last?.body.investmentQuantityOccurrences},selected=input.quantities.filter(row=>row.materialId===input.investmentMaterialId);
    if(input.investmentQuantityCorrection)delete occurrences[keyOf(input.investmentQuantityCorrection.previous)];
    for(const row of input.quantities){
     const key=keyOf(row),prev=previous.find(r=>keyOf(r)===key),fp=basis.materialFingerprints[row.materialId];
     if(fp&&(input.investmentQuantityCorrection||row.quantity!==prev?.quantity||selected.length===1&&selected[0]===row))
      occurrences[key]={fingerprint:fp,occurredAt:input.occurredAt};
    }
    const rowEvidence:Record<string,Occurrence>={},matEvidence:Record<string,Occurrence>={};
    for(const row of quantities){
     const key=keyOf(row),event=occurrences[key];
     if(event?.fingerprint!==basis.materialFingerprints[row.materialId])continue;
     if(!event)continue;
     rowEvidence[key]=event;
     const prev=matEvidence[row.materialId];
     if(!prev||Date.parse(event.occurredAt)>Date.parse(prev.occurredAt))matEvidence[row.materialId]=event;
    }
    const ready=input.state==="ready"&&basis.materialIds.every(id=>Boolean(matEvidence[id]));
    const occurredAt=ready?basis.materialIds.map(id=>matEvidence[id]!.occurredAt).reduce((a,b)=>Date.parse(a)>Date.parse(b)?a:b):input.occurredAt;
    const snapshot={...input};delete snapshot.investmentQuantityCorrection;
    body={...snapshot,state:ready?"ready":"partial",occurredAt,quantities,investmentScopeBasis:basis,
      investmentQuantityOccurrences:rowEvidence,investmentMaterialOccurrences:matEvidence};
   }
   await db.query(`INSERT INTO digital_preparation_material_versions(record_id,version,production_order_id,resource_kind,resource_id,kind,
     scope_ref,state,occurred_at,body,actor_id) VALUES($1,$2,$3,'source',$4,$5,'whole',$6,$7,$8,$9)`,
    [recordId,version,s.production_order_id,s.source_id,kind,body.state,body.occurredAt,JSON.stringify(body),actor.actorId]);
   const receipt={recordId,version,state:body.state,occurredAt:body.occurredAt};
   await ledger.appendReceipt(actor.actorId,command,key,hash,receipt);
   return receipt;
  });
 }
}

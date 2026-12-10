import {readC2AccessoryReadiness} from "./c2-native-accessory-readiness.js";
import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {isRootActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {readNativeInstructionReadiness} from "./c2-native-instruction-readiness.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {formalHash} from "./formal-order-time.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

type Actor=TrustedActorContext;
type DB=Pick<PoolClient,"query">;
const version=z.number().int().nonnegative();
const note=z.string().trim().min(1).max(2000);
const reportMime=["application/pdf","image/jpeg","image/png","image/webp"] as const;
const method=z.enum(["专业针织预缩","常规梭织预缩","其它经技术确认"]);
const shrinkage=z.number().min(0).max(100);
export const C2MaterialReportUpload=z.object({materialId:z.uuid(),instructionVersion:version.positive(),
 filename:z.string().trim().min(1).max(255),mimeType:z.enum(reportMime),sizeBytes:z.number().int().positive(),
 sha256:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
export const C2MaterialReportSelection=z.object({materialId:z.uuid(),instructionVersion:version.positive()}).strict();
export const C2MaterialDecision=z.object({materialId:z.uuid(),expectedVersion:version,
 highTemperatureRequired:z.boolean().nullable(),basis:note,instructionVersion:version.positive().optional(),
 supplierEvidenceIds:z.array(z.uuid()).max(30).default([]),warpShrinkPercent:shrinkage.nullable().default(null),
 weftShrinkPercent:shrinkage.nullable().default(null),preshrinkMethod:method.nullable().default(null),
}).strict().refine(input=>new Set(input.supplierEvidenceIds).size===input.supplierEvidenceIds.length,"同份报告不能重复引用");
export const C2StyleLabelEvidence=z.object({lineId:z.uuid(),expectedVersion:version,
 state:z.enum(["ready","partial"]),quantity:z.number().int().positive().max(10_000_000),
 occurredAt:z.iso.datetime({offset:true}),note}).strict();
type Decision={materialId:string;version:number;highTemperatureRequired:boolean|null;basis:string;
 productionOrderId:string|null;instructionVersion:number|null;sourceVersion:number|null;
 supplierEvidenceIds:string[];warpShrinkPercent:string|null;weftShrinkPercent:string|null;preshrinkMethod:z.infer<typeof method>|null};
type MaterialProof={materialId:string;version:number;reports:{attachmentId:string;filename:string}[];
 warpShrinkPercent:string|null;weftShrinkPercent:string|null;preshrinkMethod:string|null;highTemperatureRequired:boolean};
type FabricScope={production_order_id:string;source_id:string;source_round:number;source_version:number};
type Label={labelId:string;version:number;quantity:number;state:string;occurredAt:Date;basisHash:string};
type OrderRow={production_order_id:string;source_id:string;source_round:number;source_version:number;
 creation_event_id:string;design_style_no:string;document:unknown};
const rejected=(message:string):never=>{throw new ApplicationError("PREPARATION_CONFLICT",message,409);};
const forbidden=():never=>{throw new ApplicationError("FORBIDDEN","只能由原本单在岗技术或仓管办理对应产前依据",403);};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","未找到本单现行的原生大货产前依据",404);};
async function currentOrder(db:DB,id:string){
 return (await db.query<OrderRow>(`SELECT o.production_order_id,o.source_id,o.source_round,o.source_version,o.design_style_no,o.creation_event_id,d.document
   FROM digital_production_orders o JOIN digital_development_documents d ON d.source_id=o.source_id AND d.version=o.source_version AND d.status='published'
   JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
     AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101' AND a.revision=1
   WHERE o.production_order_id=$1`,[id])).rows[0]??null;
}
async function originalLines(db:DB,o:OrderRow){
 return (await db.query<{lineId:string;poNumber:string|null;color:string;quantity:number}>(`SELECT line_id AS "lineId",po_number AS "poNumber",color,
    (SELECT coalesce(sum(s.quantity),0)::int FROM digital_production_po_sizes s WHERE s.line_id=p.line_id) AS quantity
    FROM digital_production_po_lines p WHERE production_order_id=$1 ORDER BY position`,[o.production_order_id])).rows;
}
function sourceFabrics(o:OrderRow){
 return DevelopmentDocumentSchema.parse(o.document).materials.filter(r=>r.category!=="辅料"&&r.name.trim());
}
function labelBasis(o:OrderRow,lines:Awaited<ReturnType<typeof originalLines>>){
 return formalHash({style:o.design_style_no,lines:lines.map(l=>[l.lineId,l.color])});
}
async function decisions(db:DB,o:FabricScope){
 return (await db.query<Decision>(`SELECT DISTINCT ON(material_id) material_id AS "materialId",version,
   high_temperature_required AS "highTemperatureRequired",basis,production_order_id AS "productionOrderId",
   instruction_version AS "instructionVersion",source_version AS "sourceVersion",supplier_evidence_ids AS "supplierEvidenceIds",
   warp_shrink_percent AS "warpShrinkPercent",weft_shrink_percent AS "weftShrinkPercent",preshrink_method AS "preshrinkMethod"
   FROM digital_development_technical_material_decisions WHERE source_id=$1 AND round_number=$2 ORDER BY material_id,version DESC`,
   [o.source_id,o.source_round])).rows;
}
async function publishedMaterialInstruction(db:DB,o:FabricScope){
 return (await db.query<{version:number;preshrink:"需要预缩"|"无需预缩"}>(`SELECT v.version,v.document->>'preshrink' AS preshrink
   FROM digital_instruction_documents d JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id
    AND v.version=d.published_version AND v.source_round=$3
   WHERE d.production_order_id=$1 AND d.source_version=$2`,[o.production_order_id,o.source_version,o.source_round])).rows[0]??null;
}
async function materialReportRows(db:DB,o:FabricScope,instructionVersion:number,materialId:string,ids:string[],lock=false){
 if(!ids.length)return [];
 return (await db.query<{attachmentId:string;filename:string;uploader:string;bound:boolean}>(`SELECT a.attachment_id AS "attachmentId",
    a.original_filename AS filename,a.uploaded_by AS uploader,(a.entity_type='digital_development' AND b.source_id=p.source_id) AS bound
   FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
   LEFT JOIN digital_development_attachment_bindings b USING(attachment_id)
   WHERE p.purpose='面料报告' AND p.source_id=$1 AND p.report_order_id=$2 AND p.report_instruction_version=$3
    AND p.report_source_version=$4 AND p.report_source_round=$5 AND p.report_material_id=$6
    AND a.attachment_id=ANY($7::uuid[]) AND a.status='ready' AND a.mime_type=ANY($8::text[])
    AND ((a.entity_type IS NULL AND a.entity_id IS NULL AND b.attachment_id IS NULL)
      OR (a.entity_type='digital_development' AND a.entity_id=p.source_id::text AND b.source_id=p.source_id))
   ${lock?"FOR UPDATE OF a":""}`,[o.source_id,o.production_order_id,instructionVersion,o.source_version,o.source_round,materialId,ids,reportMime])).rows;
}

/** The Release checks for high temperature and preshrink are independent.
 * A provenance-free historical decision can only retain the original no-test,
 * no-preshrink result, never create a new physical clearance. */
export async function readC2MaterialEvidence(db:DB,o:FabricScope,instructionVersion:number,preshrink:boolean){
 const source=await currentOrder(db,o.production_order_id);
 const refs:MaterialProof[]=[];
 if(!source||source.source_id!==o.source_id||source.source_version!==o.source_version||source.source_round!==o.source_round)
  return {reason:"当前物料技术依据尚未形成",refs};
 const rows=await decisions(db,o);
 const knit=preshrink&&(await db.query("SELECT document->>'fabricType' AS kind FROM digital_budget_documents WHERE production_order_id=$1",[o.production_order_id])).rows[0]?.kind==="针织";
 for(const material of sourceFabrics(source)){
  const d=rows.find(r=>r.materialId===material.materialId);
  if(!d||d.highTemperatureRequired===null)return {reason:`${material.name}：高温测试适用判断尚未由技术确认`,refs};
  const exact=d.productionOrderId===o.production_order_id&&d.instructionVersion===instructionVersion&&d.sourceVersion===o.source_version;
  if(!exact&&(preshrink||d.highTemperatureRequired||d.instructionVersion!==null))
   return {reason:`${material.name}：当前制单版尚无本物料有效技术依据，旧版本不能代用`,refs};
  let reports:MaterialProof["reports"]=[];
  if(preshrink||d.highTemperatureRequired){
   if(d.warpShrinkPercent===null||d.weftShrinkPercent===null||!d.supplierEvidenceIds.length)
    return {reason:`${material.name}：${d.highTemperatureRequired?"需要高温测试，请":"请"}技术确认经纬缩率及有效原报告`,refs};
   const matched=await materialReportRows(db,o,instructionVersion,material.materialId,d.supplierEvidenceIds);
   if(matched.length!==d.supplierEvidenceIds.length||matched.some(x=>!x.bound))
    return {reason:`${material.name}：当前原报告已失效，不采纳旧版或其他用途附件`,refs};
   reports=d.supplierEvidenceIds.map(id=>matched.find(x=>x.attachmentId===id)!).map(({attachmentId,filename})=>({attachmentId,filename}));
  }
  if(preshrink&&(!d.preshrinkMethod||knit&&d.preshrinkMethod!=="专业针织预缩"))
   return {reason:`${material.name}：${knit?"针织须专业预缩，不以普通混洗代替":"预缩方法尚未由技术确认"}`,refs};
  refs.push({materialId:material.materialId,version:d.version,reports,warpShrinkPercent:d.warpShrinkPercent,
   weftShrinkPercent:d.weftShrinkPercent,preshrinkMethod:d.preshrinkMethod,highTemperatureRequired:d.highTemperatureRequired});
 }
 return {reason:null,refs};
}
async function labels(db:DB,o:OrderRow){
 return (await db.query<Label&{lineId:string}>(`SELECT DISTINCT ON(line_id) line_id AS "lineId",label_id AS "labelId",version,quantity,
  state,occurred_at AS "occurredAt",basis_hash AS "basisHash" FROM digital_bulk_cutting_label_readiness
  WHERE production_order_id=$1 ORDER BY line_id,version DESC`,[o.production_order_id])).rows;
}
export class C2NativeCuttingReadiness{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async scope(db:PoolClient,actor:Actor,o:OrderRow,lock=false){
  const roles=actor.actorRoles;
  const root=isRootActor(actor)&&(await db.query("SELECT access_is_root_actor($1) AS allowed",[actor.actorId])).rows[0]?.allowed===true;
  const paper=(await db.query<{task_id:string}>(`SELECT a.task_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
    WHERE a.source_id=$1 AND (a.assignee_id=$2 OR $4::boolean) AND a.task_kind='development_pattern' AND t.route_version=$3
    AND t.state IN ('ready','completed') ORDER BY t.occurrence DESC LIMIT 1`,[o.source_id,actor.actorId,o.source_round,root])).rows[0];
  const canDecide=root||Boolean(paper)&&roles.includes("pattern_room_worker")&&await firstDevelopmentActiveRole(db,actor.actorId,"pattern_room_worker",lock);
  const assigned=(await db.query("SELECT warehouse_worker_id FROM digital_preparation_responsibilities WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1",[o.production_order_id])).rows[0]?.warehouse_worker_id===actor.actorId;
  const role=roles.includes("warehouse_supervisor")?"warehouse_supervisor":roles.includes("warehouse_receiver")?"warehouse_receiver":null;
  const canRecordLabels=root||Boolean(assigned&&role&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock));
  if(!canDecide&&!canRecordLabels)return forbidden();
  return {canDecide,canRecordLabels,paperTaskId:paper?.task_id??null};
 }
 private async tx<T>(write:boolean,id:string,actor:Actor,apply:(db:PoolClient,o:OrderRow,rights:Awaited<ReturnType<C2NativeCuttingReadiness["scope"]>>,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const o=await currentOrder(db,id)??missing();
   const value=await apply(db,o,await this.scope(db,actor,o,write),ledger);
   await db.query("COMMIT");return value;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 private async view(db:DB,o:OrderRow,rights:Awaited<ReturnType<C2NativeCuttingReadiness["scope"]>>){
  const materialDecisions=rights.canDecide?await decisions(db,o):[], labelRecords=rights.canRecordLabels?await labels(db,o):[];
  const instruction=rights.canDecide?await publishedMaterialInstruction(db,o):null;
  const materials=[];
  if(instruction)for(const m of sourceFabrics(o)){
   const head=materialDecisions.find(d=>d.materialId===m.materialId);
   const relevant=head?.instructionVersion===instruction.version&&head.sourceVersion===o.source_version?head:null;
   const saved=relevant&&await materialReportRows(db,o,instruction.version,m.materialId,relevant.supplierEvidenceIds);
   materials.push({id:m.materialId,name:m.name,latestVersion:head?.version??0,decision:relevant,
    files:saved?saved.filter(file=>file.bound).map(({attachmentId,filename})=>({attachmentId,filename})):[]});
  }
  return {orderId:o.production_order_id,canDecide:rights.canDecide,canRecordLabels:rights.canRecordLabels,
   instructionVersion:instruction?.version??null,sourceRound:o.source_round,sourceVersion:o.source_version,materials,
   lines:rights.canRecordLabels?(await originalLines(db,o)).map(l=>({...l,label:labelRecords.find(r=>r.lineId===l.lineId)??null})):[]};
 }
 read(actor:Actor,id:string){return this.tx(false,id,actor,(db,o,rights)=>this.view(db,o,rights));}
 private async command<T>(actor:Actor,id:string,action:string,key:string,input:unknown,
   apply:(db:PoolClient,o:OrderRow,rights:Awaited<ReturnType<C2NativeCuttingReadiness["scope"]>>)=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少操作标识",400);
  return this.tx(true,id,actor,async(db,o,rights,ledger)=>{
   if(action==="material-decision"?!rights.canDecide:!rights.canRecordLabels)forbidden();
   const command=`c2-cutting-readiness:${id}:${action}`,hash=formalHash(input);
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){if(prior.payload_hash!==hash)rejected("同一操作标识不能用于其他内容");return prior.response as T;}
   const result=await apply(db,o,rights);
   await ledger.appendReceipt(actor.actorId,command,key,hash,result);
   return result;
  });
 }
 material(actor:Actor,id:string,input:z.infer<typeof C2MaterialDecision>,key:string){
  return this.command(actor,id,"material-decision",key,input,async(db,o,rights)=>{
   const old=(await decisions(db,o)).find(x=>x.materialId===input.materialId);
   const instruction=await publishedMaterialInstruction(db,o);
   if(!instruction||input.instructionVersion!==undefined&&input.instructionVersion!==instruction.version||
     input.instructionVersion===undefined&&(instruction.preshrink==="需要预缩"||input.supplierEvidenceIds.length)||
     !sourceFabrics(o).some(m=>m.materialId===input.materialId)||(old?.version??0)!==input.expectedVersion)
    return rejected("原物料或制单／技术版已变化，请从本单核对");
   const files=await materialReportRows(db,o,instruction.version,input.materialId,input.supplierEvidenceIds,true);
   if(files.length!==input.supplierEvidenceIds.length||files.some(f=>!f.bound&&f.uploader!==actor.actorId))
    return rejected("仅能使用本制单版、本物料的已就绪原报告，款图和旧轮不能代用");
   for(const file of files.filter(f=>!f.bound)){
    await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",
     [file.attachmentId,o.source_id]);
    await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",
     [file.attachmentId,o.source_id,actor.actorId]);
   }
   await db.query(`INSERT INTO digital_development_technical_material_decisions(source_id,round_number,material_id,version,
    high_temperature_required,basis,supplier_evidence_ids,warp_shrink_percent,weft_shrink_percent,created_by,
    production_order_id,instruction_version,source_version,preshrink_method)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,[o.source_id,o.source_round,input.materialId,input.expectedVersion+1,
     input.highTemperatureRequired,input.basis,input.supplierEvidenceIds,input.warpShrinkPercent,input.weftShrinkPercent,actor.actorId,
     id,instruction.version,o.source_version,input.preshrinkMethod]);
   return this.view(db,o,rights);
  });
 }
 reportUploadScope(actor:Actor,id:string,input:z.infer<typeof C2MaterialReportSelection>){
  const authorize=async(db:PoolClient,attachmentId?:string)=>{
   const o=await currentOrder(db,id)??missing(),rights=await this.scope(db,actor,o);
   const instruction=await publishedMaterialInstruction(db,o);
   if(!rights.canDecide||!rights.paperTaskId)forbidden();
   if(instruction?.version!==input.instructionVersion||!sourceFabrics(o).some(m=>m.materialId===input.materialId))
    rejected("报告必须对应当前制单版的原物料");
   if(attachmentId&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
      WHERE p.attachment_id=$1 AND p.purpose='面料报告' AND p.source_id=$2 AND p.report_order_id=$3
       AND p.report_instruction_version=$4 AND p.report_source_version=$5 AND p.report_source_round=$6
       AND p.report_material_id=$7 AND p.task_id=$8 AND a.uploaded_by=$9`,[attachmentId,o.source_id,id,
       input.instructionVersion,o.source_version,o.source_round,input.materialId,rights.paperTaskId,actor.actorId])).rowCount)
    forbidden();
   return {o,paperTaskId:rights.paperTaskId};
  };
  return {kind:"material-report" as const,authorize:async(db:PoolClient,attachmentId?:string)=>{await authorize(db,attachmentId);},
   record:async(db:PoolClient,attachmentId:string)=>{
    const {o,paperTaskId}=await authorize(db);
    await db.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose,report_order_id,
     report_instruction_version,report_source_version,report_source_round,report_material_id) VALUES($1,$2,$3,'面料报告',$4,$5,$6,$7,$8)`,
     [attachmentId,o.source_id,paperTaskId,id,input.instructionVersion,o.source_version,o.source_round,input.materialId]);
   }};
 }
 canReadReport(actor:Actor,id:string,attachmentId:string){
  return this.tx(false,id,actor,async(db,o)=>{
   const instruction=await publishedMaterialInstruction(db,o);
   if(!instruction)return false;
   for(const d of await decisions(db,o)){
    if(d.productionOrderId===id&&d.instructionVersion===instruction.version&&d.sourceVersion===o.source_version&&
     d.supplierEvidenceIds.includes(attachmentId)&&
     (await materialReportRows(db,o,instruction.version,d.materialId,[attachmentId])).some(f=>f.bound))return true;
   }
   return false;
  });
 }
 label(actor:Actor,id:string,input:z.infer<typeof C2StyleLabelEvidence>,key:string){
  return this.command(actor,id,"style-label",key,input,async(db,o,rights)=>{
   const lines=await originalLines(db,o),old=(await labels(db,o)).find(l=>l.lineId===input.lineId);
   if(!lines.some(l=>l.lineId===input.lineId)||(old?.version??0)!==input.expectedVersion)rejected("请选择本单当前款色，已保存依据须按原版本续办");
   if(Date.parse(input.occurredAt)>this.now().getTime())rejected("款号唛应登记实际核对时间，不能在未来");
   await db.query(`INSERT INTO digital_bulk_cutting_label_readiness(label_id,version,production_order_id,line_id,basis_hash,
    quantity,state,occurred_at,note,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[
    old?.labelId??randomUUID(),input.expectedVersion+1,id,input.lineId,labelBasis(o,lines),input.quantity,input.state,input.occurredAt,input.note,actor.actorId]);
   return this.view(db,o,rights);
  });
 }
}

/** Release's actual-cut prerequisites, only for the already supported,
 * adopted in-house preparation. Never derives clearances from
 * paper/marker, warehouse receipts, or a sibling PO's labels. */
export async function currentC2CuttingEvidence(db:DB,scope:{productionOrderId:string;lineId:string;instructionVersion:number;sourceRound:number},requested?:number){
 const o=await currentOrder(db,scope.productionOrderId);
 if(!o||o.source_round!==scope.sourceRound)return {reason:"当前制单轮次及已采用资料依据已变化",basis:null};
 const adopted=(await db.query<{revision:string;preshrink:string}>(`SELECT b.technical_revision AS revision,
   v.document->>'preshrink' AS preshrink FROM digital_instruction_preparation_bases b
   JOIN digital_instruction_versions v ON v.production_order_id=b.production_order_id AND v.version=b.instruction_version
   WHERE b.production_order_id=$1 AND b.instruction_version=$2`,[o.production_order_id,scope.instructionVersion])).rows[0];
 const r=await readNativeInstructionReadiness(db,o);
 if(!adopted||!r.publicationBasis||r.finalReasons.length||r.technicalRevision!==adopted.revision)
  return {reason:r.finalReasons[0]??"当前制单所用技术依据已变化，请按原流程核对",basis:null};
 const accessories=await readC2AccessoryReadiness(db,o.production_order_id,scope.instructionVersion);
 if(!accessories?.ready)return {reason:"本制单辅料尚未有原仓管有效备齐记录",basis:null};
 const required=adopted.preshrink==="需要预缩";
 const technical=await readC2MaterialEvidence(db,o,scope.instructionVersion,required);
 if(technical.reason)return {reason:technical.reason,basis:null};
 if(required){
  const physical=(await db.query<{payload:{basisRevision?:string}}>(`SELECT f.payload FROM digital_bulk_preparation_facts f
    JOIN digital_bulk_preparations p USING(preparation_id)
    WHERE p.production_order_id=$1 AND p.instruction_version=$2 AND p.source_round=$3 AND f.kind='预缩完成'`,
    [o.production_order_id,scope.instructionVersion,o.source_round])).rows[0];
  if(physical?.payload.basisRevision!==preshrinkBasisRevision(o,scope.instructionVersion,r.publicationBasis.fabric,technical.refs))
   return {reason:"当前验布批次及技术依据未与原预缩实绩对应，请按原流程核对",basis:null};
 }
 const lines=await originalLines(db,o),labelRecords=await labels(db,o);
 const line=lines.find(l=>l.lineId===scope.lineId);
 if(!line)return {reason:"开裁款色关联不完整，请从原裁床单核对",basis:null};
 const label=labelRecords.find(l=>l.lineId===line.lineId);
 // Opening a form needs eligible physical labels for this PO. Only a save has
 // an actual cut quantity; an order total is not a physical cut quantity.
 if(!label||label.state!=="ready"||label.basisHash!==labelBasis(o,lines)||(requested!==undefined&&label.quantity<requested))
  return {reason:"本次开裁款色的款号唛实物尚未有效备齐，请指定仓管核实物料",basis:null};
 return {reason:null,basis:{sourceId:o.source_id,sourceVersion:o.source_version,technicalRevision:adopted.revision,
  fabricReportId:r.publicationBasis.fabric.reportId,fabricReportVersion:r.publicationBasis.fabric.reportVersion,
  ...(accessories.materials.length&&accessories.record?{accessories:{recordId:accessories.record.recordId,version:accessories.record.version}}:{}),
  materialDecisions:technical.refs.map(({materialId,version})=>({materialId,version})),styleLabel:{labelId:label.labelId,version:label.version}}};
}

export function preshrinkBasisRevision(o:FabricScope,instructionVersion:number,fabric:unknown,refs:readonly MaterialProof[]){
 return formalHash([o.production_order_id,o.source_round,o.source_version,instructionVersion,fabric,refs.map(r=>[r.materialId,r.version,r.reports.map(f=>f.attachmentId)])]);
}

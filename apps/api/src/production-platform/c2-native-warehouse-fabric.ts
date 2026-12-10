import {hasC2AccessorySupplement} from "./c2-native-accessory-readiness.js";
import {activeC2WarehouseRole,readC2WarehouseCutting} from "./c2-warehouse-cutting-read.js";
import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {isRootActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {canManageFirstDevelopment,firstDevelopmentActiveRole} from "./first-development-settings.js";
import {formalHash} from "./formal-order-time.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const note=z.string().trim().min(1).max(1000);
const version=z.number().int().nonnegative();
const reference=z.object({recordId:z.uuid(),version:version.positive()}).strict();
const scope=z.object({materialId:z.uuid(),lineId:z.uuid().nullable(),unit:z.string().trim().min(1).max(20)}).strict();
const time=z.iso.datetime({offset:true});
const fingerprint=z.string().regex(/^[a-f0-9]{64}$/);
const amount=z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/).refine(v=>Number(v)>0&&Number(v)<=10000000);
export const C2WarehouseAssignment=z.object({expectedVersion:version,warehouseWorkerId:z.uuid().nullable(),reason:note}).strict();
export const C2FabricReceipt=scope.extend({kind:z.literal("fabric_receipt"),scopeRef:z.literal("whole"),supplierId:z.uuid().nullable(),
 investment:reference,materialFingerprint:fingerprint,expectedReceiptVersion:version,
 quantity:amount,occurredAt:time,note}).strict();
const batchRef=z.object({materialId:z.uuid(),lineId:z.uuid().nullable(),receipt:reference}).strict();
export const C2FabricReport=z.object({expectedReportId:z.uuid().nullable(),expectedWarehouseBasisRevision:fingerprint,
 receiptBatches:z.array(batchRef).min(1).max(100),inspectedAt:time,result:z.enum(["合格","不合格"]),note}).strict();
type Actor=TrustedActorContext;
type PurchaseRow=z.infer<typeof scope>&{name:string;quantity:number};
type FabricOrder={production_order_id:string;source_id:string;source_version:number};
type Order=FabricOrder&{design_style_no:string};
type Batch={recordId:string;version:number;quantity:string;occurredAt:string;actorId:string};
type Investment={record_id:string;version:number;body:{quantities:PurchaseRow[];investmentScopeBasis:{
 handoverRecordId:string;handoverVersion:number;sourceDocumentVersion:number;materialFingerprints:Record<string,string>};
 investmentQuantityOccurrences:Record<string,{fingerprint:string;occurredAt:string}>}};
type Handover={record_id:string;version:number;body:{handoverMaterials:{materialId:string;category:string;name:string;quantityUnit:string;supplier:string;garmentColor?:string;supplierId?:string}[]}};
const forbidden=():never=>{throw new ApplicationError("FORBIDDEN","仅本单在职已分派的仓管可办原收布及验布",403);};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","未找到本单原产前准备范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("WAREHOUSE_FABRIC_CONFLICT",message,409);};
const scopeKey=(v:Pick<PurchaseRow,"materialId"|"lineId">)=>JSON.stringify([v.materialId,v.lineId]);
const receiptKey=(v:z.infer<typeof batchRef>)=>JSON.stringify([scopeKey(v),v.receipt.recordId,v.receipt.version]);
// Units and scale are validated on the existing receipt command. This is
// Release's 90% start-inspection predicate, not a replacement quality decision.
const scaled=(value:string|number)=>{
 const [int="0",dec=""]=String(value).split(".");
 return BigInt(int)*1000000n+BigInt(dec.padEnd(6,"0")||"0");
};
const exactSum=(batches:Batch[])=>batches.reduce((a,b)=>a+scaled(b.quantity),0n);
const sum=(batches:Batch[])=>Number(exactSum(batches))/1e6;
const reachedInspection=(scope:{quantity:number;batches:Batch[]},asOf:number)=>
 10n*exactSum(scope.batches.filter(b=>Date.parse(b.occurredAt)<=asOf))>=9n*scaled(scope.quantity);

export class C2NativeWarehouseFabric {
 constructor(private readonly pool:Pool,private readonly now=()=>new Date(),
   private readonly syncPreshrink?:(db:PoolClient,orderId:string)=>Promise<void>){}
 private async transaction<T>(write:boolean,run:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(), ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const result=await run(db,ledger);await db.query("COMMIT");return result;
  }catch(err){await db.query("ROLLBACK");throw err;}finally{db.release();}
 }
 private async order(db:PoolClient,id:string){
  return (await db.query<Order>(`SELECT o.production_order_id,o.source_id,o.design_style_no,o.source_version
   FROM digital_production_orders o JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
    AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101' AND a.revision=1
   JOIN digital_development_documents d ON d.source_id=o.source_id AND d.version=o.source_version AND d.status='published'
   WHERE o.production_order_id=$1`,[id])).rows[0]??missing();
 }
 private async responsible(db:PoolClient,id:string){
  return (await db.query<{version:number;warehouseWorkerId:string|null}>(`SELECT version,warehouse_worker_id AS "warehouseWorkerId"
   FROM digital_preparation_responsibilities WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1`,[id])).rows[0]
    ??{version:0,warehouseWorkerId:null};
 }
 private async access(db:PoolClient,actor:Actor,id:string,lock=false){
  const order=await this.order(db,id),responsibility=await this.responsible(db,id);
  const canAssign=await canManageFirstDevelopment(db,actor,lock);
  const canRecord=canAssign&&isRootActor(actor)||responsibility.warehouseWorkerId===actor.actorId&&await activeC2WarehouseRole(db,actor,lock);
  if(!canAssign&&!canRecord)forbidden();
  return {order,responsibility,canAssign,canRecord};
 }
 private static async scopes(db:Pick<PoolClient,"query">,order:FabricOrder){
  const id=order.production_order_id;
  const records=(await db.query<Investment|Handover>(`SELECT DISTINCT ON(kind) record_id,version,body,kind
   FROM digital_preparation_material_versions WHERE production_order_id=$1 AND resource_id=$2
   ORDER BY kind,version DESC`,[id,order.source_id])).rows as Array<(Investment|Handover)&{kind:string}>;
  const investment=records.find(x=>x.kind==="material_investment") as Investment|undefined;
  const handover=records.find(x=>x.kind==="design_handover") as Handover|undefined;
  const basis=investment?.body.investmentScopeBasis;
  if(!investment||!handover||!basis||basis.sourceDocumentVersion!==order.source_version||
   basis.handoverRecordId!==handover.record_id||basis.handoverVersion!==handover.version)return {scopes:[],completeScope:false};
  const rows=investment.body.quantities.flatMap(row=>{
   const material=handover.body.handoverMaterials.find(m=>m.materialId===row.materialId);
   const proof=investment.body.investmentQuantityOccurrences[JSON.stringify([row.materialId,row.lineId,row.unit,null])];
   if(!material||material.category==="辅料"||material.name!==row.name||material.quantityUnit!==row.unit||
    !proof||proof.fingerprint!==basis.materialFingerprints[row.materialId])return [];
   return [{...row,supplier:material.supplier,supplierId:material.supplierId??null,investedAt:proof.occurredAt,
    investment:{recordId:investment.record_id,version:investment.version},
    materialFingerprint:formalHash([order.source_id,order.source_version,investment.record_id,row,material.supplierId??null,proof])}];
  });
  const receipts=(await db.query<Batch&{materialId:string;lineId:string|null;fingerprint:string}>(`SELECT
   receipt_id AS "recordId",version,quantity::text,occurred_at AS "occurredAt",actor_id AS "actorId",
   material_id AS "materialId",line_id AS "lineId",scope_fingerprint AS fingerprint FROM digital_warehouse_fabric_receipts
   WHERE production_order_id=$1 AND investment_id=$2 ORDER BY version`,[id,investment.record_id])).rows;
  const scopes=rows.map(item=>{
   const batches=receipts.filter(r=>r.materialId===item.materialId&&r.lineId===item.lineId&&r.fingerprint===item.materialFingerprint)
    .map(({recordId,version,quantity,occurredAt,actorId})=>({recordId,version,quantity,occurredAt,actorId}));
   return {...item,batches,received:sum(batches),version:batches.at(-1)?.version??0};
  });
  const required=handover.body.handoverMaterials.filter(m=>m.category!=="辅料");
  const lines=(await db.query<{lineId:string;color:string}>(`SELECT line_id AS "lineId",color
    FROM digital_production_po_lines WHERE production_order_id=$1`,[id])).rows;
  const completeScope=required.length>0&&required.every(m=>{
   const rows=scopes.filter(s=>s.materialId===m.materialId),seen=new Set(rows.map(s=>s.lineId));
   const applicable=lines.filter(p=>!m.garmentColor||p.color===m.garmentColor);
   return rows.length===seen.size&&(seen.has(null)?seen.size===1:applicable.length>0&&
    seen.size===applicable.length&&applicable.every(p=>seen.has(p.lineId)));
  });
  return {scopes,completeScope};
 }
 private static basisRevision(scopes:Awaited<ReturnType<typeof C2NativeWarehouseFabric.scopes>>["scopes"]){
  return formalHash(scopes.map(s=>[s.materialFingerprint,s.batches.map(b=>[b.recordId,b.version])]));
 }
 private static async latestReport(db:Pick<PoolClient,"query">,id:string){
  return (await db.query<{reportId:string;version:number;basisRevision:string;receiptBatches:z.infer<typeof batchRef>[];
   inspectedAt:string;result:string;note:string;actorId:string}>(`SELECT report_id AS "reportId",version,basis_revision AS "basisRevision",
   receipt_batches AS "receiptBatches",inspected_at AS "inspectedAt",result,note,actor_id AS "actorId"
   FROM digital_bulk_fabric_reports WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1`,[id])).rows[0]??null;
 }
 /** Only read the accepted current procurement fact at the publication boundary.
  * Release requires shared procurement or every applicable PO, not that
  * any one row exists. Do not change who can receive/inspect or write a report. */
 static async instructionBasis(db:Pick<PoolClient,"query">,order:FabricOrder){
  const {scopes,completeScope}=await C2NativeWarehouseFabric.scopes(db,order);
  const report=await C2NativeWarehouseFabric.latestReport(db,order.production_order_id);
  const revision=C2NativeWarehouseFabric.basisRevision(scopes);
  const batchRefs=scopes.flatMap(s=>s.batches.filter(b=>!report||Date.parse(b.occurredAt)<=Date.parse(report.inspectedAt))
    .map(b=>({materialId:s.materialId,lineId:s.lineId,receipt:{recordId:b.recordId,version:b.version}})));
  const purchaseScopes=scopes.map(s=>({materialId:s.materialId,lineId:s.lineId,name:s.name,unit:s.unit,ordered:s.quantity,received:s.received,investment:s.investment,batches:s.batches.map(({recordId,version,quantity})=>({recordId,version,quantity}))}));
  const observed={revision,purchaseScopes,report:report?{id:report.reportId,version:report.version,result:report.result}:null};
  if(!report)return {...observed, usable:null,reason:"本单尚无当前实际收布的验布报告"};
  if(new Set(report.receiptBatches.map(receiptKey)).size!==report.receiptBatches.length||
     report.receiptBatches.some(r=>!batchRefs.some(b=>receiptKey(r)===receiptKey(b)))||
     scopes.some(s=>!report.receiptBatches.some(r=>scopeKey(r)===scopeKey(s))))
   return {...observed,usable:null,reason:"验布报告所用实际收布批次已过时，请从原产前准备核对"};
  if(report.result!=="合格")return {...observed,usable:null,reason:"主料验布未合格，尚无有效放行依据"};
  if(!completeScope||scopes.some(s=>!reachedInspection(s,Date.parse(report.inspectedAt))))
    return {...observed,usable:null,reason:"同一原采购范围的实收或验布依据未齐"};
  return {...observed,usable:{reportId:report.reportId,reportVersion:report.version,basisRevision:report.basisRevision,receiptBatches:report.receiptBatches,
   inspectedAt:report.inspectedAt},reason:null};
 }
 private async view(db:PoolClient,access:Awaited<ReturnType<C2NativeWarehouseFabric["access"]>>){
  const {order,responsibility,canAssign,canRecord}=access, id=order.production_order_id;
  const {scopes,completeScope}=await C2NativeWarehouseFabric.scopes(db,order);
  const lines=(await db.query<{lineId:string;poNumber:string|null;color:string}>(`SELECT line_id AS "lineId",po_number AS "poNumber",color
   FROM digital_production_po_lines WHERE production_order_id=$1 ORDER BY position`,[id])).rows;
  const report=await C2NativeWarehouseFabric.latestReport(db,id);
  const workers=canAssign?(await db.query<{id:string;name:string}>(`SELECT DISTINCT u.id,u.display_name AS name
   FROM app_users u JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL AND a.role_code IN ('warehouse_receiver','warehouse_supervisor')
   JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
   JOIN identity_mappings m ON m.user_id=u.id AND m.active AND m.employed WHERE u.enabled
   AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false) ORDER BY name,u.id`)).rows:[];
  const basisRevision=C2NativeWarehouseFabric.basisRevision(scopes);
  const inspectionEligible=completeScope&&scopes.every(s=>reachedInspection(s,this.now().getTime()));
  return {orderId:id,style:order.design_style_no,responsibility,scopes,lines,report,workers,basisRevision,completeScope,inspectionEligible,canAssign,canRecord};
 }
 async list(actor:Actor,withAccessories=false){
  return this.transaction(false,async db=>{
   if(!await activeC2WarehouseRole(db,actor))forbidden();
   const orders=(await db.query<{id:string;style:string}>(`SELECT o.production_order_id AS id,o.design_style_no AS style
    FROM digital_production_orders o JOIN LATERAL (SELECT warehouse_worker_id FROM digital_preparation_responsibilities r
    WHERE r.production_order_id=o.production_order_id ORDER BY version DESC LIMIT 1) r ON r.warehouse_worker_id=$1
    ORDER BY o.created_at DESC,o.production_order_id`,[actor.actorId])).rows;
   const items=[];
   for(const entry of orders){const order=await this.order(db,entry.id),{scopes}=await C2NativeWarehouseFabric.scopes(db,order);
    if(scopes.length)items.push({orderId:entry.id,style:entry.style,open:scopes.some(s=>s.received<s.quantity),
     ...(withAccessories&&await hasC2AccessorySupplement(db,entry.id)?{pendingAccessory:true}:{})});}
   return {items};
  });
 }
 read(actor:Actor,id:string,withCuttingReadback=false,withAccessories=false){
  return this.transaction(false,async db=>{
   const base=await this.view(db,await this.access(db,actor,id));
   const canReadAccessories=withAccessories&&base.canRecord&&Boolean((await db.query(`SELECT 1 FROM digital_instruction_documents d
      JOIN digital_production_orders o USING(production_order_id) JOIN digital_instruction_preparation_bases b
      ON b.production_order_id=d.production_order_id AND b.instruction_version=d.published_version
      WHERE d.production_order_id=$1 AND d.source_version=o.source_version AND d.source_round=o.source_round`,[id])).rowCount);
   const candidate={...base,...(canReadAccessories?{nativeAccessories:true}:{})};
   const view=withCuttingReadback&&base.canRecord&&base.responsibility.warehouseWorkerId===actor.actorId
    ?{...candidate,cuttingReadback:await readC2WarehouseCutting(db,id)}:candidate;
   return view;
  });
 }
 private command<T>(actor:Actor,id:string,action:string,key:string,input:unknown,handle:(db:PoolClient,a:Awaited<ReturnType<C2NativeWarehouseFabric["access"]>>)=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  return this.transaction(true,async(db,ledger)=>{
   const access=await this.access(db,actor,id,true);
   if(action==="assign"?!access.canAssign:!access.canRecord)forbidden();
   const command=`native-warehouse-fabric:${id}:${action}`,hash=formalHash(input);
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){if(prior.payload_hash!==hash)conflict("同一操作标识不能重复用于不同内容");return prior.response;}
   const receipt=await handle(db,access);
   await this.syncPreshrink?.(db,id);
   await ledger.appendReceipt(actor.actorId,command,key,hash,receipt);
   return receipt;
  });
 }
 assign(actor:Actor,id:string,input:z.infer<typeof C2WarehouseAssignment>,key:string){
  return this.command(actor,id,"assign",key,input,async(db,a)=>{
   if(a.responsibility.version!==input.expectedVersion)conflict("人员安排已变化，请刷新");
   if(input.warehouseWorkerId&&!await firstDevelopmentActiveRole(db,input.warehouseWorkerId,"warehouse_receiver",true)&&
    !await firstDevelopmentActiveRole(db,input.warehouseWorkerId,"warehouse_supervisor",true))
    conflict("请选择在职有效仓管");
   const version=input.expectedVersion+1;
   await db.query(`INSERT INTO digital_preparation_responsibilities(production_order_id,version,warehouse_worker_id,reason,actor_id)
    VALUES($1,$2,$3,$4,$5)`,[id,version,input.warehouseWorkerId,input.reason,actor.actorId]);
   return {version,warehouseWorkerId:input.warehouseWorkerId};
  });
 }
 receive(actor:Actor,id:string,input:z.infer<typeof C2FabricReceipt>,key:string){
  return this.command(actor,id,"receive",key,input,async(db,a)=>{
   const {scopes}=await C2NativeWarehouseFabric.scopes(db,a.order);
   const purchase=scopes.find(s=>scopeKey(s)===scopeKey(input)&&s.unit===input.unit&&s.supplierId===input.supplierId&&s.materialFingerprint===input.materialFingerprint&&
    s.investment.recordId===input.investment.recordId&&s.investment.version===input.investment.version)??conflict("不是本单原物料、采购范围或有效投料版本");
   if(input.expectedReceiptVersion!==purchase.version)conflict("原收布批次已更新，请刷新");
   const actual=Date.parse(input.occurredAt);
   if(actual<Date.parse(purchase.investedAt)||actual>this.now().getTime())conflict("实收时间不能早于原投料或在未来");
   const recordId=randomUUID(), version=purchase.version+1;
   await db.query(`INSERT INTO digital_warehouse_fabric_receipts(receipt_id,production_order_id,investment_id,investment_version,
    material_id,line_id,scope_fingerprint,version,quantity,unit,occurred_at,note,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [recordId,id,input.investment.recordId,input.investment.version,input.materialId,input.lineId,input.materialFingerprint,
     version,input.quantity,input.unit,input.occurredAt,input.note,actor.actorId]);
   return {recordId,version};
  });
 }
 inspect(actor:Actor,id:string,input:z.infer<typeof C2FabricReport>,key:string){
  return this.command(actor,id,"inspect",key,input,async(db,a)=>{
   const view=await this.view(db,a);
   if(view.basisRevision!==input.expectedWarehouseBasisRevision||(view.report?.reportId??null)!==input.expectedReportId)conflict("实际收布或验布报告已更新，请刷新");
   const inspectedAt=Date.parse(input.inspectedAt);
   if(inspectedAt>this.now().getTime())conflict("验布完成时间不能在未来");
   const batches=view.scopes.flatMap(s=>s.batches.filter(b=>Date.parse(b.occurredAt)<=inspectedAt)
     .map(b=>({materialId:s.materialId,lineId:s.lineId,receipt:{recordId:b.recordId,version:b.version}})));
   if(!view.completeScope||view.scopes.some(s=>!reachedInspection(s,inspectedAt)))
    conflict("本范围实际实收未达到采购应收90%，不能登记本次验布");
   const actual=new Set(input.receiptBatches.map(receiptKey));
   if(actual.size!==input.receiptBatches.length||input.receiptBatches.some(b=>!batches.some(v=>receiptKey(v)===receiptKey(b)))||
    view.scopes.some(s=>!input.receiptBatches.some(r=>scopeKey(r)===scopeKey(s))))
    conflict("验布须对应本单原采购范围已到的实际收布批次");
   const reportId=randomUUID(),version=(view.report?.version??0)+1;
   await db.query(`INSERT INTO digital_bulk_fabric_reports(report_id,production_order_id,version,basis_revision,receipt_batches,inspected_at,result,note,actor_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[reportId,id,version,view.basisRevision,JSON.stringify(input.receiptBatches),input.inspectedAt,input.result,input.note,actor.actorId]);
   return {reportId,version};
  });
 }
}

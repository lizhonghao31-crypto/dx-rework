import {currentPreparationMaterial} from './preparation-material-repository.js';
import type {PoolClient} from 'pg';
import {BulkFabricBatchRefSchema,type FabricMaterialReport,type BulkPreparationSheet,type BulkMaterialsDispatch} from '@dx-rework/contracts/bulk-preparation';
import {businessNow} from '../acceptance-clock/business-time.js';
import {receiptId,readWarehouseFabricInspection,warehouseFabricReportLots} from './warehouse-fabric-report-lots.js';
// Prior reports stored the whole order's first receipt directly in arrivedAt.
export function fabricOrderArrival(report:{orderFirstReceiptAt?:string|null;arrivedAt:string|null}){
 return report.orderFirstReceiptAt??report.arrivedAt;
}
export async function bulkFabricFacts(db:Pick<PoolClient,'query'>,orderId:string,includeArrivalScopes=false,includeShrink=false){
 const reports=(await db.query(`SELECT event_id,payload,occurred_at,actor_id,recorded_at,time_quality FROM digital_production_task_events
   WHERE resource_kind='order' AND resource_id=$1 AND event_kind='bulk_fabric_report'
   ORDER BY recorded_at DESC,event_id DESC`,[orderId])).rows;
 const report=reports[0];
 const prepared=Boolean((await db.query("SELECT to_regclass('digital_preparation_material_versions') AS relation")).rows[0]?.relation);
 const now=businessNow().toISOString();
 const inspection=prepared?await readWarehouseFabricInspection(db,orderId,now,now):null;
 const inspectionBasis:{warehouseInspection?:NonNullable<NonNullable<BulkPreparationSheet['fabric']>['warehouseInspection']>;
  arrivalScopes?:Record<string,string[]>}=inspection?{warehouseInspection:inspection.evidence,
  ...(includeArrivalScopes?{arrivalScopes:inspection.applicableLines}:{})}:{};
 if(!report)return {report:null,decision:null,usable:false,usableAt:null as string|null,usableQuality:"缺失",...inspectionBasis};
 const decisions=(await db.query(`SELECT DISTINCT ON (payload->>'reportId') event_id,payload,occurred_at,actor_id,time_quality FROM digital_production_task_events
   WHERE resource_kind='order' AND resource_id=$1 AND event_kind='bulk_fabric_decision'
   ORDER BY payload->>'reportId',recorded_at DESC,event_id DESC`,[orderId])).rows;
 const byId=new Map(decisions.map(row=>[row.payload.reportId,row]));
 const decision=byId.get(report.event_id);
 const view={report:{reportId:report.event_id,...report.payload,operatorId:report.actor_id},
  decision:decision?{decisionId:decision.event_id,...decision.payload,operatorId:decision.actor_id}:null};
 const scoped=report.payload.receiptBatches!==undefined;
 let currentReceipt=true,warehouseCoverageCurrent=scoped?false:undefined;
 if(inspection){
  const claimed=new Set<string>(),materialReports:FabricMaterialReport[]=[];
  const release=new Map<string,{at:number;quality:string}>();
  // The latest signed result for the same fabric covers all its receipts.
  // A different fabric's report must never change that result.
  for(const row of reports){
   const data=row.payload;
   if(data.warehouseInspection!==true||!data.inspectedAt||!data.result)continue;
   const refs=BulkFabricBatchRefSchema.array().min(1).max(100).safeParse(data.receiptBatches);
   if(!refs.success)continue;
   const groups=refs.data.map(ref=>inspection.coverage(ref,data.inspectedAt));
   if(row===report)warehouseCoverageCurrent=groups.every(group=>group.length>0);
   const coveredReceipts=groups.flat().filter(lot=>{
    if(claimed.has(receiptId(lot)))return false;
    claimed.add(receiptId(lot));
    return true;
   });
   if(!coveredReceipts.length)continue;
   const approval=byId.get(row.event_id);
   const passed=data.result==='合格',usable=passed||data.result==='不合格'&&approval?.payload.allowUse===true;
   materialReports.push({...(data.worksheet?{worksheet:data.worksheet,reportHeader:data.reportHeader}:{}),reportId:row.event_id,material:data.material,inspectedAt:data.inspectedAt,note:data.note,
    coveredReceipts,result:data.result,usable,decision:approval?{decisionId:approval.event_id,...approval.payload,operatorId:approval.actor_id}:null});
   if(!usable)continue;
   const at=passed?Date.parse(data.inspectedAt):Number(approval?.occurred_at);
   for(const lot of coveredReceipts){
    const scope=JSON.stringify([lot.materialId,lot.lineId]);
    if(Number.isFinite(at)&&at<(release.get(scope)?.at??Infinity))release.set(scope,{at,quality:passed?row.time_quality:approval?.time_quality});
   }
  }
  const inspected=new Set(materialReports.flatMap(row=>row.coveredReceipts.map(lot=>JSON.stringify([lot.materialId,lot.lineId]))));
  const inspectionComplete=inspection.scopes.size>0&&[...inspection.scopes].every(key=>inspected.has(key));
  const usable=inspection.scopes.size>0&&[...inspection.scopes].every(key=>release.has(key));
  const last=usable?[...release.values()].sort((a,b)=>b.at-a.at)[0]:null;
  return {...view,shrinkBasis:includeShrink?inspection.byScope:undefined,materialReports,inspectionComplete,usable,usableAt:last?new Date(last.at).toISOString():null,usableQuality:last?.quality??'缺失',
   warehouseCoverageCurrent:Boolean(warehouseCoverageCurrent),...inspectionBasis};
 }
 if(prepared){
  const receipt=await currentPreparationMaterial(db,orderId,'fabric_receipt');
  if(receipt)currentReceipt=receipt.valid&&receipt.state==='ready'&&report.payload.receiptRef?.recordId===receipt.recordId&&report.payload.receiptRef?.version===receipt.version;
  if(scoped){
   const refs=BulkFabricBatchRefSchema.array().min(1).max(100).safeParse(report.payload.receiptBatches);
   warehouseCoverageCurrent=Boolean(receipt&&currentReceipt&&refs.success&&await warehouseFabricReportLots(db,orderId,refs.data,
    report.payload.inspectedAt,businessNow().toISOString()));
  }
 }
 const usable=currentReceipt&&warehouseCoverageCurrent!==false&&(report.payload.result==='合格'||report.payload.result==='不合格'&&decision?.payload.allowUse===true);
 const at=usable?(report.payload.result==='合格'?report.payload.inspectedAt:decision?.occurred_at):null;
 return {...view,
   usable,usableAt:at?new Date(at).toISOString():null,usableQuality:at?(report.payload.result==='合格'?report.time_quality:decision?.time_quality):'缺失',
   ...(scoped?{warehouseCoverageCurrent:warehouseCoverageCurrent===true}:{}),...inspectionBasis};
}

type Fabric=BulkPreparationSheet['fabric']|null;
export function usableFabricReceipts(fabric:Fabric){
 if(!fabric?.usable||fabric.warehouseInspection?.writePaused)return undefined;
 return fabric.materialReports?.filter(row=>row.usable).flatMap(row=>row.coveredReceipts)??
  (fabric.warehouseCoverageCurrent?fabric.report?.receiptBatches:undefined);
}
export function fabricIssueEvidence(fabric:Fabric,materialId:string,scope:NonNullable<BulkMaterialsDispatch['items'][number]['scope']>){
 if(!fabric?.materialReports)return {warehouseFabricReport:{id:fabric?.report?.reportId,decisionId:fabric?.decision?.decisionId??null}};
 const reports=scope.allocations.map(({receipt})=>{
  const report=fabric.materialReports!.find(row=>row.usable&&row.coveredReceipts.some(lot=>lot.materialId===materialId&&lot.lineId===scope.lineId&&
   lot.receipt.recordId===receipt.recordId&&lot.receipt.version===receipt.version&&lot.quantityRowKey===receipt.quantityRowKey));
  return report?{receipt,id:report.reportId,decisionId:report.decision?.decisionId??null}:null;
 });
 if(!reports.every(report=>report!==null))return null;
 const first=reports[0]!;
 return {warehouseFabricReports:reports,...(reports.every(row=>row.id===first.id)?{warehouseFabricReport:{id:first.id,decisionId:first.decisionId}}:{})};
}
export function failedFabricReports(fabric:Fabric){
 if(fabric?.materialReports)return fabric.materialReports.filter(row=>row.result==='不合格');
 return fabric?.report?.result==='不合格'?[{...fabric.report,decision:fabric.decision}]:[];
}

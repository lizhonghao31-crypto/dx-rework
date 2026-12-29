import {stockUnits} from './accessory-stock.js';
import {readMaterialIssueDestination} from './warehouse-material-issue.js';
import {quotationAmount} from '@dx-rework/contracts/digital-quotation';
import {fixedRatio,materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {productionMaterialIssues} from './production-material-issues.js';
import {warehouseDemands} from './warehouse-cost-demand.js';
import type {PoolClient} from 'pg';
import type {StatisticsAllocation,StatisticsMaterialRequirement,StatisticsTime} from '@dx-rework/contracts/production-statistics';
import type {BulkPreparationService} from './bulk-preparation-service.js';

type Gates=Awaited<ReturnType<BulkPreparationService['gates']>>;
const time=(value:Date|string|null,ref:string,verified:boolean):StatisticsTime=>value?{at:new Date(value).toISOString(),date:null,precision:'instant',quality:verified?'verified':'unverified',sourceRefs:[ref]}:{at:null,date:null,precision:'unknown',quality:'unknown',sourceRefs:[ref]};
const rows=(value:unknown):Array<{lineId:string;quantity:number}>=>Array.isArray(value)?value.filter((row):row is {lineId:string;quantity:number}=>Boolean(row&&typeof row.lineId==='string'&&Number.isSafeInteger(row.quantity)&&row.quantity>=0)):[];

/** Read original requirements and immutable issue records. Never infer a BOM from consumption text. */
export async function productionMaterialFacts(db:PoolClient,orderId:string,gates:Gates){
 const cutting=(await db.query(`SELECT link.line_id,record.cutting_record_id,record.version,record.actual_cut_count
  FROM digital_production_child_lines link LEFT JOIN current_cutting_records record ON record.cutting_order_id=link.child_id
  WHERE link.production_order_id=$1 AND link.module='cutting'`,[orderId])).rows;
 const issues=(await db.query(`SELECT fact.*,preparation.instruction_version,coalesce(preparation.approval_snapshot_id,execution.sourcing_approval_snapshot_id) AS approval_snapshot_id,approval.sourcing_decision_id
  FROM digital_factory_facts fact JOIN digital_bulk_preparations preparation USING(preparation_id)
  LEFT JOIN digital_production_child_links native ON native.module='production' AND native.production_order_id=preparation.production_order_id
  LEFT JOIN sourcing_production_orders execution ON execution.production_order_id=native.child_id
  LEFT JOIN sourcing_approval_snapshots approval ON approval.sourcing_approval_snapshot_id=coalesce(preparation.approval_snapshot_id,execution.sourcing_approval_snapshot_id)
  WHERE preparation.production_order_id=$1 AND fact.kind='仓库实际发厂' ORDER BY fact.sequence,fact.fact_id`,[orderId])).rows;
 const approved=issues.length?(await db.query(`SELECT approval.sourcing_decision_id,mapping.line_id,line.quantity FROM sourcing_approval_snapshots approval
  JOIN sourcing_approval_snapshot_lines line USING(sourcing_approval_snapshot_id)
  JOIN digital_production_child_lines mapping ON mapping.module='sourcing' AND mapping.child_id=approval.sourcing_case_id AND mapping.child_line_key=line.position::text
  WHERE approval.sourcing_approval_snapshot_id=ANY($1::uuid[])`,[issues.map(issue=>issue.approval_snapshot_id)])).rows:[];
 const instruction=gates.instructionValid?gates.instruction:null;
 const materials=new Map<string,StatisticsMaterialRequirement>();
 const original=instruction?(await productionMaterialIssues(db,orderId)).filter(i=>i.instructionVersion===instruction.version):[];
 const document:InstructionDocument|undefined=instruction?.document;
 const active=(document?.accessories.length||original.some(i=>i.lineId))?(await warehouseDemands(db,[orderId],'issue')).get(orderId):undefined;
 const bindings=active&&active.version===instruction?.version?active.demand.rows:[];
 // Price-only approvals can refer to a single execution. Use the same
 // allocation as the warehouse and keep each original approval on the event.
 const destination=active&&gates.ownerApproved&&original.length
  ?await readMaterialIssueDestination(db,orderId,gates.approval,active.demand.lines.map(l=>l.lineId)):undefined;
 // A single production factory has no split allocation. Its approval
 // still resolves to the original production assignment after repricing.
 const assignments=new Map(original.map(i=>[i.decisionId,i.executionId]));
 const execution=(id:string)=>destination?.allocation?.executionByDecision.get(id)??assignments.get(id)??id;
 // Preserve order-only historical records. A pooled send can only join
 // another PO send if its own approval has exactly that one line and
 // both movements belong to the same material and factory execution.
 const lineKey=(i:typeof original[number],line:string)=>[i.materialId,i.factoryId,i.decisionId&&execution(i.decisionId),line].join(':');
 const explicit=new Set(original.flatMap(i=>i.lineId&&i.decisionId?[lineKey(i,i.lineId)]:[]));
 const issued=original.map(issue=>{
  const lineId=issue.lineId??(issue.soleApprovedLine&&explicit.has(lineKey(issue,issue.soleApprovedLine))?issue.soleApprovedLine:null);
  const decisionId=issue.decisionId?execution(issue.decisionId):null;
  const scopeVersion=decisionId?'instruction:'+issue.instructionVersion+':execution:'+decisionId:issue.scopeVersion;
  const matches=bindings.filter(r=>r.instructionMaterialId===issue.materialId&&(!r.lineIds||lineId&&r.lineIds.includes(lineId)));
  const units=matches.length===1?matches[0]!.unitBasis:undefined;
  const factor=units&&issue.type==='accessory'&&issue.unit===units.purchase&&units.purchase!==units.stock?
   units.stockPerPurchase??fixedRatio(units.purchase,units.stock):undefined;
  const toStock=(value:number)=>Number(quotationAmount(stockUnits(String(value),{factor:factor!})));
  const converted=units&&factor?{unit:units.stock,grossQuantity:toStock(issue.grossQuantity),
   effectiveQuantity:issue.effectiveQuantity===null?null:toStock(issue.effectiveQuantity),
   returnedQuantity:issue.returnedQuantity===null?null:toStock(issue.returnedQuantity)}:{};
  return {...issue,...converted,lineId,decisionId,scopeVersion,original:issue};
 });
 const byEvent=new Map(issued.map(i=>[i.id,i]));
 for(const issue of issued){
  const {materialId,unit,lineId,factoryId,scopeVersion,type,id,time,sourceRefs,effectiveQuantity,grossQuantity,returnedQuantity}=issue;
  const material=type==='accessory'?document?.accessories.find(row=>row.id===materialId):type==='fabric'?document?.fabrics.find(row=>row.id===materialId):null;
  if(!material)continue;
  const key=[type,orderId,materialId,unit,lineId??'whole',factoryId??'unmapped',scopeVersion].join(':');
  let group=materials.get(key);
  if(!group){
   group={requirementId:key,scopeVersion,lineId,factoryId,...(issue.factoryName?{factoryName:issue.factoryName}:{}),
    kind:(type==='accessory'?'辅料：':'面料：')+material.name,unit,required:null,applicability:'unknown',eventsComplete:true,events:[],
    sourceRefs:[`instruction:${orderId}:v${instruction.version}:${type}:${materialId}`]};
   materials.set(key,group);
  }
  if(effectiveQuantity===null||returnedQuantity===null){
   group.eventsComplete=false;
   group.missingReason='原寄料批次与库存寄退记录未核齐';
   continue;
  }
  group.events.push({id,scopeVersion,time,sourceRefs,effectiveQuantity,grossQuantity,returnedQuantity,
   originalScopeVersion:issue.original.scopeVersion,
   ...(unit!==issue.original.unit?{originalUnit:issue.original.unit,originalQuantity:issue.original.grossQuantity}:{})});
 }
 const whole=[...materials.values()].filter(item=>!item.lineId);
 // Derive the outstanding scopes from the published requirements, not
 // the list of destinations that have already received a shipment.
 const accessories=(document?.accessories??[]).map(material=>{
  const sends=issued.filter(issue=>issue.materialId===material.id);
  const targets=bindings.filter(row=>row.instructionMaterialId===material.id);
  const unknown:StatisticsMaterialRequirement={requirementId:`accessory:${orderId}:${material.id}:unmapped`,scopeVersion:'instruction:'+instruction.version,
   lineId:null,factoryId:null,kind:'辅料：'+material.name,unit:'单位待核',required:null,applicability:'unknown',
   eventsComplete:true,events:[],sourceRefs:[`instruction:${orderId}:v${instruction.version}:accessory:${material.id}`]};
  if(!sends.length&&!targets.length)whole.push(unknown);
  return {sends,targets,unknown};
 });
 return {
  whole,
  forPo(lineId:string,demand:number|null,allocations:StatisticsAllocation[]):StatisticsMaterialRequirement[]{
   const current=allocations.filter(scope=>scope.current&&scope.quantity>0),cut=cutting.find(row=>row.line_id===lineId);
   const complete=current.length>0&&current.reduce((n,s)=>n+s.quantity,0)===demand;
   const result=[...materials.values()].filter(item=>item.lineId===lineId).map(item=>{
    const issue=item.events.length?byEvent.get(item.events[0]!.id):undefined;
    if(!issue?.decisionId)return item;
    const scope=current.filter(s=>s.factoryId===issue.factoryId&&execution(s.version)===issue.decisionId);
    const rows=bindings.filter(r=>r.instructionMaterialId===issue.materialId&&(!r.lineIds||r.lineIds.includes(lineId)));
    if(scope.length!==1||rows.length!==1||!complete)return item;
    const row=rows[0]!,units=row.unitBasis??{purchase:row.unit,stock:row.unit,usage:row.unit};
    const target=materialRequirement(units,row.perPiece,String(scope[0]!.quantity),'0');
    const required=item.unit===units.stock?target.stock:item.unit===units.purchase?target.purchase:null;
    return required===null?item:{...item,required:Number(required),applicability:'required' as const};
   });
   for(const {sends,targets,unknown} of accessories){
    // Unallocated historic sends stay on the order. Splitting them here
    // would pretend that the individual POs have sent nothing.
    if(sends.some(s=>!s.lineId)||!sends.length&&!targets.length)continue;
    const matches=targets.filter(r=>!r.lineIds||r.lineIds.includes(lineId));
    if(targets.length&&!matches.length)continue;
    const sent=sends.filter(s=>s.lineId===lineId);
    const key=unknown.requirementId+':'+lineId;
    if(matches.length!==1||!complete){
     if(!sent.length)result.push({...unknown,lineId,requirementId:key});
     continue;
    }
    if(sent.some(s=>!s.decisionId))continue;
    const row=matches[0]!,units=row.unitBasis??{purchase:row.unit,stock:row.unit,usage:row.unit};
    for(const scope of current){
     if(sent.some(s=>s.factoryId===scope.factoryId&&s.decisionId===execution(scope.version)))continue;
     const required=materialRequirement(units,row.perPiece,String(scope.quantity),'0').stock;
     result.push({...unknown,requirementId:key+':'+scope.scopeId,lineId,factoryId:scope.factoryId,factoryName:scope.factoryName,
      scopeVersion:unknown.scopeVersion+':approval:'+scope.version,unit:units.stock,
      required:required===null?null:Number(required),applicability:required===null?'unknown':'required',
      sourceRefs:[...unknown.sourceRefs,...scope.sourceRefs]});
    }
   }
   if(!current.length){result.push({requirementId:`cut-pieces:${orderId}:${lineId}:unmapped`,scopeVersion:cut?`${cut.cutting_record_id}:v${cut.version}`:'missing-cutting-scope',lineId,factoryId:null,kind:'裁片',unit:'件',required:null,applicability:'unknown',eventsComplete:false,events:[],sourceRefs:[`PO:${lineId}:cutting-requirement-missing`]});return result;}
   for(const scope of current){
    const relevant=issues.filter(issue=>issue.payload.supplierId===scope.factoryId&&issue.sourcing_decision_id===scope.version&&issue.instruction_version===instruction?.version),version=`cut:${cut?.cutting_record_id??'missing'}:v${cut?.version??'missing'}:allocation:${scope.version}`;
    const cutQuantity=cut?.actual_cut_count==null?null:Number(cut.actual_cut_count),allAllocated=current.reduce((n,row)=>n+row.quantity,0),required=cutQuantity!==null&&demand!==null&&cutQuantity===demand?scope.quantity:cutQuantity!==null&&current.length===1&&demand!==null&&allAllocated===demand?cutQuantity:null;
    const unmappedIssue=issues.some(issue=>issue.payload.supplierId===scope.factoryId&&(!Array.isArray(issue.payload.lines)||rows(issue.payload.lines).some(row=>row.lineId===lineId))&&!relevant.some(current=>current.fact_id===issue.fact_id)),legacyIncomplete=relevant.some(issue=>!Array.isArray(issue.payload.lines)),originalQuantity=approved.find(row=>row.sourcing_decision_id===scope.version&&row.line_id===lineId)?.quantity,stableScope=!relevant.length||originalQuantity!==undefined&&Number(originalQuantity)===scope.quantity,scopeReadable=scope.origin!=='transfer'||relevant.length>0;
    result.push({requirementId:`cut-pieces:${orderId}:${lineId}:${scope.factoryId}`,scopeVersion:version,lineId,factoryId:scope.factoryId,kind:'裁片',unit:'件',required,applicability:required===null?'unknown':'required',eventsComplete:!legacyIncomplete&&!unmappedIssue&&stableScope&&scopeReadable,...(unmappedIssue?{missingReason:'原发厂记录的需求或批准版本与当前范围未核齐'}:!stableScope?{missingReason:'当前份额已变，原发出数量属于历史范围，不能分摊签当前范围'}:!scopeReadable?{missingReason:'转厂当前份额尚无可核裁片发料关联'}:legacyIncomplete?{missingReason:'旧整款发厂记录缺逐PO有效数量'}:{}),historyMatchesScope:Number(cut?.version??0)===1,events:relevant.flatMap(issue=>rows(issue.payload.lines).filter(row=>row.lineId===lineId).map(row=>({id:issue.fact_id+':'+lineId,scopeVersion:stableScope?version:'historical:'+issue.approval_snapshot_id+':'+lineId,effectiveQuantity:row.quantity,time:time(issue.occurred_at,'factory-issue:'+issue.fact_id,true),sourceRefs:['factory-issue:'+issue.fact_id]}))),sourceRefs:[...scope.sourceRefs,`cutting:${cut?.cutting_record_id??'missing'}:v${cut?.version??'missing'}`]});
   }
   return result;
  },
 };
}

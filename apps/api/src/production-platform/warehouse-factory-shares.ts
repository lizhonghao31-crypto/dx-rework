import {fixedRatio,materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import {quotationAmount as text,quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import type {BulkMaterialsView} from '@dx-rework/contracts/bulk-preparation';
import type {ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';
import type {MaterialIssueEvent,materialIssueOptions} from './warehouse-material-issue.js';
import type {stockOptions} from './accessory-stock-issue.js';
import {minimum,positive,stockHash,stockUnits,asPurchase,type StockLot} from './accessory-stock.js';

type Option=NonNullable<BulkMaterialsView['items'][number]['issueOptions']>[number];
export type FactoryShare={lineId:string;po:string;pieces:number;name:string;executionId:string;
 destination:{sourcingCaseId:string;sourcingDecisionId:string;approvalSnapshotId:string;supplierId:string}};
export type FactoryAllocation={shares:FactoryShare[];executionByDecision:Map<string,string>};

// Split only the dispatch limit; receipt lots and reservations remain physically
// shared. Read and write call this after removing duplicate pre-ledger lots.
export function limitFactoryIssues(allocation:FactoryAllocation|undefined,active:ActiveWarehouseInstructionDemand,
 history:readonly MaterialIssueEvent[],lots:StockLot[],original:ReturnType<typeof materialIssueOptions>,stock:ReturnType<typeof stockOptions>){
 const destinations=new Map<string,FactoryShare['destination']&{name:string}>();
 if(!allocation)return destinations;
 const {shares,executionByDecision}=allocation;
 const returns=new Map<string,bigint>();
 for(const lot of lots){
  const events=new Map(lot.events.map(e=>[e.id,e]));
  for(const e of lot.events){
   if(e.kind!=='return')continue;
   const original=events.get(e.evidence.issueId??'');
   if(!original?.evidence.eventId)continue;
   const key=original.evidence.eventId+':'+original.position.materialId;
   returns.set(key,(returns.get(key)??0n)+q(e.amount));
  }
 }
 for(const row of active.demand.rows){
  const id=row.instructionMaterialId,units=row.unitBasis??{purchase:row.unit,stock:row.unit,usage:row.unit};
  const applicable=shares.filter(s=>!row.lineIds||row.lineIds.includes(s.lineId));
  const toStock=units.purchase===units.stock?'1':units.stockPerPurchase??fixedRatio(units.purchase,units.stock);
  const net=new Map<string,bigint>();
  const key=(s:FactoryShare)=>s.executionId+':'+s.lineId;
  let unresolved=false;
  for(const e of history)for(const item of e.payload.items){
   if(item.materialId!==id)continue;
   const dest=item.warehouseDestination;
   const execution=dest&&executionByDecision.get(dest.sourcingDecisionId);
   const line=item.scope?.lineId;
   const onFactory=applicable.filter(s=>s.executionId===execution&&(!line||s.lineId===line));
   if(!onFactory.length)continue; // historic execution with no remaining share
   if(!execution||onFactory.length!==1){unresolved=true;continue;}
   const lineKey=key(onFactory[0]!);
   const issued=item.unit===units.stock?q(String(item.quantity)):item.unit===units.purchase&&toStock?stockUnits(String(item.quantity),{factor:toStock}):null;
   if(issued===null){unresolved=true;continue;}
   net.set(lineKey,(net.get(lineKey)??0n)+issued-(returns.get(e.event_id+':'+row.sourceMaterialId)??0n));
  }
  function split(o:Option){
   return applicable.flatMap(s=>{
    if(unresolved||o.lineId&&o.lineId!==s.lineId)return [];
    const demand=materialRequirement(units,row.perPiece,String(s.pieces),'0');
    const sent=net.get(key(s))??0n;
    const isStock=o.unit===units.stock;
    if(!isStock&&(!toStock||o.unit!==units.purchase))return [];
    const required=isStock?demand.stock:demand.purchase;
    const used=isStock?sent:q(asPurchase(sent,toStock!));
    const remaining=text(minimum(q(o.remaining),positive(q(required)-used)));
    const scopeRef=(o.scopeRef.startsWith('stock:')?'stock:':'factory:')+
     stockHash([id,o.scopeRef,s.destination,s.lineId,s.pieces,required,text(used),remaining]);
    destinations.set(scopeRef,{...s.destination,name:s.name});
    return [{...o,lineId:s.lineId,scopeRef,required,remaining,poLabel:s.name+' · '+s.po,
     factoryName:s.name,reference:{lineId:s.lineId,unit:o.unit,sent:text(used),outstanding:text(positive(q(required)-used))}}];
   });
  }
  const choices=stock.get(id);
  if(choices)stock.set(id,choices.flatMap(c=>split(c.option).map(option=>({...c,option,dispatched:option.reference.sent}))));
  const prior=original.get(id);
  if(prior)original.set(id,prior.flatMap(c=>split(c.option).map(option=>({...c,option}))));
 }
 return destinations;
}

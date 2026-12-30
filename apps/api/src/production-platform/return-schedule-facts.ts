import type {PoolClient} from 'pg';
import type {FactoryReturnLogisticsWindow} from '@dx-rework/contracts/factory-flow';
import type {FactoryDeliveryReading,OrderClosureSheet} from '@dx-rework/contracts/order-closure';
import type {OrderJourney} from '@dx-rework/contracts/digital-production-journey';
import type {ScheduleFact} from './fixed-schedule-progress.js';
import {factoryReturnLogistics} from './factory-return-logistics.js';
import {receivingSpan} from './receiving-span.js';

type Allocation=Pick<FactoryDeliveryReading,'productionId'|'factoryDecisionId'|'lineId'|'expected'|'remaining'>;
type Shipment=Pick<FactoryReturnLogisticsWindow,'productionId'|'factoryDecisionId'|'shippedOn'|'arrivalRange'|'evidence'>;

/** Receipt balance belongs to the PO allocation, not the first receipt of the
 * factory. Keep original windows, including expired ones, for clock replay. */
export function outstandingReturns(lineId:string,allocations:readonly Allocation[],shipments:readonly Shipment[]){
 const pending=allocations.filter(a=>a.lineId===lineId&&a.expected>0&&a.remaining!==0);
 const matches=pending.map(a=>shipments.find(s=>s.productionId===a.productionId&&s.factoryDecisionId===a.factoryDecisionId));
 const sent=matches.filter(s=>s!==undefined);
 if(!sent.length)return;
 const ranges=sent.flatMap(s=>s.arrivalRange?[s.arrivalRange]:[]);
 const awaitingDispatch=sent.length<pending.length;
 return {sent,awaitingDispatch,arrival:pending.some(a=>a.remaining===null)||ranges.length!==sent.length?null:{ranges,awaitingDispatch}};
}

/** One authorized closure snapshot feeds both adopted plans and legacy goals.
 * Preserve the existing PO collection threshold and receipt precision. */
export async function returnScheduleFacts(db:Pick<PoolClient,'query'>,sheet:OrderClosureSheet,item:OrderJourney,asOf:string){
 const facts=new Map<string,ScheduleFact>();
 const allocations=sheet.factoryDeliveries??[];
 const shipments=allocations.length?await factoryReturnLogistics(db,sheet.orderId,new Date(asOf)):[];
 for(const line of sheet.lines){
  const records=line.receipts??[];
  const collected=line.cutScope!=='unresolved'&&line.actualQuantity>=line.orderedQuantity&&records.length>0;
  const transit=collected?undefined:outstandingReturns(line.lineId,allocations,shipments);
  if(!transit&&!records.length)continue;
  const span=collected?await receivingSpan(db,sheet.orderId,line.orderedQuantity,line.actualQuantity,
   {lineId:line.lineId,position:item.lines.findIndex(po=>po.id===line.lineId)+1}):null;
  // A still unshipped share needs its own ordinary planning path, not the
  // dispatch day of a sibling. Receipt may legitimately precede registration.
  const first=transit&&!transit.awaitingDispatch?transit.sent.map(s=>s.shippedOn).sort()[0]:undefined;
  facts.set(line.lineId,{
   ready:first?{precision:'date',date:first}:{precision:'unknown'},clockStart:{precision:'unknown'},
   businessCompleted:collected,waitingForPredecessors:false,
   completed:span?.collectedDate?{precision:'date',date:span.collectedDate}:span?.collectedAt?{precision:'instant',at:span.collectedAt}:{precision:'unknown'},
   ...(transit?{returnArrival:transit.arrival}:{}),
   evidenceRefs:[...(transit?.sent??[]).map(s=>s.evidence),...records.map(r=>'receipt:'+r.receiptId)],
  });
 }
 return facts;
}

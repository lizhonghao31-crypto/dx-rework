import {readPurchaseReceipts} from './purchase-receipts.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionTaskService} from './task-service.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import {confirmedIeBudgetBasis} from './quotation-ie-budget-basis.js';
import {preparationContext,preparationMaterialHistory,currentPreparationMaterials} from './preparation-material-repository.js';
import {purchasePlan,latestCostReview} from './purchase-plan.js';
import {wholeOrderActiveSql} from './whole-order-visibility.js';
import {planQuotationBasis} from './quotation-assembly.js';
import {currentQuotationReviews} from './quotation-workbench.js';
import {approvedSecondaryCraftRowsForFrozenSourcing} from './secondary-craft-quotation.js';
import {assertCurrentWorkbenchTechnicalUse} from './quotation-workbench.js';
import {isDeepStrictEqual} from 'node:util';
import {reviewAmounts} from './cost-snapshot.js';

type DB=Pick<PoolClient,'query'>;
type Reviewed=NonNullable<Awaited<ReturnType<typeof latestCostReview>>>;
function blocked(reason:string,linked?:string,approved?:Reviewed){
 return {reason,linked,approved,review:undefined,ie:undefined};
}
export async function preparationTask(db:DB,orderId:string){
 return (await db.query(`SELECT t.task_id FROM digital_production_task_access a
 JOIN digital_production_tasks t USING(task_id)
 WHERE a.production_order_id=$1 AND a.task_kind='sourcing_preparation'
 AND t.state NOT IN ('completed','cancelled')`,[orderId])).rows[0]?.task_id as string|undefined;
}

// One projection for the original work item, the form and the locked handoff.
// Receipts never confer a second purchase credit. Do not require warehouse release here.
export async function costHandoff(db:DB,orderId:string,write?:PoolClient){
 if(write){
  await write.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
  await write.query('SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[orderId]);
 }
 const context=await preparationContext(db,{kind:'order',id:orderId});
 if(!context.sourceId||!context.lines.length)return blocked('请先确认正式订单');
 const linked=(await db.query("SELECT child_id FROM digital_production_child_links WHERE production_order_id=$1 AND module='sourcing'",[orderId])).rows[0]?.child_id as string|undefined;
 const active=await wholeOrderActiveSql(db,'order','o.production_order_id');
 if(!(await db.query(`SELECT 1 FROM digital_production_orders o WHERE o.production_order_id=$1 AND ${active}
   AND NOT EXISTS (SELECT 1 FROM digital_production_resource_lifecycle l WHERE l.state<>'active' AND
    ((l.resource_kind='order' AND l.resource_id=o.production_order_id) OR (l.resource_kind='source' AND l.resource_id=o.source_id)))`,[orderId])).rowCount)
  return blocked('母单已暂停或取消',linked);
 const review=await latestCostReview(db,context.sourceId);
 if(review?.waiting_owner)return blocked('核价待伍云峰终审',linked);
 if(!review||!review.decided_at||review.returned_row||review.draft)return blocked('请核对当前客户确认报价和财务审核结果',linked);
 const history=await preparationMaterialHistory(db,context),facts=currentPreparationMaterials(history,orderId);
 const handover=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
 if(!handover?.valid||handover.state!=='ready')return blocked('本单设计资料尚未有效交接',linked,review);
 const plan=await purchasePlan(db,context,facts,!!write,await readPurchaseReceipts(db,context,facts,history));
 if(!plan||plan.mode!=='formal'||plan.review!==review.revision)
  return blocked(plan?.warning||'正式采购清单与当前财务核价尚未一致',linked,review);
 if(!plan.rows.length)return blocked('请核对本单的物料需求',linked,review);
 const missing=plan.rows.find(r=>r.issue||r.requested==='0'||r.remaining!=='0');
 if(missing)return blocked(missing.issue||missing.name+'还需落实 '+missing.remaining+missing.unit,linked,review);
 const {snapshot,quote}=review;
 const ie=confirmedIeBudgetBasis(quote);
 const rows=quote.document.rows.map((row,index)=>{
  if(row.rowId===snapshot.rows[index]?.rowId)return row;
  const source=quote.price_sources[row.rowId],origin=source?.craftPriceOrigin;
  return source&&origin?.kind==='instruction'&&origin.quoteId===quote.quote_id&&source.secondaryCraftDecisionId&&
    quote.assembly?.priorCraftRows?.[origin.rowId]?.priceSource?.secondaryCraftDecisionId===source.secondaryCraftDecisionId
    ?{...row,rowId:origin.rowId}:row;
 });
 if(!ie||!isDeepStrictEqual(snapshot.rows,rows))return blocked('请核对本单已审的 IE 车缝报价和材料明细',linked,review);
 if((await currentQuotationReviews(db,quote,ie.roundNumber)).length)
  return blocked('原报价有待处理的退回，请先核对原报价',linked,review);
 const crafts=await approvedSecondaryCraftRowsForFrozenSourcing(db,quote,!!write);
 const missingCraft=crafts.required.find(row=>!crafts.confirmed.has(row.rowId));
 if(missingCraft)return blocked(missingCraft.name+'的工艺报价审批依据已变化',linked,review);
 if(write){
  const current=await planQuotationBasis(write,context.sourceId);
  if(current?.kind!=='unchanged'||current.quote.version!==snapshot.version)return blocked('核价资料已变化，请核对本次采用版本',linked);
  await assertCurrentWorkbenchTechnicalUse(write,quote);
  reviewAmounts(quote.document,context.lines.reduce((n,l)=>n+Number(l.order_quantity),0),snapshot.net);
 }
 return {linked,approved:review,reason:undefined,review,ie:{...ie,reviewId:review.review_id,finishing:quote.price_sources[ie.rowId]?.finishingUnitPrice}};
}

// Called only inside the lifecycle transaction, from each possible final event.
// No UI read or refresh may issue a task.
export async function syncCostHandoff(db:PoolClient,pool:Pool,actor:TrustedActorContext,orderId:string|null){
 if(!orderId||!(await db.query("SELECT to_regclass('digital_cost_history') AS relation")).rows[0].relation)return;
 if(await preparationTask(db,orderId))return;
 const state=await costHandoff(db,orderId);
 if(state.linked||!state.review)return;
 const merch=(await db.query('SELECT primary_merchandiser_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[orderId])).rows[0]?.primary_merchandiser_id;
 const assigneeId=merch&&await new DigitalProductionAccessPolicy(db).activeRole(merch,'order_merchandiser')?merch:null;
 await new DigitalProductionTaskService(pool).createWithClient(db,actor,{resource:{kind:'order',id:orderId},kind:'sourcing_preparation',
  routeId:randomUUID(),routeVersion:1,occurrence:1,assigneeId});
}

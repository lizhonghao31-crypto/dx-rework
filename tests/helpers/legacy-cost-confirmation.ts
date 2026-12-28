import {submitCostReview} from '../../apps/api/src/production-platform/cost-review.js';
import type {Pool} from 'pg';
import {calculateQuotationPricing} from '@dx-rework/contracts/digital-quotation';

// Only for pre-lock history: older releases could append a second customer
// confirmation after approval. Preserve both immutable snapshots and the IE row.
export async function legacyChangedPrice(db:Pool,orderId:string,net:string){
 const original=(await db.query(`SELECT v.* FROM digital_quotation_documents q
   JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.version
   WHERE q.production_order_id=$1 AND q.confirmed_version=q.version`,[orderId])).rows[0];
 const input={...original.workbench_pricing.input,field:'customerUnitPrice',value:net};
 const pricing={cost:original.workbench_pricing.cost,quoteVersion:original.version+1,input,
  ...calculateQuotationPricing(original.workbench_pricing.cost,input)};
 const total=input.tax.basis==='includes_tax'?pricing.grossUnitPrice:net;
 const confirmation={...original.confirmation,expectedVersion:original.version,reviseConfirmed:true,customerConfirmedTotal:total,
  netUnitPrice:net,workbenchPricing:input,confirmedAt:new Date().toISOString()};
 const saved=await db.query(`WITH legacy AS (
   INSERT INTO digital_quotation_versions (quote_id,version,document,assignments,consumption_sources,price_sources,confirmation,
     customer_code,confirmed_quote_total,confirmed_by_internal,assembly,secondary_craft_approvals,workbench_pricing)
   SELECT quote_id,version+1,document,assignments,consumption_sources,price_sources,$3,customer_code,$4,
     confirmed_by_internal,assembly,secondary_craft_approvals,$5 FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2
   RETURNING quote_id,version)
   UPDATE digital_quotation_documents q SET version=l.version,confirmed_version=l.version FROM legacy l
   WHERE q.quote_id=l.quote_id AND q.version=l.version-1`,[original.quote_id,original.version,confirmation,total,pricing]);
 if(saved.rowCount!==1)throw Error('旧版已审报价样本不完整');
}

// Upgrade-only fixture. Old releases also allowed another submission after
// changing a signed price. Seed that pending record in the isolated test DB;
// approvals and sourcing still run through their original authenticated paths.
export async function legacySubmittedCost(pool:Pool,sourceId:string,designerId:string,previousReview:string){
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const q=(await client.query('SELECT * FROM digital_quotation_documents WHERE source_id=$1 FOR UPDATE',[sourceId])).rows[0];
  await submitCostReview(client,q,designerId,{expectedVersion:q.version,confirmationVersion:q.confirmed_version,
   round:q.assembly.roundNumber,documentVersion:q.assembly.sourceVersion,previousReview});
  const pending=await client.query<{review_id:string}>(`SELECT r.review_id FROM digital_cost_reviews r
   LEFT JOIN digital_cost_decisions d USING(review_id) WHERE r.source_id=$1 AND d.review_id IS NULL`,[sourceId]);
  if(pending.rowCount!==1)throw Error('旧版再送审样本不完整');
  await client.query('COMMIT');
  return pending.rows[0]!.review_id;
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

import type {PoolClient} from 'pg';
import {readSeriesPlanFacts,sampleApprovalFacts} from './series-plan-facts.js';
import {preorderFabricArrivals} from './warehouse-fabric-report-lots.js';

// Commercial confirmation belongs to the quote, not to a sample round.
// Retain a confirmed sale through internal revisions. Never use a draft price.
export async function commercialConfirmation(db:Pick<PoolClient,'query'>,orderId:string|null,sourceId:string|null,customer:string,asOf:string){
 const row=(await db.query(`SELECT q.quote_id,q.confirmed_version,v.confirmation->>'confirmedAt' AS confirmed_at
  FROM digital_quotation_documents q JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
  WHERE v.customer_code=$3 AND (($1::uuid IS NOT NULL AND q.production_order_id=$1)
   OR ($1 IS NULL AND q.source_id=$2 AND q.production_order_id IS NULL))`,[orderId,sourceId,customer])).rows[0];
 if(!row)return null;
 const at=row.confirmed_at&&Date.parse(row.confirmed_at)<=Date.parse(asOf)?new Date(row.confirmed_at).toISOString():null;
 return {id:row.quote_id,version:row.confirmed_version,at};
}

export async function orderTimeApprovalFacts(db:PoolClient,orderId:string|null,sourceId:string|null,customer:string,
 round:number,asOf:string,proposed:{lineId:string;color:string}[],preorder:boolean){
 const commercial=await commercialConfirmation(db,orderId,sourceId,customer,asOf);
 if(orderId)return {commercial,...await readSeriesPlanFacts(db,orderId,sourceId,customer,round)};
 if(!sourceId)return {commercial,facts:[],revisions:{}};
 const {facts,finalComments}=await sampleApprovalFacts(db,sourceId,round,customer);
 const arrivals=preorder?await preorderFabricArrivals(db,sourceId,asOf,proposed):[];
 // A scoped approval from an earlier order cannot identify a proposed PO.
 return {commercial,facts:[...facts.filter(f=>f.scopeRef==='whole'),...arrivals],revisions:{finalComments,arrivals}};
}

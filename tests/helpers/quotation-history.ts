import {assembleQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
// Data setup for historical rows which can no longer be created by a user.
// No route, authorization or write-receipt simulation. Confirmations, approvals,
// unit corrections, IE prices and all budget operations run through the app.
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {QuotationAssignment,QuotationResource} from '@dx-rework/contracts/digital-quotation';
import type {BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';

export function quotationHistory(db:Pool){
 const read=new DigitalQuotationService(db,true);
 // A formal order and its originating development share one quotation.
 const ids=async(resource:QuotationResource)=>{
  const order=(await db.query('SELECT source_id,production_order_id FROM digital_production_orders WHERE '+
   (resource.kind==='order'?'production_order_id':'source_id')+'=$1',[resource.id])).rows[0];
  return [resource.kind==='source'?resource.id:order?.source_id??null,order?.production_order_id??null];
 };
 const get=async(resource:QuotationResource)=>(await db.query(
  'SELECT * FROM digital_quotation_documents WHERE source_id=$1 OR production_order_id=$2',await ids(resource))).rows[0];
 const sync=async(q:{assembly?:unknown;source_id?:string}|undefined,actorId:string,version:number)=>{
   if(q?.assembly&&q.source_id){
    const client=await db.connect();
    try{
     await client.query('BEGIN');
     await assembleQuotation(client,q.source_id,actorId,version);
     await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
   }
 };
 return {
  async seed(actor:TrustedActorContext,resource:QuotationResource,input:{expectedVersion:number;document:BudgetDocument;assignments:QuotationAssignment[]}){
   const old=await get(resource),version=input.expectedVersion+1;
   if((old?.version??0)!==input.expectedVersion)throw Error('Historical quotation fixture mismatch');
   const prices=old?.price_sources??{};
   for(const row of input.document.rows)if(row.unitPrice!==''&&!prices[row.rowId])
    prices[row.rowId]={actorId:actor.actorId,role:'sample_designer',version,recordedAt:new Date().toISOString()};
   await db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,production_order_id,version,document,assignments,price_sources,consumption_sources,updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'{}',$8)
    ON CONFLICT(quote_id) DO UPDATE SET version=EXCLUDED.version,document=EXCLUDED.document,assignments=EXCLUDED.assignments,price_sources=EXCLUDED.price_sources,updated_by=EXCLUDED.updated_by`,
    [old?.quote_id??randomUUID(),...await ids(resource),version,JSON.stringify(input.document),JSON.stringify(input.assignments),JSON.stringify(prices),actor.actorId]);
   await sync(old,actor.actorId,version);
   return read.read(actor,resource);
  },
  async prior(actor:TrustedActorContext,resource:QuotationResource,rowId:string,input:{expectedVersion:number;consumption?:string;unitPrice?:string}){
   const q=await get(resource),version=input.expectedVersion+1;
   const row=q.document.rows.find((r:{rowId:string})=>r.rowId===rowId);
   if(!row||q.version!==input.expectedVersion)throw Error('Missing historical quotation fixture');
   const record={actorId:actor.actorId,version,recordedAt:new Date().toISOString()};
   if(input.consumption!==undefined){
    row.consumption=input.consumption;
    q.consumption_sources[rowId]={...record,kind:'technical_manual'};
   }
   if(input.unitPrice!==undefined){
    row.unitPrice=input.unitPrice;
    const basis=q.assembly?.rows[rowId]?.priceBasis;
    q.price_sources[rowId]={...record,role:row.section==='外发工序'?'pattern_room_worker':'root_superuser',...(basis?{documentPriceHash:basis}:{})};
   }
   await db.query('UPDATE digital_quotation_documents SET version=$2,document=$3,price_sources=$4,consumption_sources=$5,updated_by=$6 WHERE quote_id=$1',
    [q.quote_id,version,JSON.stringify(q.document),JSON.stringify(q.price_sources),JSON.stringify(q.consumption_sources),actor.actorId]);
   await sync(q,actor.actorId,version);
   return read.read(actor,resource);
  },
 };
}

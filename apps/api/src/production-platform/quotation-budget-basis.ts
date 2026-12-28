import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {productionLines} from './production-change-scope.js';
import type {Pool,PoolClient} from 'pg';
import {ApplicationError} from '../platform/errors.js';
import {applyQuotationBasis,planQuotationBasis} from './quotation-assembly.js';
import {developmentDocumentRow} from './development-round-repository.js';
type Database=Pick<Pool|PoolClient,'query'>;
export async function hasQuotationSchema(db:Database){return Boolean((await db.query("SELECT to_regclass('digital_quotation_documents') AS relation")).rows[0]?.relation);}
export const designerQuotationPolicy='designer_quote_v1';
export async function workbenchCommercialOrderPolicy(db:Database,orderId:string):Promise<string|null>{
 const row=(await db.query("SELECT to_jsonb(rule)->>'workbench_commercial_policy' AS policy FROM digital_commercial_order_rules rule WHERE production_order_id=$1",[orderId])).rows[0];
 return row?.policy??null;
}
export async function bindOrderQuotation(db:PoolClient,orderId:string,actorId:string){
 if(!await hasQuotationSchema(db))return;
 const order=(await db.query('SELECT * FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[orderId])).rows[0];
 if(!order)return;
 const candidates=(await db.query('SELECT * FROM digital_quotation_documents WHERE production_order_id=$1 OR ($2::uuid IS NOT NULL AND source_id=$2) FOR UPDATE',[orderId,order.source_id])).rows;
 if(candidates.length>1)throw new ApplicationError('QUOTATION_RESOURCE_CONFLICT','订单与开发来源各有独立报价，不能自动合并或覆盖确认依据；请先核对原报价',409);
 const quote=candidates[0];
 if(!quote)return;
 if(!quote.production_order_id){
  await db.query('UPDATE digital_quotation_documents SET production_order_id=$2 WHERE quote_id=$1',[quote.quote_id,orderId]);
  // The customer may have accepted a per-piece price before sending the PO.
  // Attach only the actual count to the live view. Frozen quotes stay as issued.
  if(quote.assembly?.costSheet){
   const lines=await productionLines(db,orderId);
   const pieces=lines.reduce((sum,line)=>sum+line.quantity,0);
   if(pieces)await db.query("UPDATE digital_quotation_documents SET assembly=jsonb_set(assembly,'{costSheet,pieces}',to_jsonb($2::bigint)) WHERE quote_id=$1",[quote.quote_id,pieces]);
   if(lines.length>1&&order.source_id){
    const basis=await developmentDocumentRow(db,order.source_id);
    if(basis?.document.materials.some((m:DevelopmentMaterial)=>m.garmentColor&&lines.some(l=>l.color===m.garmentColor))){
     const change=await planQuotationBasis(db,order.source_id);
     if(change)await applyQuotationBasis(db,change,actorId,orderId);
    }
   }
  }
 }
}

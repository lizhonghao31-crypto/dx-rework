import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {isWashingBudgetRow,type PoPriceLine} from '@dx-rework/contracts/digital-budget';
import type {AssembledQuotation} from './quotation-assembly.js';
import {ApplicationError} from '../platform/errors.js';
type DB=Pick<PoolClient,'query'>;
type Target={role:string;rowId:string;pricingUnit:string};
type Quantity=Omit<PoPriceLine,'unitPrice'>;

export async function washingPriceLines(db:DB,quote:AssembledQuotation,target:Target){
 if(!quote.production_order_id||target.role!=='embroidery_washing_merchandiser'||target.pricingUnit!=='件')return [];
 const ref=quote.assembly?.rows[target.rowId];
 const row=quote.document.rows.find(item=>item.rowId===target.rowId);
 if(ref?!['craft:外洗','craft:内洗'].includes(ref.sourceRef):row?.category!=='洗水')return [];
 return (await db.query<Quantity>(`SELECT l.line_id AS "lineId",coalesce(l.po_number,'') AS "poNumber",l.color,
   (SELECT sum(s.quantity)::int FROM digital_production_po_sizes s WHERE s.line_id=l.line_id) AS quantity
   FROM digital_production_po_lines l WHERE l.production_order_id=$1 ORDER BY l.position`,[quote.production_order_id])).rows;
}

// The client supplies rates. The current order certifies the exact work,
// quantity and order of each PO at both submission and approval.
export async function matchesWashingPrices(db:DB,quote:AssembledQuotation,target:Target,
 input:{poPrices?:PoPriceLine[]|undefined;unit:string;unitPrice:string;applicableQuantity:string|null}){
 const split=input.poPrices;
 if(!split)return true;
 const washing=quote.document.rows.filter(isWashingBudgetRow);
 if(input.unit!=='件'||split[0]?.unitPrice!==input.unitPrice||washing.length!==1||
  washing[0]?.rowId!==target.rowId||washing[0].consumption!=='1')return false;
 const actual=await washingPriceLines(db,quote,target);
 return actual.length>1&&actual.length===split.length&&actual.every((line,i)=>isDeepStrictEqual({...line,unitPrice:split[i]?.unitPrice},split[i]))&&
  (input.applicableQuantity===null||Number(input.applicableQuantity)===actual.reduce((sum,line)=>sum+line.quantity,0));
}
export async function verifyPoRates(db:DB,quote:AssembledQuotation,target:Target,
 input:Parameters<typeof matchesWashingPrices>[3]){
 if(!await matchesWashingPrices(db,quote,target,input))
  throw new ApplicationError('QUOTATION_CONFLICT','洗水报价的 PO、数量、单位或单价已变化，请按原单重新核对',409);
}

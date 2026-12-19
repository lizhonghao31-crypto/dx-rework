import {calculateQuotationPricing,quotationAmount,quotationExact,quotationPriceValid,
 QuotationConfirmedPricingSnapshotSchema,QuotationPricingInputSchema,type QuotationPricingInput} from '@dx-rework/contracts/digital-quotation';
import type {PoolClient} from 'pg';

type Draft={quote_version:number;pricing:{input:unknown;cost?:string|null;record?:{confirmedAt:string;evidenceNote:string}}};
type Evidence={input:QuotationPricingInput;cost?:string|null};
const validAmount=(value:unknown):value is string=>typeof value==='string'&&/^\d+(?:\.\d{1,12})?$/.test(value);

/** Use the original net amount / cost ratio, never the displayed percentage.
 * Return only a new proposal. No old acceptance date, evidence or approval. */
export function estimateAtCurrentCost(cost:string|null,prior:Evidence):QuotationPricingInput|null{
 if(!cost||quotationExact(cost)===0n)return null;
 const input=prior.input;
 const tax=input.tax?{basis:input.tax.basis,rate:input.tax.rate}:undefined;
 if(tax?.basis==='includes_tax'&&!tax.rate)return null;
 if(input.field==='multiplier'){
  const result=calculateQuotationPricing(cost,input);
  return result.status==='calculated'&&result.customerUnitPrice!==null&&quotationPriceValid(result.customerUnitPrice)?input:null;
 }
 if(!validAmount(prior.cost)||!quotationPriceValid(input.value))return null;
 const old=quotationExact(prior.cost);
 if(!old)return null;
 const price=calculateQuotationPricing(prior.cost,input);
 if(price.status!=='calculated'||!price.customerUnitPrice)return null;
 if(old===quotationExact(cost))return input;
 const cent=quotationExact('0.01'),denominator=old*cent;
 const value=quotationAmount((quotationExact(cost)*quotationExact(price.customerUnitPrice)+denominator/2n)/denominator*cent);
 if(!quotationPriceValid(value))return null;
 const proposal={field:'customerUnitPrice' as const,value,...(tax?{tax}:{})};
 return calculateQuotationPricing(cost,proposal).status==='calculated'?proposal:null;
}

// A true zero or missing cost has no new multiplier. A verified tax choice
// still applies to manual entry, without copying a former sale or its evidence.
function proposedPricing(cost:string|null,prior:Evidence){
 const input=estimateAtCurrentCost(cost,prior),tax=prior.input.tax;
 return {recalculation:{input,...(!input&&tax?{tax:{basis:tax.basis,rate:tax.rate}}:{})}};
}

export async function readPricingProposal(db:Pick<PoolClient,'query'>,
 quote:{quote_id:string;version:number;confirmed_version?:number|null},cost:string|null,draft:Draft|undefined){
 if(draft?.quote_version===quote.version)return {};
 const version=quote.confirmed_version;
 if(draft&&(!version||draft.quote_version>version)){
  const parsed=QuotationPricingInputSchema.safeParse(draft.pricing.input);
  return parsed.success?proposedPricing(cost,{input:parsed.data,cost:draft.pricing.cost??null}):{recalculation:{input:null}};
 }
 if(!version||version>=quote.version)return {};
 const {rows:[row]}=await db.query(`SELECT confirmation,to_jsonb(v)->'workbench_pricing' AS pricing
   FROM digital_quotation_versions v WHERE quote_id=$1 AND version=$2`,[quote.quote_id,version]);
 const snapshot=QuotationConfirmedPricingSnapshotSchema.safeParse(row?.pricing);
 const pending={recalculation:{input:null}};
 if(!snapshot.success||snapshot.data.quoteVersion!==version||snapshot.data.status!=='calculated')return pending;
 const prior=snapshot.data,record=row.confirmation;
 const basis=prior.input.tax?.basis??'excludes_tax';
 const proof=calculateQuotationPricing(prior.cost,prior.input);
 const selected=basis==='includes_tax'?proof.grossUnitPrice:proof.customerUnitPrice;
 if(record?.amountScope!=='per_piece'||record.taxBasis!==basis||!validAmount(record.customerConfirmedTotal)
   ||!selected||quotationExact(record.customerConfirmedTotal)!==quotationExact(selected)
   ||!proof.customerUnitPrice||quotationExact(proof.customerUnitPrice)!==quotationExact(prior.customerUnitPrice))return pending;
 return proposedPricing(cost,prior);
}

import {quotationExact,type QuotationPricingInput} from '@dx-rework/contracts/digital-quotation';

export type PriceDraft={customerUnitPrice?:string|null;input:QuotationPricingInput;grossUnitPrice?:string|null};

// A new internal costing can change the margin without changing the customer's offer.
export function sameCustomerOffer(draft:PriceDraft|null,net:string,tax:NonNullable<QuotationPricingInput['tax']>,gross?:string|null){
 return !draft||!!draft.customerUnitPrice&&quotationExact(draft.customerUnitPrice)===quotationExact(net)&&
  draft.input.tax?.basis===tax.basis&&draft.input.tax?.rate===tax.rate&&draft.grossUnitPrice===gross;
}

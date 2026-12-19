import {expect,it} from 'vitest';
import {calculateQuotationPricing,type QuotationPricingInput} from '@dx-rework/contracts/digital-quotation';
import {estimateAtCurrentCost} from '../../apps/api/src/production-platform/quotation-pricing-recalculation.js';

const tax={rate:'13',basis:'includes_tax'} as const;
const net={field:'customerUnitPrice',value:'50',tax} as const;
const inputs:QuotationPricingInput[]=[net,{field:'multiplier',value:'125',tax},
 {field:'customerUnitPrice',value:'56.50',tax:{...tax,grossInput:true}}];
it.each(inputs)('recalculates the two prices once from the original cost and $field $value',input=>{
 const proposal=estimateAtCurrentCost('45',{cost:'40',input})!;
 expect(calculateQuotationPricing('45',proposal)).toMatchObject({customerUnitPrice:'56.25',grossUnitPrice:'63.56'});
 expect(estimateAtCurrentCost('40.00',{cost:'40',input})).toEqual(input);
});
it('does not round an intermediate ratio or adopt a displayed multiplier',()=>{
 const result=estimateAtCurrentCost('1500',{cost:'30',input:net})!;
 expect(result.value).toBe('2500');
 expect(calculateQuotationPricing('1500',result)).toMatchObject({grossUnitPrice:'2825'});
 expect(estimateAtCurrentCost('0.01',{cost:'2',input:{...net,value:'1'}})?.value).toBe('0.01');
});
it('leaves incomplete, invalid and oversized historical amounts for an explicit review',()=>{
 for(const cost of [null,'0','-1','invalid'])expect(estimateAtCurrentCost('45',{cost,input:net})).toBeNull();
 for(const cost of [null,'0','9999999999'])expect(estimateAtCurrentCost(cost,{cost:'1',input:net})).toBeNull();
 expect(estimateAtCurrentCost('45',{cost:'40',input:{...net,tax:{...tax,rate:''}}})).toBeNull();
 expect(estimateAtCurrentCost('45',{cost:'40',input:{...net,value:'50.001'}})).toBeNull();
});

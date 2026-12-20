import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {BudgetDocumentSchema,calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {calculateQuotationUnitCost,compareQuotationBudget,type QuotationConfirmation} from '@dx-rework/contracts/digital-quotation';
const first={lineId:randomUUID(),poNumber:'TEST-01',color:'黑',quantity:40,unitPrice:'2'};
const blue={...first,lineId:randomUUID(),poNumber:'TEST-02',color:'蓝',quantity:60,unitPrice:'3'};
const wash={rowId:randomUUID(),section:'外发工序' as const,category:'工艺',name:'外洗',specification:'',unit:'件',supplier:'',consumption:'1',unitPrice:'2'};
const order=(items=[first,blue]):BudgetDocument=>({fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',
 rows:[{...wash,rowId:randomUUID(),name:'IE',unitPrice:'40'},{...wash,poPrices:items}],freight:'0',cm:'0',salePrice:'50',
 outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]});
const confirm=(amount:string)=>({customerConfirmedTotal:amount,amountScope:'per_piece',quantity:null,taxBasis:'excludes_tax'} as QuotationConfirmation);
it('V08 and V09 count an approved PO amount once and replace only the revised colour',()=>{
 const doc=order();
 expect(calculateBudget(doc)).toMatchObject({orderCost:'4260',cost:'42.6',profit:'7.4'});
 expect(calculateQuotationUnitCost(doc)).toBe('42.6');
 expect(calculateBudget(order([first,{...blue,unitPrice:'2'}]))).toMatchObject({orderCost:'4200',cost:'42'});
 expect(calculateBudget(order([first,{...blue,unitPrice:'3.50'}]))).toMatchObject({orderCost:'4290',cost:'42.9'});
 expect(BudgetDocumentSchema.safeParse(order([first,first])).success).toBe(false);
 expect(BudgetDocumentSchema.safeParse({...doc,rows:[...doc.rows,{...wash,rowId:randomUUID()}]}).success).toBe(false);
 expect(BudgetDocumentSchema.safeParse(order([first,{...blue,unitPrice:'3.555'}])).success).toBe(false);
 expect(compareQuotationBudget(doc,confirm('50'),99).state).toBe('incomparable');
});
it('V10–V12 compares the exact total before display rounding and rejects missing tax and obsolete order quantities',()=>{
 const doc=order([{...first,quantity:1,unitPrice:'10'},{...blue,quantity:2,unitPrice:'0'}]);
 doc.rows=doc.rows.slice(1);doc.rows[0]!.unitPrice='10';
 const total={...confirm('10'),amountScope:'order_total' as const,quantity:3};
 expect(calculateBudget(doc)).toMatchObject({orderCost:'10'});
 expect(compareQuotationBudget(doc,total,3)).toMatchObject({state:'within_limit',budgetComparableTotal:'10'});
 expect(compareQuotationBudget(doc,{...total,customerConfirmedTotal:'9.999999'},3).state).toBe('exceeds');
 expect(compareQuotationBudget(doc,total,4).state).toBe('incomparable');
 expect(compareQuotationBudget(doc,{...confirm('56.5'),taxBasis:'includes_tax'},3).state).toBe('incomparable');
 const plain=order();plain.rows=[{...wash,unitPrice:'20',consumption:'1.5002'}];plain.freight='10';plain.cm='10';
 expect(compareQuotationBudget(plain,confirm('50'),100).state).toBe('exceeds');
 plain.rows[0]!.consumption='1.5';
 expect(compareQuotationBudget(plain,confirm('50'),100).state).toBe('within_limit');
});

import {spawnSync} from 'node:child_process';
import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {BudgetDocumentSchema,calculateBudget,budgetDisplayAmount} from '@dx-rework/contracts/digital-budget';
import {reviewAmounts} from '../../apps/api/src/production-platform/cost-snapshot.js';
import {canReview} from '../../apps/api/src/production-platform/cost-review.js';
import {financeNavigationEntries} from '../../apps/web/src/finance-access.js';

function sheet(unitPrice:string){
 const row={rowId:randomUUID(),section:'主料',category:'主布',name:'TEST 原料',specification:'',unit:'米',supplier:'TEST',unitPrice,consumption:'1'};
 return BudgetDocumentSchema.parse({fabricType:'',productCategory:'',monthSeries:'',date:'2026-12-24',currency:'人民币',rows:[row],freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]});
}
it('04-04 退回仅调损耗后，正式订单及纯开发均按客户未税价和最新成本计算利润',()=>{
 expect(reviewAmounts(sheet('39.95'),100,'57')).toMatchObject({cost:'39.95',orderCost:'3995',profit:'17.05'});
 expect(reviewAmounts(sheet('29.70'),null,'56')).toMatchObject({cost:'29.7',orderCost:null,profit:'26.3'});
});
it('04-06 核价只与未税 56 比较，含税 63.28 不抬高上限',()=>{
 for(const n of [null,100]){
  for(const cost of ['55.99','56'])expect(reviewAmounts(sheet(cost),n,'56').cost).toBe(cost);
  expect(()=>reviewAmounts(sheet('56.01'),n,'56')).toThrow('未税');
 }
});
it('04-07 总额 5600.01 即使显示均价 56.00 仍超额',()=>{
 const doc=sheet('56');
 doc.rows.push({...doc.rows[0]!,rowId:randomUUID(),name:'TEST 黑配布',unitPrice:'0.01',
  productionScope:{total:100,lines:[{lineId:randomUUID(),color:'黑',poNumber:'P1',quantity:1}]}});
 const totals=calculateBudget(doc);
 expect(totals.orderCost).toBe('5600.01');
 expect(budgetDisplayAmount(totals.cost)).toBe('56.00');
 expect(()=>reviewAmounts(doc,100,'56')).toThrow('未税');
 expect(()=>reviewAmounts(doc,null,'56')).toThrow('分色');
});
it('04-09 成本核价与工资、只读及通用导出权限独立',()=>{
 for(const role of ['warehouse_receiver','finance_read','wage_month_close_accountant','factory_payables','finance_director']){
  for(const grant of [true,false]){
   const caps=['wage:view','wage:export','business:export',...(grant?['cost_sheet:review']:[])];
   const allowed=grant&&role==='finance_director';
   expect(canReview({actorId:'a',actorRoles:[role],authorizationCapabilities:caps,authorizationCapability:'cost_sheet:review',requestId:'r'})).toBe(allowed);
   expect(financeNavigationEntries({id:'a',businessRoles:[role],capabilities:caps,displayName:'TEST'}).some(e=>e.href==='/ui/finance/cost-reviews')).toBe(allowed);
  }
 }
});

it('04-05 核价输出从独立 Node 入口加载，不依赖预先加载物料目录',()=>{
 const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',
  'import {costLayout,QuotationDecimalSchema} from "./packages/contracts/src/digital-quotation.ts"; import assert from "node:assert/strict"; assert.equal(typeof costLayout,"function"); assert.equal(QuotationDecimalSchema.parse("0.35"),"0.35")'
 ],{encoding:'utf8'});
 expect(result.status,result.stderr).toBe(0);
});

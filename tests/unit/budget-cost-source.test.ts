import {randomUUID} from 'node:crypto';
import {it,expect} from 'vitest';
import {calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {costSourceIssue,refreshCostRows} from '../../apps/api/src/production-platform/budget-cost-source.js';

const ie={rowId:randomUUID(),section:'外发工序' as const,category:'IE加工',name:'IE加工单价',unitPrice:'10',specification:'',unit:'件',supplier:'',consumption:'1'};
const cloth={...ie,rowId:randomUUID(),section:'主料' as const,name:'棉布',category:'主布',unit:'米',consumption:'2',unitPrice:'18'};
const source:BudgetDocument={rows:[cloth,ie],fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',
 freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'10',imageAttachmentIds:[]};
it('S04 V14 adds the adopted embossing exactly once, preserves independent fees and removes only retired costs',()=>{
 const press={...ie,rowId:randomUUID(),category:'工艺',name:'压花',unitPrice:'11'};
 const current={...source,rows:[...source.rows,press]};
 const old={...source,imageAttachmentIds:[randomUUID()],freight:'1'};
 const next=refreshCostRows(old,source,current,'10')!;
 expect(costSourceIssue(next,current)).toBeNull();
 expect(calculateBudget(old).cost).toBe('47');
 expect(calculateBudget(next).cost).toBe('58');
 expect((BigInt(calculateBudget(next).cost)-BigInt(calculateBudget(old).cost))*100n).toBe(1100n);
 expect(refreshCostRows(next,current,current,'10')).toEqual(next);
 expect(refreshCostRows(next,current,source,'10')).toEqual(old);
});
it('S04 V15 rejects a missing source, unit, consumption, substituted supplier or re-keyed copy',()=>{
 for(const rows of [[ie],[{...cloth,unit:''},ie],[{...cloth,consumption:'0'},ie],[{...cloth,supplier:'替代供应商'},ie],
  [cloth,ie,{...cloth,rowId:randomUUID(),unitPrice:'1'}]]){
  expect(costSourceIssue({...source,rows},source)).toContain('棉布');
 }
});
it('S04 V16 distinguishes an independent service at the IE price from a second charge for the same work',()=>{
 const extra={...ie,rowId:randomUUID(),category:'工艺',name:'独立绣花'};
 expect(costSourceIssue({...source,rows:[...source.rows,extra]},source)).toBeNull();
 expect(costSourceIssue({...source,cm:'10'},source)).toContain('CM');
 expect(costSourceIssue({...source,rows:[...source.rows,{...extra,name:'ＩＥ 加工单价'}]},source)).toContain('重复');
});

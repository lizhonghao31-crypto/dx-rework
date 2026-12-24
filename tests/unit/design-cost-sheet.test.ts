import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {budgetDisplayAmount as money,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import {DesignCostsSchema,type DesignCostSheet,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {costDraft,projectDesignCosts} from '../../apps/web/src/design-cost-sheet.js';

const black={lineId:randomUUID(),poNumber:'B',color:'黑',quantity:40};
const blue={lineId:randomUUID(),poNumber:'L',color:'蓝',quantity:60};
const onlyBlack={total:100,lines:[black]};
const source:DesignCostSheet={pieces:100,roundNumber:1,expectedDocumentVersion:2,materials:{},loss:'0.70',
 fees:['缝纫线','运输费','纸箱','装箱','裁剪'].map((name,i)=>({name,unitPrice:i===4?'1':'0.30'}))};
const row=(name:string,consumption:string,unitPrice:string,section:BudgetRow['section']='主料'):BudgetRow=>({
 rowId:randomUUID(),name,section,category:name,consumption,unitPrice,unit:'米',supplier:'',specification:'',
});
const base=[row('主布','0.84','12.50'),row('配布','0.3','3.6'),row('纽扣','2','0.90','辅料'),row('吊牌','1','0.66','辅料'),
 row('车缝','1','15.50','外发工序'),row('尾部','1','1','外发工序'),row('压胶','1','5','外发工序')];
function project(rows:BudgetRow[],s=source){
 const sheet={document:{rows},version:3} as QuotationSheet;
 return projectDesignCosts(sheet,s,costDraft(sheet,s));
}
describe('B3 核价明细与整单金额',()=>{
 it('限定黑色 40 件的配布，洗水分别按两色计入',()=>{
  expect(project(base).total?.orderCost).toBe('3844');
  const fabric={...row('黑色配布','0.20','5'),productionScope:onlyBlack};
  const partial=project([...base,fabric]);
  expect(partial.total?.rows.find(r=>r.rowId===fabric.rowId)?.orderAmount).toBe('40');
  expect(partial.total?.orderCost).toBe('3884');
  const wash={...row('洗水','1','2.6','外发工序'),poPrices:[{...black,unitPrice:'2'},{...blue,unitPrice:'3'}]};
  const full=project([...base,fabric,wash]);
  expect(full.total?.rows.find(r=>r.rowId===wash.rowId)?.orderAmount).toBe('260');
  expect(full.total).toMatchObject({orderCost:'4144',cost:'41.44',pieces:100});
 });
 it('纸箱只算一次，未填不能当成零，禁止重复和替代岗位价格',()=>{
  expect(project([...base,row(' 纸 箱 ','1','0.30','辅料')]).total?.orderCost).toBe('3844');
  expect(project([...base,row('新布','','12.8')]).total).toBeNull();
  for(const name of ['车缝','尾部','压胶','ＩＥ','纸 箱']){
   expect(DesignCostsSchema.safeParse({...costDraft({version:1} as QuotationSheet,source),
    fees:[...source.fees,{name,unitPrice:'1'}]}).success).toBe(false);
  }
 });
 it('换算和明细只在最终显示时取整',()=>{
  const blank={...source,fees:[],loss:null};
  const units={purchase:'码',stock:'米',usage:'米'};
  const a=project([{...row('粘衬','0.20','1.90'),unit:'码',unitBasis:units}],blank).total!;
  expect(money(a.cost)).toBe('0.42');
  expect(money(a.orderCost!)).toBe('41.56');
  expect(materialRequirement(units,'0.20','100','1.90')).toMatchObject({stock:'20',cost:'41.56'});
  const b=project([row('主料','0.84','12.80')],blank).total!;
  expect(b.cost).toBe('10.752');expect(money(b.cost)).toBe('10.75');expect(b.orderCost).toBe('1075.2');
 });
});

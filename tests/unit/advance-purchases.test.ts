import {describe,expect,it} from 'vitest';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {AdvanceApplicationSchema,type PurchasePlan} from '@dx-rework/contracts/production-readiness';
import {materialDemand,moneyTotal,purchaseAmount,purchaseItem,verifyPurchase} from '../../apps/api/src/production-platform/purchase-plan.js';

const lines=[{lineId:'black',quantity:40,color:'黑'},{lineId:'blue',quantity:60,color:'蓝'}];
const fabric={unit:'米',unitPrice:'12.80',consumption:'0.84'};
const source={materialId:'a',category:'主布',name:'棉布',color:'蓝',supplierReference:{supplierId:'s1',version:1},
 supplier:'布行',unitPrice:'12.80',pricingUnit:'米',quantityUnit:'米',specification:'40支'} as DevelopmentMaterial;
const row=(quantity:number,lineId:string|null=null)=>({quantity,name:source.name,unit:'米',lineId,materialId:'a'});
const item=purchaseItem(source,true);
const approval:PurchasePlan={basis:'test',mode:'advance',review:null,total:'384',remainingCost:'384',requests:[],
 rows:[{...item,requested:'30',remaining:'30',invested:'0',amount:'384',lines:[]}]};

describe('B5-A 预投料和正式采购共用原采购事实',()=>{
 it('05-08 价格、规格、供应商编号和版本属于审批依据，不能串用',()=>{
  for(const change of [{unitPrice:'12.81'},{specification:'60支'},{supplierReference:{supplierId:'s2',version:1}},
    {supplierReference:{supplierId:'s1',version:2}}]){
   expect(purchaseItem({...source,...change} as DevelopmentMaterial,true).identity).not.toBe(item.identity);
  }
  expect(purchaseItem({...source,unitPrice:'12.8'},true).identity).toBe(item.identity);
  expect(purchaseItem(source,false).issue).toBeTruthy();
  expect(purchaseItem({...source,unitPrice:''},true).issue).toBeTruthy();
  expect(AdvanceApplicationSchema.safeParse({basis:'a'.repeat(64),rows:[{materialId:'d5aa24ae-648c-45af-b7ea-51c42e525dd2',quantity:'30',price:'1'}],reason:'备料'}).success).toBe(false);
 });
 it('05-08 数量按累计核准，单位、上限和超精度不能绕过',()=>{
  expect(verifyPurchase(approval,[row(10)],[row(10)])).toBe(false);
  expect(verifyPurchase(approval,[row(20)],[row(30)])).toBe(true);
  expect(()=>verifyPurchase(approval,[row(20)],[row(40)])).toThrow(/超出/);
  expect(()=>verifyPurchase(approval,[{...row(20),unit:'码'}],[row(20)])).toThrow(/单位/);
  expect(()=>verifyPurchase(approval,[row(1.0000001)],[row(1.0000001)])).toThrow(/六位/);
 });
 it('05-10 同一笔预投30只抵一次。按 PO 单独采购时黑色多买不能冲蓝色',()=>{
  expect(materialDemand(fabric,lines,[row(30)])).toMatchObject({amount:'1075.2',requested:'84',remaining:'54',
   lines:[{quantity:'33.6',remaining:'3.6'},{quantity:'50.4',remaining:'50.4'}]});
  expect(materialDemand(fabric,lines,[row(40,'black')])).toMatchObject({purchaseScope:'po',remaining:'50.4'});
  expect(materialDemand(fabric,lines,[row(30)]).purchaseScope).toBe('shared');
  expect(materialDemand(fabric,lines,[]).purchaseScope).toBeUndefined();
  expect(materialDemand({...fabric,unitPrice:'5',consumption:'0.2'},lines.slice(0,1),[])).toMatchObject({amount:'40',requested:'8'});
 });
 it('05-10 按米核价按码买，填余量可直接登记，补齐后不留尾差',()=>{
  const yards={...fabric,unit:'码',unitBasis:{purchase:'码',stock:'米',usage:'米'}};
  const plan=materialDemand(yards,lines,[]);
  expect(plan).toMatchObject({requested:'91.863518',remaining:'91.863518',amount:'1175.85'});
  const purchase={...row(Number(plan.remaining)),unit:'码'};
  const formal:PurchasePlan={...approval,mode:'formal',rows:[{...item,...plan,unit:'码'}]};
  expect(verifyPurchase(formal,[purchase],[purchase])).toBe(true);
  expect(materialDemand(yards,lines,[purchase])).toMatchObject({remaining:'0',amount:plan.amount});
  const partial=materialDemand(yards,lines,[{...purchase,quantity:91.863517}]);
  expect(partial.remaining).toBe('0.000001');
  const separate=plan.lines.map(line=>({...purchase,quantity:Number(line.remaining),lineId:line.lineId}));
  expect(verifyPurchase(formal,separate,separate)).toBe(true);
  expect(materialDemand(yards,lines,separate).remaining).toBe('0');
 });
 it('05-10 同款400粒按当前供应商的包装口径，金额按分计算',()=>{
  const pack=(size:string)=>materialDemand({unit:'包',unitPrice:'10',consumption:'4',
   unitBasis:{purchase:'包',stock:'粒',usage:'粒',stockPerPurchase:size}},lines,[]);
  expect(pack('100')).toMatchObject({requested:'4',amount:'40'});
  expect(pack('80')).toMatchObject({requested:'5',amount:'50'});
  expect(moneyTotal([purchaseAmount('30','12.80'),purchaseAmount('0.15','0.10')])).toBe('384.02');
 });
});

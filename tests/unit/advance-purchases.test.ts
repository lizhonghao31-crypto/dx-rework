import {describe,expect,it} from 'vitest';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {AdvanceApplicationSchema,type PurchasePlan} from '@dx-rework/contracts/production-readiness';
import {advanceScope,materialDemand,moneyTotal,purchaseAmount,purchaseItem,verifyPurchase} from '../../apps/api/src/production-platform/purchase-plan.js';

const lines=[{lineId:'black',quantity:40,color:'黑'},{lineId:'blue',quantity:60,color:'蓝'}];
const fabric={unit:'米',unitPrice:'12.80',consumption:'0.84'};
const source={materialId:'a',category:'主布',name:'棉布',color:'蓝',supplierReference:{supplierId:'s1',version:1},
 supplier:'布行',unitPrice:'12.80',pricingUnit:'米',quantityUnit:'米',specification:'40支'} as DevelopmentMaterial;
const row=(quantity:number,lineId:string|null=null)=>({quantity,name:source.name,unit:'米',lineId,materialId:'a'});
const item=purchaseItem(source,true);
const approval:PurchasePlan={basis:'test',mode:'advance',review:null,total:'384',remainingCost:'384',requests:[],
 rows:[{...item,requested:'30',remaining:'30',invested:'0',amount:'384',lines:[]}]};

describe('B5-A 预投料和正式采购共用原采购事实',()=>{
 it('009 预投只允许交接指定的 PO，多个适用 PO 也不重复分配财务额度',()=>{
  const blue=advanceScope({garmentColor:'蓝'},lines,[]);
  expect(blue).toEqual({advanceLineIds:['blue']});
  const plan:PurchasePlan={...approval,rows:[{...approval.rows[0]!,...blue}]};
  expect(verifyPurchase(plan,[row(6,'blue')],[row(6,'blue')])).toBe(false);
  expect(verifyPurchase(plan,[row(24,'blue')],[row(30,'blue')])).toBe(true);
  for(const id of [null,'black'])expect(()=>verifyPurchase(plan,[row(6,id)],[row(6,id)])).toThrow(/PO/);
  const other={lineId:'other',quantity:20,color:'蓝'};
  const range=advanceScope({productionLineIds:['blue','other']},[...lines,other],[]);
  expect(range.advanceLineIds).toEqual(['blue','other']);
  const split={...approval,rows:[{...approval.rows[0]!,...range}]};
  expect(verifyPurchase(split,[row(6,'other')],[row(24,'blue'),row(6,'other')])).toBe(true);
  expect(()=>verifyPurchase(split,[row(7,'other')],[row(24,'blue'),row(7,'other')])).toThrow(/超出/);
  expect(advanceScope({productionLineIds:['gone']},lines,[]).issue).toBeTruthy();
  expect(advanceScope({garmentColor:'绿'},lines,[]).issue).toBeTruthy();
  expect(advanceScope({garmentColor:'蓝'},[],[])).toEqual({});
  expect(advanceScope({},lines,[row(6)])).toEqual({});
  expect(()=>verifyPurchase(approval,[row(1,'blue')],[row(1,'blue')])).toThrow(/PO/);
 });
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
 it('实收与真实在途合并抵用，共享只算一次，少投多收不改采购金额',()=>{
  const actual=[row(67.2)];
  const coverage=(quantity:string)=>materialDemand(fabric,lines,actual,[{lineId:null,quantity}]);
  expect(coverage('60')).toMatchObject({remaining:'16.8',lines:[{remaining:'0'},{remaining:'16.8'}]});
  expect(coverage('70')).toMatchObject({remaining:'14'});
  const sufficient=coverage('84');
  expect(sufficient).toMatchObject({remaining:'0',requested:'84',amount:'1075.2',invested:'67.2'});
  const formal:PurchasePlan={...approval,mode:'formal',rows:[{...item,...sufficient}]};
  expect(verifyPurchase(formal,[],actual,actual)).toBe(true);
  expect(verifyPurchase(formal,[],[],actual)).toBe(false);
  expect(materialDemand(fabric,lines,[],[{lineId:null,quantity:'84'}]).remaining).toBe('84');
 });
 it('同料黑 PO 超收不抵蓝 PO，按蓝 PO 原缺口实投后原范围齐备',()=>{
  const initial=[row(20,'black'),row(10,'blue')];
  const demand=materialDemand(fabric,lines,initial,[{lineId:'black',quantity:'60'},{lineId:'blue',quantity:'8'}]);
  expect(demand).toMatchObject({remaining:'40.4',invested:'30',lines:[{remaining:'0'},{remaining:'40.4'}]});
  const formal:PurchasePlan={...approval,mode:'formal',rows:[{...item,...demand}]};
  expect(verifyPurchase(formal,[],initial,initial)).toBe(false);
  expect(verifyPurchase(formal,[row(40.4,'blue')],[initial[0]!,row(50.4,'blue')],initial)).toBe(true);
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

import {it,expect} from 'vitest';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {sameCostInputs,sameFabricUsages} from '../../apps/api/src/production-platform/final-cost-lock.js';

it('核价锁定核对实际物料与工艺依据，尺寸、交样及实收到料独立办理',()=>{
 const doc=initialDevelopmentDocument();
 const main={...doc.materials[0]!,materialId:'main',category:'主布' as const,name:'棉布',unitPrice:'12.50',
  pricingUnit:'米',quantityUnit:'米',supplier:'布厂',supplierReference:{supplierId:'vendor',version:1}};
 const trim={...main,materialId:'trim',category:'辅料' as const,name:'纽扣',designerUsage:'4',unitPrice:'0.35',pricingUnit:'粒',quantityUnit:'粒'};
 doc.materials=[main,trim];
 const altered=structuredClone(doc);
 altered.materials[0]!.available=!main.available;
 altered.materials[0]!.quantity='120';
 altered.sampleSize='L';
 altered.measurements=[{name:'胸围',values:['51']}];
 altered.returnDate='2027-01-05';
 expect(sameCostInputs(doc,altered)).toBe(true);
 for(const materials of [[main],[main,trim,{...trim,materialId:'added'}],[main,{...trim,designerUsage:'5'}],
  [{...main,supplierReference:{supplierId:'vendor',version:2}},trim],[{...main,supplier:'乙'},trim],
  [main,{...trim,garmentColor:'蓝'}],[main,{...trim,unitPrice:'0.36'}],[main,{...trim,pricingUnit:'个'}]]){
  expect(sameCostInputs(doc,{...altered,materials})).toBe(false);
 }
 expect(sameCostInputs(doc,{...doc,craft:'印花'})).toBe(false);
 expect(sameCostInputs(doc,{...doc,washing:'外洗'})).toBe(false);
 expect(sameCostInputs(doc,{...doc,bondingPrice:true})).toBe(false);
});

it('复版只沿用相同面料、单位及精确单件用量，不按显示精度比较',()=>{
 const a={materialId:'a',unit:'米',consumption:'0.8400'},b={materialId:'b',unit:'码',consumption:'0.2'};
 expect(sameFabricUsages([a,b],[b,{...a,consumption:'0.84'}])).toBe(true);
 for(const changed of [[a],[a,a],[a,b,a],[a,{...b,unit:'米'}],[{...a,consumption:'0.840001'},b]]){
  expect(sameFabricUsages([a,b],changed)).toBe(false);
 }
});

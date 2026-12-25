import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {developmentMaterialLineTotal,creationOrderIssues,developmentCreationBasicsIssues,developmentPreparationQuantityIssues,projectDevelopmentSewingRows} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {emptyWorkbenchDevelopmentSheet} from '../../apps/web/src/workbench-development-sheet-fields.js';

describe('workbench creation data rules',()=>{
 it('requires real names only for current submission and does not invent brand or style',()=>{
  expect(developmentCreationBasicsIssues({workbenchSheet:emptyWorkbenchDevelopmentSheet()}).map(issue=>issue.field)).toEqual(['styleName']);
  expect(developmentCreationBasicsIssues({workbenchSheet:{...emptyWorkbenchDevelopmentSheet(),styleName:'开衫',brand:''}})).toEqual([]);
 });
 it('skips an empty fixed-meter placeholder and validates real physical quantities without treating them as receipts',()=>{
  const document=initialDevelopmentDocument(),seed=document.materials[0]!;
  const meters={...seed,materialId:randomUUID(),quantityUnit:'米',pricingUnit:'米'};
  expect(developmentPreparationQuantityIssues({materials:[meters]},true)).toEqual([]);
  const chosen={...meters,name:'测试布料',quantity:'520 米'};
  expect(developmentPreparationQuantityIssues({materials:[chosen]},true)).toEqual([]);
  expect(developmentPreparationQuantityIssues({materials:[{...chosen,quantity:'520箱'}]},true).map(issue=>issue.field)).toEqual(['quantityUnit']);
  expect(developmentPreparationQuantityIssues({materials:[{...chosen,quantity:''}]},false)).toEqual([]);
  expect(developmentPreparationQuantityIssues({materials:[{...chosen,quantity:''}]},true).map(issue=>issue.field)).toEqual(['quantity']);
  const auxiliary={...chosen,category:'辅料' as const,label:'辅料',quantity:'12',quantityUnit:'',pricingUnit:''};
  expect(developmentPreparationQuantityIssues({materials:[auxiliary]},true).map(issue=>issue.field)).toEqual(['quantityUnit']);
  expect(developmentPreparationQuantityIssues({materials:[{...auxiliary,quantityUnit:'个'}]},true)).toEqual([]);
 });
 it('keeps button counts independent of tag counts and rejects incompatible units without converting old text',()=>{
  const button={...initialDevelopmentDocument().materials[0]!,category:'辅料' as const,label:'纽扣',name:'纽扣',color:'蓝',
   quantity:'12',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35'};
  const tag={...button,materialId:randomUUID(),label:'挂牌',name:'挂牌',quantity:'3',quantityUnit:'个',pricingUnit:'个',unitPrice:'0.8'};
  expect(developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[button,tag]},true)).toEqual([]);
  expect([button,tag].map(developmentMaterialLineTotal)).toEqual(['4.2','2.4']);
  for(const unit of ['个','米','条','箱','粒']){
   const legacy={...button,quantity:'12 '+unit,quantityUnit:'',pricingUnit:unit};
   expect(developmentPreparationQuantityIssues({materials:[legacy]},true)).toEqual([]);
   expect(developmentMaterialLineTotal(legacy)).toBe('4.2');
  }
  const byPack={...button,quantityUnit:'包',pricingUnit:'包'};
  expect(developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[byPack]},true)).toEqual([]);
  expect(developmentMaterialLineTotal(byPack)).toBe('4.2');
  for(const patch of [{quantity:'12个'},{pricingUnit:'个'},{quantityUnit:'包',pricingUnit:'粒'},{quantityUnit:'未知',pricingUnit:'未知'}]){
   const row={...button,...patch};
   expect(developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[row]},true).map(i=>i.field)).toContain('quantityUnit');
  }
  expect(developmentPreparationQuantityIssues({materials:[{...button,quantity:'-1'}]},true).map(i=>i.field)).toEqual(['quantity']);
  expect(developmentMaterialLineTotal({...button,pricingUnit:'个'})).toBeNull();
  expect(developmentPreparationQuantityIssues({materials:[{...button,category:'主布'}]},true).map(i=>i.field)).toContain('quantityUnit');
 });
 it('requires each chosen material and all four sales fields at release while accepting a genuine zero price and false color decision',()=>{
  const seed=initialDevelopmentDocument().materials[0]!;
  const order={productGroup:'女童' as const,salesYear:2027,salesSeries:'P09' as const,requiresColorMatching:false};
  expect(creationOrderIssues(order)).toEqual([]);
  for(const field of Object.keys(order))expect(creationOrderIssues({...order,[field]:undefined}).map(issue=>issue.id)).toEqual(['development-create-'+field]);
  for(const category of ['主布','配布','辅料'] as const){
   const row={...seed,category,name:'TEST',quantity:'100',color:'银色',quantityUnit:category==='辅料'?'条':'米',unitPrice:'0',pricingUnit:category==='辅料'?'条':'米'};
   const issues=(patch:Partial<typeof row>)=>developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[{...row,...patch}]},false);
   expect(issues({})).toEqual([]);
   // The current designer supplies the material, not a purchase total. A supplied
   // quantity must still be valid, and legacy required-total documents stay strict.
   expect(issues({quantity:''})).toEqual([]);
   expect(developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[{...row,quantity:''}]},true)).toEqual([]);
   expect(developmentPreparationQuantityIssues({materials:[{...row,quantity:''}]},true).map(issue=>issue.field)).toContain('quantity');
   for(const quantity of ['-1','0','abc'])expect(issues({quantity}).map(issue=>issue.field)).toContain('quantity');
   for(const field of ['name','color','unitPrice'] as const)expect(issues({quantity:'',[field]:''}).map(issue=>issue.field)).toContain(field);
   expect(issues({pricingUnit:'箱'}).map(issue=>issue.field)).toContain('quantityUnit');
  }
  expect(developmentPreparationQuantityIssues({materialUsageSource:'published_pattern',materials:[seed]},true)).toEqual([]);
 });
 it('derives total and each size exactly once across colors and keeps existing technical data',()=>{
  const document=initialDevelopmentDocument();
  const row=(color:string,size:string,quantity:number)=>({rowId:randomUUID(),color,size,quantity});
  const sewingRows=[row('黑色','M',2),row('蓝色','M',3),row('黑色','S',4)];
  const input={...document,unit:'inch' as const,sampleSize:'S',sizes:['L','M'],measurements:[{name:'胸围',values:['20','21']}],
   workbenchSheet:{...emptyWorkbenchDevelopmentSheet(),sewingRows}};
  expect(projectDevelopmentSewingRows(input)).toMatchObject({issues:[],document:{unit:'inch',sampleSize:'S',
   sizes:['L','M','S'],measurements:[{name:'胸围',values:['20','21','']}],quantity:9,sizeQuantities:[0,5,4]}});
  expect(projectDevelopmentSewingRows({...input,workbenchSheet:{...input.workbenchSheet,sewingRows:[...sewingRows,row('黑色','M',1)]}}).issues)
   .toEqual([expect.objectContaining({field:'size',message:'该颜色和尺码已有一条制作行'})]);
 });
});

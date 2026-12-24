import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {fabricUnits,accessoryUnits,UnitBasisSchema,materialRequirement,MaterialProfileSchema,catalogPrice} from '@dx-rework/contracts/auxiliary-catalog';
import {missingMaterialConversion,type DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {materialAfterSupplierEdit} from '../../apps/web/src/workbench-material-amount.js';
import {validateDevelopmentMaterialSuppliers} from '../../apps/api/src/production-platform/development-material-suppliers.js';
import {calculateBudget,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {demandForWarehouseReceipt} from '../../apps/api/src/production-platform/warehouse-instruction-demand.js';
import type {WarehouseReceiptBasis} from '../../apps/api/src/production-platform/warehouse-material-balance.js';

const units={purchase:'包',stock:'粒',usage:'粒',stockPerPurchase:'100'};
describe('B1 物料计价、库存与单件用量',()=>{
 const button={materialId:randomUUID(),category:'辅料',auxiliaryKind:'普通辅料',name:'TEST 纽扣',specification:'12mm',supplier:'A',designerUsage:'4',
  auxiliaryCatalog:{id:randomUUID(),version:1,usageUnit:'粒'},unitPrice:'35',unitBasis:units,quantityUnit:'包',pricingUnit:'包'} as DevelopmentMaterial;
 it('换资料库物料时，粒不能沿用为米，同单位仍保留本单单件用量',()=>{
  const ref={id:randomUUID(),version:1};
  const tape={auxiliaryCatalog:ref,name:'TEST 带子',unitBasis:{purchase:'米',stock:'米',usage:'米'},quantityUnit:'米',pricingUnit:'米',unitPrice:'1.2'};
  expect(materialAfterSupplierEdit(button,tape)).not.toHaveProperty('designerUsage');
  const missing={...button,unitBasis:undefined};
  expect(materialAfterSupplierEdit(missing,tape)).not.toHaveProperty('designerUsage');
  expect(materialAfterSupplierEdit(button,{auxiliaryCatalog:{...ref,usageUnit:'粒'},unitBasis:{...units,stockPerPurchase:'80'}}))
   .toMatchObject({designerUsage:'4',unitBasis:{stockPerPurchase:'80'}});
 });
 it('补料更改辅料种类，原目录及换算同时失效，重填价格不带旧依据',()=>{
  const next=materialAfterSupplierEdit(button,{auxiliaryKind:'拉链'});
  const edited=materialAfterSupplierEdit(next,{unitPrice:'1.5'});
  expect(edited).not.toHaveProperty('unitBasis');
  expect(edited).not.toHaveProperty('auxiliaryCatalog');
  expect(edited).not.toHaveProperty('designerUsage');
  expect(edited.unitPrice).toBe('1.5');
  expect(materialAfterSupplierEdit(button,{auxiliaryKind:button.auxiliaryKind})).toEqual(button);
 });
 it('单位按物料类型隔离，价格必填且最多两位',()=>{
  expect(new Set(fabricUnits).size).toBe(10);
  expect(new Set(accessoryUnits).size).toBe(36);
  for(const unit of ['套','包','张'])expect(accessoryUnits).toContain(unit);
  for(const price of ['','0.001','-1','1e3'])expect(catalogPrice.safeParse(price).success).toBe(false);
  expect(catalogPrice.parse('0.35')).toBe('0.35');
  expect(MaterialProfileSchema.safeParse({kind:'面料',units,offers:[]}).success).toBe(false);
 });
 it('换算未知时不得按一处理，固定换算不能覆盖',()=>{
  for(const basis of [{...units,stockPerPurchase:undefined},{...units,stockPerPurchase:'0'},
   {purchase:'个',stock:'粒',usage:'粒'},{purchase:'公斤',stock:'米',usage:'米'},
   {purchase:'码',stock:'米',usage:'米',stockPerPurchase:'1'}])expect(UnitBasisSchema.safeParse(basis).success).toBe(false);
 });
 it('米码、公斤、克先合计后取分',()=>{
  expect(materialRequirement({purchase:'码',stock:'米',usage:'米'},'0.2','100','1.90').cost).toBe('41.56');
  expect(materialRequirement({purchase:'公斤',stock:'克',usage:'克'},'15','100','12.50')).toMatchObject({stock:'1500',purchase:'1.5',cost:'18.75'});
 });
 it('同一物料不同包装不串价，原预算按采用时的供方换算',()=>{
  expect(materialRequirement(units,'4','100','35')).toMatchObject({stock:'400',purchase:'4',cost:'140'});
  expect(materialRequirement({...units,stockPerPurchase:'80'},'4','100','35')).toMatchObject({stock:'400',purchase:'5',cost:'175'});
  const row:BudgetRow={rowId:randomUUID(),section:'辅料',name:'纽扣',supplier:'TEST',category:'',specification:'',unit:'包',unitBasis:units,consumption:'4',unitPrice:'35'};
  expect(calculateBudget({rows:[row],cm:'',freight:'',salePrice:''},{quantity:100,total:'300'})).toMatchObject({cost:'1.4',orderCost:'140',profit:'1.6'});
 });
 it('02-08 换商用各自的包装，第三家没有换算时保留用量，不得按一包一粒发布',async()=>{
  const original={materialId:randomUUID(),category:'辅料',name:'TEST 纽扣',specification:'12mm',supplier:'A',designerUsage:'4',
   auxiliaryCatalog:{id:randomUUID(),version:1,usageUnit:'粒'},unitPrice:'35',unitBasis:units,quantityUnit:'包',pricingUnit:'包'} as DevelopmentMaterial;
  const second={supplierId:randomUUID(),version:1};
  const next=materialAfterSupplierEdit(original,{supplier:'B',supplierReference:second},{...second,name:'B',price:'35',units:{...units,stockPerPurchase:'80'}});
  const missing=materialAfterSupplierEdit(next,{supplier:'C',supplierReference:{supplierId:randomUUID(),version:1}});
  expect(missing.designerUsage).toBe('4');expect(missing.unitBasis).toBeUndefined();
  expect(missingMaterialConversion(missing)).toContain('每包有多少粒');
  expect(original.unitBasis!.stockPerPurchase).toBe('100');expect(next.unitBasis!.stockPerPurchase).toBe('80');
  type Args=Parameters<typeof validateDevelopmentMaterialSuppliers>;
  const doc={materials:[{...missing,unitPrice:'35'}]} as Args[1];
  await expect(validateDevelopmentMaterialSuppliers({} as Args[0],doc,doc,{catalog:true,publish:true})).rejects.toThrow(/缺少该供应商的换算/);
 });
 it('仓库按原制单对应的 PO 算包数，换错单位或未覆盖的 PO 不可用',()=>{
  const black=randomUUID(),blue=randomUUID(),sourceId=randomUUID(),materialId=randomUUID(),id=randomUUID();
  const lines=[{lineId:black,pieces:40},{lineId:blue,pieces:60}];
  const current=lines.map(l=>({lineId:l.lineId,orderQuantity:l.pieces}));
  const row={instructionMaterialId:id,sourceMaterialId:materialId,supplierId:null,fingerprint:'adopted',unit:'粒',perPiece:'4',unitBasis:units};
  const basis={resource:{kind:'source',id:sourceId},materialId,supplierId:null,adoptedRef:'adopted',unit:'包',lineId:null} as WarehouseReceiptBasis;
  const demand={sourceId,lines,tracked:[id],rows:[row]};
  expect(demandForWarehouseReceipt({version:1,demand},basis,current)).toEqual({unit:'包',quantity:'4'});
  const limited={version:2,demand:{...demand,rows:[{...row,lineIds:[black]}]}};
  expect(demandForWarehouseReceipt(limited,{...basis,lineId:black},current)).toEqual({unit:'包',quantity:'1.6'});
  expect(demandForWarehouseReceipt(limited,{...basis,lineId:blue},current)).toBeNull();
  expect(demandForWarehouseReceipt(limited,{...basis,lineId:black,unit:'个'},current)).toBeNull();
 });
});

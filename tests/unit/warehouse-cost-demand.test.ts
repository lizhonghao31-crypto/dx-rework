import {describe,expect,it} from 'vitest';
import type {CostSnapshot} from '@dx-rework/contracts/digital-quotation';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {reviewedDemandRows} from '../../apps/api/src/production-platform/warehouse-cost-demand.js';
import {demandForWarehouseReceipt} from '../../apps/api/src/production-platform/warehouse-instruction-demand.js';
import {matchesReview} from '../../apps/api/src/production-platform/purchase-plan.js';

const sourceId='development',orderId='formal',materialId='buckle';
const lines=[{lineId:'black',quantity:40,color:'黑'},{lineId:'blue',quantity:60,color:'蓝'}];
const totals=lines.map(l=>({lineId:l.lineId,orderQuantity:l.quantity}));
const unitBasis={purchase:'包',stock:'粒',usage:'粒',stockPerPurchase:'80'};
const item={materialId,category:'辅料',name:'滑扣',specification:'12mm',supplier:'甲',color:'白',quantity:'',
 quantityUnit:'包',pricingUnit:'包',supplierReference:{supplierId:'vendor',version:1},unitPrice:'28',unitBasis,garmentColor:'黑'} as DevelopmentMaterial;
const reviewed={sourceId,orderId,version:1,lines,pieces:100,sheet:{materials:{[materialId]:{color:item.color}}},
 rows:[{rowId:materialId,name:item.name,specification:item.specification,supplier:item.supplier,unit:'包',
  consumption:'4',unitPrice:'28',unitBasis,productionScope:{total:100,lines:[lines[0]]}}]} as CostSnapshot;
const rows=reviewedDemandRows(orderId,reviewed,[item],lines);
const demand={sourceId,lines:lines.map(l=>({lineId:l.lineId,pieces:l.quantity})),rows,tracked:rows.map(r=>r.instructionMaterialId)};
const active={version:1,demand,reviewed:{sourceVersion:1,round:1,receipt:true}};
const basis={resource:{kind:'source' as const,id:sourceId},kind:'accessories_ready' as const,scopeRef:'whole',materialId,
 lineId:'black',adoptedRef:rows[0]?.fingerprint??'',supplierId:'vendor',unit:'包'};

describe('仓库只按本单有效核价计算生产需用量',()=>{
 it('黑40件×4粒，按原供应商80粒一包换算，蓝色不重复计数',()=>{
  expect(rows).toHaveLength(1);
  expect(demandForWarehouseReceipt(active,basis,totals)).toEqual({quantity:'2',unit:'包'});
  expect(demandForWarehouseReceipt(active,{...basis,lineId:'blue'},totals)).toBeNull();
  expect(demandForWarehouseReceipt(active,{...basis,lineId:null},totals)).toEqual({quantity:'2',unit:'包'});
  expect(demandForWarehouseReceipt({...active,reviewed:{...active.reviewed,receipt:false}},{...basis,lineId:null},totals)).toBeNull();
 });
 it('拒绝串供方、串单、错用其他包装和数量变化的旧页面',()=>{
  for(const change of [{supplierId:'other'},{unit:'粒'},{resource:{kind:'source' as const,id:'other'}},{adoptedRef:'other'}])
   expect(demandForWarehouseReceipt(active,{...basis,...change},totals)).toBeNull();
  expect(demandForWarehouseReceipt(active,basis,totals.map(t=>({...t,orderQuantity:50})))).toBeNull();
  expect(reviewedDemandRows(orderId,reviewed,[{...item,unitBasis:{...unitBasis,stockPerPurchase:'100'}}],lines)).toEqual([]);
  expect(reviewedDemandRows(orderId,reviewed,[item,item],lines)).toEqual([]);
 });
 it('只有初审、已退回、草稿及不同订单都不能作为正式生产依据',()=>{
  const decision={review_id:'review',revision:1,version:1,confirmation_version:1,confirmed_version:1,snapshot:reviewed,
   decided_at:new Date(),returned_row:null,draft:false,current_rows:reviewed.rows};
  expect(matchesReview(decision,orderId,lines)).toBe(true);
  for(const patch of [{decided_at:null},{returned_row:materialId},{draft:true},{version:2},{confirmed_version:2}])
   expect(matchesReview({...decision,...patch},orderId,lines)).toBe(false);
  expect(matchesReview(decision,'other',lines)).toBe(false);
 });
});

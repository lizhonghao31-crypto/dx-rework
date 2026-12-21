import {projectWarehouseReceiptReconciliation,type ReconciliationBinding} from '../../apps/api/src/production-platform/warehouse-receipt-reconciliation-projection.js';
import {preparationInvestmentRowKey,type PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import { describe, expect, it } from 'vitest';
import { productionReceiptGap, currentWarehouseReceiptQuantity, warehouseMaterialBalance, warehouseReceiptBatches, scopedWarehouseReceiptQuantity, warehouseReceiptTaskBasis, type WarehouseReceiptBasis, type WarehouseReceiptMovement } from '../../apps/api/src/production-platform/warehouse-material-balance.js';
import {legacyPreparationMaterialFingerprint,preparationHash,preparationInvestmentScope,warehouseReceiptMaterialCurrent} from '../../apps/api/src/production-platform/preparation-material-repository.js';

const metres = (quantity: string) => ({ quantity, unit: '米' });
const original = {
  unit: '米', invested: metres('520'), received: metres('500'), productionRequired: metres('500'),
  usableAfterOccupancy: metres('500'), dispatchRequired: metres('500'), dispatched: metres('300'),
};

describe('warehouse material balances for one verified basis', () => {
  it('separates receipts still needed from free stock and refuses unknown or mismatched units',()=>{
    expect(productionReceiptGap('米',metres('0.3'),metres('0.2999'))).toBe('0.0001');
    expect(productionReceiptGap('米',metres('12'),metres('12.1'))).toBe('0');
    expect(productionReceiptGap('米',null,metres('20'))).toBeNull();
    expect(productionReceiptGap('粒',{unit:'粒',quantity:'80'},{unit:'个',quantity:'80'})).toBeNull();
    expect(productionReceiptGap('米',metres('12'),null)).toBeNull();
  });
  it('separates purchasing shortage, production shortage and dispatch remainder', () => {
    expect(warehouseMaterialBalance(original)).toEqual({ unit: '米', procurementRemaining: '20', excessReceived: '0',
      productionShortage: '0', dispatchRemaining: '200' });
    expect(warehouseMaterialBalance({ ...original, usableAfterOccupancy: metres('400') })).toMatchObject({
      procurementRemaining: '20', productionShortage: '100', dispatchRemaining: '200' });
  });

  it('keeps explicit zero apart from history with no recorded quantity or available stock', () => {
    expect(warehouseMaterialBalance({ ...original, received: null, usableAfterOccupancy: null, dispatched: metres('0') }))
      .toMatchObject({ procurementRemaining: null, excessReceived: null, productionShortage: null, dispatchRemaining: '500' });
    expect(warehouseMaterialBalance({ ...original, received: metres('0') })).toMatchObject({ procurementRemaining: '520', excessReceived: '0' });
  });

  it('does not combine unconverted units or accept an inferred unit', () => {
    expect(warehouseMaterialBalance({ ...original, received: { quantity: '500', unit: '码' }, dispatched: { quantity: '1', unit: '箱' } }))
      .toMatchObject({ procurementRemaining: null, excessReceived: null, productionShortage: '0', dispatchRemaining: null });
    expect(warehouseMaterialBalance({ ...original, unit: null })).toMatchObject({ procurementRemaining: null, productionShortage: null });
  });

  it('preserves real excess and exact fractional differences', () => {
    expect(warehouseMaterialBalance({ ...original, received: metres('530.001'), dispatchRequired: metres('0.3'), dispatched: metres('0.2') }))
      .toMatchObject({ procurementRemaining: '0', excessReceived: '10.001', dispatchRemaining: '0.1' });
  });
});

describe('G4 original legacy material fingerprint bytes',()=>{
 const materials=[
  {"category":"配布","materialId":"z-lining","name":"LineN","color":"蓝","specification":"soft","width":"150.00","weight":"","composition":"混紡","supplier":"original"},
  {"category":"辅料","materialId":"z-thread","name":"Thread","color":"白","specification":"2m","width":"","weight":"","composition":"nylon"},
  {"category":"主布","materialId":"a-fabric","name":"FABRIC","color":"黑","specification":"heavy","width":"151","weight":"200","composition":"棉"},
  {"category":"辅料","materialId":"a-button","name":"Button","color":"黄","specification":"15mm","width":"","weight":"","composition":"RESIN"},
 ] as const;
 const accessories=[
  {"id":"00000000-0000-4000-8000-000000000002","group":"包装","garmentColors":"","materialColor":"白","name":"Bag","category":"","part":"","specification":"B","consumption":"1","remarks":""},
  {"id":"00000000-0000-4000-8000-000000000001","group":"车缝","garmentColors":"","materialColor":"黑","name":"Button","category":"","part":"门襟","specification":"A","consumption":"2","remarks":""},
 ] as const;
 const originalFabric='9f85de0e18137d68a64cacffa2ca5996373f5589e952d05e89291198922e98f3';
 const originalAccessories='33e8edc317aade79e2b8320ac2d6436b3a8a2136a2d282f7fa7b3a375821668f';
 const emptyBasis='894b07e47265b992480c93bf95dfca82f077e27b1e78fef705c81545d26e6fa5';
 // Serialized values and digests captured through both old call sites at the release base.
 it('retains the exact legacy JSON bytes for fabric and accessories, independent of material order',()=>{
  const fabric="{\"materials\":[[\"a-fabric\",\"FABRIC\",\"黑\",\"heavy\",\"151\",\"200\",\"棉\"],[\"z-lining\",\"LineN\",\"蓝\",\"soft\",\"150.00\",\"\",\"混紡\"]],\"accessories\":null}";
  const accessoryBasis="{\"materials\":[[\"a-button\",\"Button\",\"黄\",\"15mm\",\"\",\"\",\"RESIN\"],[\"z-thread\",\"Thread\",\"白\",\"2m\",\"\",\"\",\"nylon\"]],\"accessories\":[{\"id\":\"00000000-0000-4000-8000-000000000002\",\"group\":\"包装\",\"garmentColors\":\"\",\"materialColor\":\"白\",\"name\":\"Bag\",\"category\":\"\",\"part\":\"\",\"specification\":\"B\",\"consumption\":\"1\",\"remarks\":\"\"},{\"id\":\"00000000-0000-4000-8000-000000000001\",\"group\":\"车缝\",\"garmentColors\":\"\",\"materialColor\":\"黑\",\"name\":\"Button\",\"category\":\"\",\"part\":\"门襟\",\"specification\":\"A\",\"consumption\":\"2\",\"remarks\":\"\"}]}";
  expect(JSON.stringify(JSON.parse(fabric))).toBe(fabric);
  expect(JSON.stringify(JSON.parse(accessoryBasis))).toBe(accessoryBasis);
  expect(preparationHash(JSON.parse(fabric))).toBe(originalFabric);
  expect(preparationHash(JSON.parse(accessoryBasis))).toBe(originalAccessories);
  for(const order of [materials,[...materials].reverse()]){
   expect(legacyPreparationMaterialFingerprint('fabric_receipt',order,accessories)).toBe(originalFabric);
   expect(legacyPreparationMaterialFingerprint('accessories_ready',order,accessories)).toBe(originalAccessories);
  }
 });
 it('changes only the legacy kind whose recorded material or instruction accessories changed',()=>{
  const fabricChanged=materials.map(row=>row.materialId==='a-fabric'?{...row,specification:'HEAVY'}:row);
  const accessoryChanged=materials.map(row=>row.materialId==='a-button'?{...row,specification:'16mm'}:row);
  expect(legacyPreparationMaterialFingerprint('fabric_receipt',fabricChanged,accessories)).toBe('ad4ce34ece0e19a162b50e560da5ef146863ada125ad016e3d100ba88e7aa216');
  expect(legacyPreparationMaterialFingerprint('accessories_ready',fabricChanged,accessories)).toBe(originalAccessories);
  expect(legacyPreparationMaterialFingerprint('fabric_receipt',accessoryChanged,accessories)).toBe(originalFabric);
  expect(legacyPreparationMaterialFingerprint('accessories_ready',accessoryChanged,accessories)).toBe('c7214de2d2d3ea8ca6d5a338f3cf96b04959c645f2d85e75d34c3196d1682d55');
  expect(legacyPreparationMaterialFingerprint('accessories_ready',materials,[...accessories].reverse())).toBe('569620fb78ebfb3d130cb18b4ad4c32d17a1481d8d03bc27fd095f70a6ab170b');
  expect(legacyPreparationMaterialFingerprint('fabric_receipt',materials.map(row=>({...row,supplier:'changed'})),accessories)).toBe(originalFabric);
 });
 it('preserves explicit empty accessories and missing documents as distinct legacy inputs',()=>{
  expect(legacyPreparationMaterialFingerprint('fabric_receipt',[],[])).toBe(emptyBasis);
  expect(legacyPreparationMaterialFingerprint('accessories_ready',null,undefined)).toBe(emptyBasis);
  expect(legacyPreparationMaterialFingerprint('accessories_ready',[],[])).toBe('c6410239b0da467a82301d2755cc094476b505f394b1a541dd29ee6e56278bda');
 });
});

describe('original current authorized material receipt', () => {
  it('keeps source accessory receipts through unrelated changes but not the same material with changed specifications',()=>{
    const material={materialId:'lace-1',category:'辅料' as const,quantity:'520',name:'TEST original',color:'黑',specification:'2m',supplier:'TEST supplier'};
    const evidence={kind:'accessories_ready' as const,scopeRef:'whole',materialId:material.materialId,lineId:null,supplierId:null,
     unit:'米',investment:{recordId:'TEST purchase',version:1},materialFingerprint:preparationHash(preparationInvestmentScope([material]).rows[0]),quantity:'500'};
    expect(warehouseReceiptMaterialCurrent('source',evidence,[material,{...material,materialId:'lace-2',specification:'new unrelated material'}],null)).toBe(true);
    expect(warehouseReceiptMaterialCurrent('source',evidence,[{...material,specification:'3m'}],null)).toBe(false);
    expect(warehouseReceiptMaterialCurrent('source',evidence,[{...material,supplier:'different supplier'}],null)).toBe(false);
    expect(warehouseReceiptMaterialCurrent('source',evidence,[material,material],null)).toBe(false);
    expect(warehouseReceiptMaterialCurrent('order',evidence,[material],null)).toBe(false);
  });
  const scope = { resource: { kind: 'order' as const, id: 'TEST-PARENT' }, kind: 'fabric_receipt' as const,
    scopeRef: 'whole', materialId: 'TEST-COTTON', lineId: null, unit: '米' };
  const part = { materialId: scope.materialId, lineId: null, quantity: 300.25, unit: '米' };
  const received = { ...scope, state: 'partial', valid: true, occurredAt: '2026-11-25T01:00:00Z', quantities: [part] };

  it('reads only the exact current receipt resource, material, unit and physical scope', () => {
    const quantity = currentWarehouseReceiptQuantity(received, scope);
    expect(quantity).toEqual(metres('300.25'));
    expect(warehouseMaterialBalance({ ...original, received: quantity, usableAfterOccupancy: null })).toMatchObject({
      procurementRemaining: '219.75', productionShortage: null,
    });
    expect(currentWarehouseReceiptQuantity(received, { ...scope, lineId: 'TEST-OTHER-PO' })).toBeNull();
    expect(currentWarehouseReceiptQuantity(received, { ...scope, resource: { ...scope.resource, id: 'TEST-NEIGHBOUR' } })).toBeNull();
    expect(currentWarehouseReceiptQuantity(received, { ...scope, unit: '码' })).toBeNull();
  });

  it('does not turn unknown or ambiguous historical snapshots into quantities', () => {
    expect(currentWarehouseReceiptQuantity({ ...received, state: 'ready', quantities: [] }, scope)).toBeNull();
    expect(currentWarehouseReceiptQuantity({ ...received, occurredAt: null }, scope)).toBeNull();
    expect(currentWarehouseReceiptQuantity({ ...received, valid: false }, scope)).toBeNull();
    expect(currentWarehouseReceiptQuantity({ ...received, quantities: [part, part] }, scope)).toBeNull();
  });
});

describe('authoritative warehouse batch receipt arithmetic',()=>{
 const batches=[
  {id:'receipt-first',quantity:metres('200.125')},
  {id:'receipt-second',quantity:metres('300')},
  {id:'receipt-correction',replaces:'receipt-first',quantity:metres('199.75')},
 ];
 it('adds independent batches and replaces only the exactly selected live correction target',()=>{
  expect(warehouseReceiptBatches('米',batches)).toEqual(metres('499.75'));
  expect(warehouseReceiptBatches('米',[...batches,{id:'receipt-correction-2',replaces:'receipt-correction',quantity:metres('200')}])).toEqual(metres('500'));
  expect(warehouseReceiptBatches('米',[{id:'receipt-cancel',replaces:'receipt-first',quantity:metres('0')},...batches])).toBeNull();
 });
 it('fails closed for stale, duplicate, incompatible or missing provenance instead of inventing quantity',()=>{
  expect(warehouseReceiptBatches('米',[...batches,{id:'receipt-correction-2',replaces:'receipt-first',quantity:metres('201')}])).toBeNull();
  expect(warehouseReceiptBatches('米',[...batches,batches[0]!])).toBeNull();
  expect(warehouseReceiptBatches('米',[...batches,{id:'different-unit',quantity:{quantity:'5',unit:'码'}}])).toBeNull();
  expect(warehouseReceiptBatches('米',[])).toBeNull();
 });
});

describe('X3 scope-bound physical receipt movements',()=>{
 const basis:WarehouseReceiptBasis={resource:{kind:'source',id:'TEST-source'},kind:'fabric_receipt',scopeRef:'whole',
   materialId:'TEST-shared-cotton',lineId:null,adoptedRef:'TEST-source-doc-v4',supplierId:'TEST-mill',unit:'米'};
 const time='2026-11-25T06:00:00Z',asOf='2026-11-25T06:20:00Z';
 const movement=(recordId:string,version:number,quantity:string,current:WarehouseReceiptBasis=basis):WarehouseReceiptMovement=>
  ({basis:current,original:{recordId,version},quantity:metres(quantity),occurredAt:time,valid:true});
 it('counts a shared material once and does not reuse separate PO, foreign supplier, old adopted version or another formal order',()=>{
  const same=[movement('a',1,'300'),movement('a',2,'200')];
  const other=[
   movement('other-po',1,'11',{...basis,lineId:'TEST-po'}),
   movement('other-supplier',1,'15',{...basis,supplierId:'TEST-other-mill'}),
   movement('old-adopted',1,'20',{...basis,adoptedRef:'TEST-source-doc-v3'}),
   movement('not-the-source',1,'40',{...basis,resource:{kind:'order',id:basis.resource.id}}),
  ];
  expect(scopedWarehouseReceiptQuantity(basis,[...same,...other],asOf)).toEqual(metres('500'));
  expect(scopedWarehouseReceiptQuantity(basis,other,asOf)).toBeNull();
 });
 it('replaces only the explicit native record version and does not count lost proof or a future occurrence',()=>{
  const a=movement('a',1,'300'),b=movement('a',2,'200'),corrected={...movement('a',3,'195'),replaces:b.original};
  expect(scopedWarehouseReceiptQuantity(basis,[a,b,corrected],asOf)).toEqual(metres('495'));
  expect(scopedWarehouseReceiptQuantity(basis,[a,corrected],asOf)).toBeNull();
  expect(scopedWarehouseReceiptQuantity(basis,[a,{...b,occurredAt:null}],asOf)).toBeNull();
  expect(scopedWarehouseReceiptQuantity(basis,[a,{...b,occurredAt:'2026-11-25T06:21:00Z'}],asOf)).toBeNull();
  expect(scopedWarehouseReceiptQuantity(basis,[a,{...b,valid:false}],asOf)).toBeNull();
 });
});

describe('X3 evidence-driven awaiting receipt from native investment',()=>{
 const basis:WarehouseReceiptBasis={resource:{kind:'source',id:'TEST-source'},kind:'fabric_receipt',scopeRef:'whole',
  materialId:'TEST-shared-cotton',lineId:null,adoptedRef:'TEST-material-version',supplierId:'TEST-mill',unit:'米'};
 const occurredAt='2026-11-25T06:00:00Z';
 const investment:NonNullable<Parameters<typeof warehouseReceiptTaskBasis>[1]>={
  resource:basis.resource,kind:'material_investment',scopeRef:basis.scopeRef,valid:true,state:'partial',recordId:'invested',version:2,
  quantities:[{materialId:basis.materialId,lineId:null,name:'TEST 基础物料',quantity:520,unit:'米'}],
  investmentScopeBasis:{materialIds:[basis.materialId],materialFingerprints:{[basis.materialId]:basis.adoptedRef},
   fingerprint:'TEST-all-materials-v2',handoverRecordId:'native-handover',handoverVersion:1,preorder:true},
  investmentMaterialOccurrences:{[basis.materialId]:{fingerprint:basis.adoptedRef,occurredAt}},
 };
 it('derives a real purchasing task from a partial investment receipt without requiring an active formal order or inventing a clock',()=>{
  expect(warehouseReceiptTaskBasis(basis,investment)).toEqual({invested:metres('520'),investedAt:occurredAt,
   original:{recordId:'invested',version:2},handover:{recordId:'native-handover',version:1}});
  expect(warehouseReceiptTaskBasis({...basis,lineId:'TEST-other-PO'},investment)).toBeNull();
  expect(warehouseReceiptTaskBasis({...basis,adoptedRef:'TEST-new-material-version'},investment)).toBeNull();
 });
 it('uses the exact PO line registration when the same material also had a later separate placement',()=>{
  const first={...investment.quantities[0]!,lineId:'TEST-blue-po',quantity:200};
  const other={...investment.quantities[0]!,lineId:'TEST-green-po',quantity:320};
  const current={...investment,quantities:[first,other]};
  expect(warehouseReceiptTaskBasis({...basis,lineId:first.lineId},current)).toBeNull();
  expect(warehouseReceiptTaskBasis({...basis,lineId:first.lineId},{
   ...current,investmentQuantityOccurrences:{
    [JSON.stringify([basis.materialId,first.lineId,basis.unit,null])]:{fingerprint:basis.adoptedRef,occurredAt},
    [JSON.stringify([basis.materialId,other.lineId,basis.unit,null])]:{fingerprint:basis.adoptedRef,occurredAt:'2026-11-25T08:00:00Z'},
   },
  })).toMatchObject({invested:metres('200'),investedAt:occurredAt});
 });
 it('excludes untrusted investment scope, a draft-like ready marker and incompatible original unit',()=>{
  expect(warehouseReceiptTaskBasis(basis,{...investment,investmentMaterialOccurrences:{}})).toBeNull();
  expect(warehouseReceiptTaskBasis(basis,{...investment,state:'unknown'})).toBeNull();
  expect(warehouseReceiptTaskBasis(basis,{...investment,valid:false})).toBeNull();
  expect(warehouseReceiptTaskBasis({...basis,unit:'码'},investment)).toBeNull();
 });
});


describe('WH-01 original fabric receipts and scope projection',()=>{
 const unit='米',at=(minute:string)=>`2026-11-26T17:${minute}:00.000Z`;
 const basis={resource:{kind:'order' as const,id:'test-order'},kind:'fabric_receipt' as const,scopeRef:'whole',
  materialId:'fabric-a',lineId:'po-a',adoptedRef:'fingerprint-a',supplierId:null,unit};
 const ref=(recordId:string,version=1)=>({recordId,version});
 const purchase={invested:metres('520'),investedAt:at('01'),original:ref('purchase'),handover:ref('handover')};
 const stored={materialId:null,lineId:'po-a',name:'原始主布',quantity:300,unit};
 const old:PreparationMaterialFact={...ref('legacy'),resource:basis.resource,kind:basis.kind,scopeRef:'whole',expectedVersion:0,state:'partial',
  occurredAt:at('05'),recordedAt:at('05'),recordedBy:'warehouse',operatorName:'原仓管',valid:true,invalidReasons:[],
  quantities:[stored],evidenceIds:[],note:'原数量行',sourceDocumentVersion:null,recipientId:null};
 const native:WarehouseReceiptMovement={basis,original:ref('same-stream'),quantity:metres('20'),occurredAt:at('08'),valid:true};
 const binding:ReconciliationBinding={scopeRef:'whole',materialId:basis.materialId,lineId:basis.lineId,supplierId:null,unit,
  investment:purchase.original,materialFingerprint:basis.adoptedRef,
  legacy:{ref:ref('legacy'),quantityRowKey:preparationInvestmentRowKey(stored)},batch:native.original,relation:'independent',
  proof:{mode:'document',legacy:{attachmentId:'file-left',documentNumber:'收货一',line:'1'},batch:{attachmentId:'file-right',documentNumber:'收货二',line:'1'}},
  note:'已核对采购范围和独立到货',generation:1,state:'confirmed',recordedAt:at('09'),proofValid:true};
 const calculate=(overrides:Partial<Parameters<typeof projectWarehouseReceiptReconciliation>[0]>={})=>
  projectWarehouseReceiptReconciliation({basis,purchase,history:[old],movements:[native],asOf:at('10'),bindings:[],...overrides});
 it('keeps known H1 20 separate from the 300 pending, then counts approved independent original rows once',()=>{
  expect(calculate()).toMatchObject({verified:metres('20'),received:null,pending:[{quantity:metres('300')}],procurementRemaining:null,eligibleForInspection:false});
  const joined=calculate({bindings:[binding]});
  expect(joined).toMatchObject({verified:metres('320'),received:metres('320'),pending:[],procurementRemaining:'200',
   firstArrival:{ref:ref('legacy'),occurredAt:at('05')},eligibleForInspection:true});
  expect(joined.basisRevision).not.toBe(calculate().basisRevision);
  expect(calculate({bindings:[{...binding,proofValid:false}]})).toMatchObject({verified:metres('20'),received:null});
  expect(calculate({bindings:[binding,{...binding,generation:2,state:'revoked'}]})).toMatchObject({verified:metres('20'),received:null});
 });
 it('retains no amount for a proved same-batch reference, and never reattaches a corrected version',()=>{
  const quantity={...stored,quantity:20};
  const same={...binding,relation:'same_batch' as const,legacy:{...binding.legacy,quantityRowKey:preparationInvestmentRowKey(quantity)}};
  expect(calculate({history:[{...old,quantities:[quantity]}],bindings:[same]})).toMatchObject({received:metres('20'),confirmed:[{relation:'same_batch'}]});
  const correction={...native,original:ref('same-stream',2),replaces:native.original,quantity:metres('0')};
  expect(calculate({history:[{...old,quantities:[quantity]}],bindings:[same],movements:[native,correction]}))
   .toMatchObject({received:null,verified:metres('0'),pending:[{bindingState:'confirmed'}],firstArrival:null});
 });
 it('measures 104 against 90 before the later 3.6; reports both totals as inspectable with original arrival',()=>{
  const ninety={...native,quantity:metres('90'),occurredAt:at('05')};
  const later={...native,original:ref('same-stream',2),quantity:metres('3.6'),occurredAt:at('08')};
  const inputs={history:[],purchase:{...purchase,invested:metres('104')},movements:[ninety,later]};
  expect(calculate({...inputs,asOf:at('05')})).toMatchObject({
   received:metres('90'),procurementRemaining:'14',eligibleForInspection:true,firstArrival:{ref:ninety.original,occurredAt:at('05')}});
  expect(calculate({...inputs,asOf:at('08')})).toMatchObject({
   received:metres('93.6'),procurementRemaining:'10.4',eligibleForInspection:true,firstArrival:{ref:ninety.original,occurredAt:at('05')}});
 });
 it('does not apply another PO, another material, a guessed unit, or a different version of the purchase',()=>{
  expect(calculate({history:[{...old,quantities:[{...stored,lineId:'po-b'},{...stored,materialId:'fabric-b'}]}]}))
   .toMatchObject({verified:metres('20'),received:metres('20'),pending:[]});
  expect(calculate({history:[{...old,quantities:[{...stored,unit:'码'}]}],bindings:[binding]}))
   .toMatchObject({received:null,pending:[{quantity:{quantity:'300',unit:'码'}}]});
  expect(calculate({bindings:[binding],purchase:{...purchase,original:ref('purchase',2)}}))
   .toMatchObject({received:null,verified:metres('20'),pending:[{bindingState:'confirmed'}]});
 });
});

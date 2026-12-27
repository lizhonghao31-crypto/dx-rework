import {describe,expect,it} from 'vitest';
import type {PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import {priorWarehouseReceipts} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';
import {warehouseOrderResult} from '../../apps/api/src/production-platform/warehouse-order-page.js';
import {readWarehouseWorkbenchRoute,warehouseWorkbenchPath} from '../../apps/web/src/warehouse-workbench-route.js';
import {digitalDetailRoute} from '../../apps/web/src/digital-detail-route.js';

const row=(n:number)=>({
 resource:{kind:'order' as const,id:String(n)},number:'UAT-'+n,po:['BLUE-'+n+' · 蓝色','BLACK-'+n+' · 黑色'],
 keywords:['主布','TEST-供方-'+n],at:n,receiptComplete:true,receipts:2,held:[],hasMaterials:true,
});
const query={page:1,status:'open' as const,search:''};
describe('仓库原订单与库存入口',()=>{
 it('收齐不代表已寄完，只有已完成发厂且收料、预缩及留货也已办结才归到已完成',()=>{
  const sent={taskId:'dispatch',done:true},shrink={taskId:'shrink',done:false};
  const rows=[row(1),{...row(2),dispatch:{...sent,done:false}},
   {...row(3),dispatch:sent,preshrink:shrink},{...row(4),dispatch:sent,held:['滑扣 10 个']},
   {...row(5),dispatch:sent,receiptComplete:false},{...row(6),dispatch:sent,preshrink:{...shrink,done:true}}];
  expect(warehouseOrderResult(rows,query).items.map(item=>item.number)).toEqual(['UAT-5','UAT-4','UAT-3','UAT-2','UAT-1']);
  expect(warehouseOrderResult(rows,{...query,status:'completed'}).items.map(item=>item.number)).toEqual(['UAT-6']);
  expect(warehouseOrderResult(rows,{...query,search:'滑扣'}).items.map(item=>item.number)).toEqual(['UAT-4']);
 });
 it('原收料只读原批次，订正不重复，指定 PO 不改为共享',()=>{
  const at='2026-11-19T04:00:00Z',materialId='button';
  function receipt(version:number,lineId:string|null,n:number,replaces?:number):PreparationMaterialFact{
   const kind='accessories_ready',unit='粒',scopeRef='whole',recordId='receipt';
   return {recordId,version,kind,scopeRef,expectedVersion:version-1,resource:{kind:'source',id:'source'},
    note:'TEST',state:'partial',valid:false,invalidReasons:['原物料范围已变化'],operatorName:'仓管',recordedBy:'warehouse',
    recordedAt:at,occurredAt:at,sourceDocumentVersion:null,recipientId:null,evidenceIds:['proof-'+version],
    quantities:n?[{lineId,materialId,name:'纽扣',quantity:n,unit}]:[],
    warehouseReceipt:{kind,scopeRef,lineId,materialId,unit,supplierId:null,materialFingerprint:'old',
     investment:{recordId:'purchase',version:1},quantity:String(n),...(replaces?{replaces:{recordId,version:replaces}}:{})}};
  }
  const facts=[receipt(1,null,30),receipt(2,null,30),receipt(3,null,24,1),receipt(4,'black',4)];
  const lines=[{lineId:'black',poNumber:'PO-1',color:'黑'}];
  expect(priorWarehouseReceipts(facts,[],lines).map(r=>[r.scope,r.quantity.quantity,r.evidenceIds])).toEqual([
   ['共享物料','30',['proof-2']],['共享物料','24',['proof-3']],['PO-1 · 黑','4',['proof-4']]]);
  const noFile=(version:number,lineId:string|null,n:number,prior:number)=>({...receipt(version,lineId,n,prior),evidenceIds:[]});
  // Two corrections without an upload retain the original voucher, never another batch.
  const corrected=priorWarehouseReceipts([noFile(6,null,19,5),...facts,noFile(5,null,21,3)],[],lines);
  expect(corrected.map(r=>[r.ref.version,r.quantity.quantity,r.evidenceIds])).toEqual([
   [6,'19',['proof-3']],[2,'30',['proof-2']],[4,'4',['proof-4']]]);
  expect(priorWarehouseReceipts([receipt(1,null,20),noFile(2,'black',6,1)],[],lines).at(-1)?.evidenceIds).toEqual([]);
  expect(priorWarehouseReceipts([noFile(2,null,6,1)],[],lines)[0]?.evidenceIds).toEqual([]);
  expect(priorWarehouseReceipts([...facts,receipt(5,null,0,3)],[],lines).map(r=>r.ref.version)).toEqual([2,4]);
 });
 it('先按整单搜索再翻页，保留早期结果、急单与原材料搜索，不返回内部查询信息',()=>{
  const rows=Array.from({length:34},(_,i)=>row(i));
  const result=warehouseOrderResult([{...row(34),orderRush:true,at:0},...rows],query);
  expect(result.total).toBe(35);expect(result.items).toHaveLength(15);
  expect(result.items[0]?.number).toBe('UAT-34');
  expect(result.items[0]).not.toHaveProperty('keywords');
  expect(warehouseOrderResult(rows,{...query,page:3}).items.map(item=>item.number)).toEqual(['UAT-3','UAT-2','UAT-1','UAT-0']);
  for(const search of ['test-供方-0','blue-0','black-0'])expect(warehouseOrderResult(rows,{...query,search})).toMatchObject({total:1,items:[{number:'UAT-0'}]});
 });
 it('正式入口回到订单，保留历史待办筛选；拒绝跨对象混用验布和发料路径',()=>{
  expect(readWarehouseWorkbenchRoute(new URLSearchParams('workspace=warehouse'))?.tab).toBe('orders');
  for(const tab of ['orders','stock','receive','dispatch','preshrink','craft']){
   const url=new URLSearchParams('workspace=warehouse&status=completed&search=033&page=2&tab='+tab);
   const route=readWarehouseWorkbenchRoute(url)!;
   expect(readWarehouseWorkbenchRoute(new URL(warehouseWorkbenchPath(route,'/acceptance/'),'https://example.invalid').searchParams)).toEqual(route);
  }
  const id='cade2d5b-bb64-40d9-8887-e9578fb4d78f';
  const selected=readWarehouseWorkbenchRoute(new URLSearchParams('workspace=warehouse&focus='+id))!;
  expect(warehouseWorkbenchPath(selected,'/')).toContain('focus='+id);
  expect(readWarehouseWorkbenchRoute(new URLSearchParams('workspace=warehouse&tab=stock&focus='+id))).toBeNull();
  expect(digitalDetailRoute('?bulk='+id+'&warehouseFabric=1')).toMatchObject({kind:'bulk',id});
  for(const path of ['?bulk='+id+'&warehouseFabric=1&warehouseMaterials=1','?order='+id+'&warehouseFabric=1',
   '?bulk='+id+'&warehouseFabric=1&warehouseFabric=1','?bulk='+id+'&warehouseDispatchTask='+id]){
   expect(digitalDetailRoute(path).kind).toBe('invalid');
  }
 });
});

import {expect,it,vi} from 'vitest';
import type {Pool,PoolClient} from 'pg';
import type {JourneyNode,OrderJourney} from '@dx-rework/contracts/digital-production-journey';
import type {OrderClosureSheet} from '@dx-rework/contracts/order-closure';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import {readJourneyCommercialMetadata,type JourneyCandidate} from '../../apps/api/src/production-platform/journey-search-metadata.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {readNodeMaterials} from '../../apps/api/src/production-platform/node-materials.js';
const oid='11111111-1111-4111-8111-111111111111',lineId='22222222-2222-4222-8222-222222222222';
const first='33333333-3333-4333-8333-333333333333',second='44444444-4444-4444-8444-444444444444';
const revision='55555555-5555-4555-8555-555555555555',orderUrl='/ui/digital-production?order='+oid;
const actor=(role:string):TrustedActorContext=>({actorRoles:[role],actorId:'TEST-reader',requestId:'TEST-view',authorizationCapability:'todo:view'});

it('links the exact original receipt, not the receiving batch, only for a permitted original order',async()=>{
 const child={module:'receiving',child_id:first};
 const db={query:async(sql:string)=>({rows:sql.includes('digital_production_child_links')?[child]:
   sql.includes('digital_production_child_lines')?[{...child,line_id:lineId}]:[]})} as unknown as PoolClient;
 const order={order:{production_order_id:oid},source:null} as JourneyCandidate;
 const load=async(role:string,fullOrder=true)=>(await readJourneyCommercialMetadata(db,actor(role),order,
   {sourceAccess:false,orderAccess:true,fullOrder})).links;
 expect(await load('warehouse_receiver')).toEqual([{id:first,domain:'receiving',lineId,mode:'read',version:null,url:orderUrl+'#receipt-'+first}]);
 expect(await load('warehouse_receiver',false)).toEqual([]);
 expect(await load('sample_designer')).toEqual([]);
});

it('keeps PO packing and each receipt inspection separate, including quantity changes and read-only history',async()=>{
 const facts={orderId:oid,closed:null,lines:[{lineId,receiptCount:2,packingRevisionId:revision,packingQuantity:24}],
   quality:[{lineId,receiptId:first,quantityVersion:revision,quantity:24},{lineId,receiptId:second,quantityVersion:second,quantity:16}],
   canRecordQuality:true} as unknown as OrderClosureSheet;
 vi.spyOn(OrderClosureService.prototype,'read').mockResolvedValue(facts);
 const order={orderId:oid,id:oid,lines:[{id:lineId}]} as OrderJourney;
 const node={key:'packing',current:true,state:'active',records:[],blockers:[],instanceId:'packing:0'} as unknown as JourneyNode;
 const links=async()=>{
   const result=await readNodeMaterials({} as Pool,{} as PoolClient,actor('quality_control'),order,node,'2027-01-02T00:00:00Z');
   return result.rows.map(row=>row.records.map(r=>r.url));
 };
 const exact='/ui/digital-production?workspace=quality&kind=garment&qualityReceipt=';
 const view=[orderUrl+'#receipt-'+first,orderUrl+'#receipt-'+second];
 expect(await links()).toEqual([[orderUrl+'#line-'+lineId],[
   exact+first+'&qualityQuantityVersion='+revision+'&orderId='+oid,
   exact+second+'&qualityQuantityVersion='+second+'&orderId='+oid,
 ],[orderUrl+'#packing-'+lineId]]);
 // Legacy numeric rechecks and timestamp verification live on the original
 // record. A new result-only check must keep its own native report.
 Object.assign(facts.quality![0]!,{inspected:true,qualifiedQuantity:14});
 Object.assign(facts.quality![1]!,{inspected:true,qualifiedQuantity:null,result:'qualified'});
 expect((await links())[1]).toEqual([view[0],exact+second+'&qualityQuantityVersion='+second+'&orderId='+oid]);
 facts.canRecordQuality=false;
 expect((await links())[1]).toEqual(view);
 facts.canRecordQuality=true;
 facts.closed={reason:'历史原件',outstanding:[],closedBy:'TEST',closedAt:'2026-12-31T10:00:00Z'};
 expect((await links())[1]).toEqual(view);
});

import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {productionReadiness} from '../../apps/api/src/production-platform/production-readiness-repository.js';
import {confirmedTechnicalFixture} from './development-technical-fixture.js';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
/** Explicit production-test prerequisite; physical sample execution is not claimed by this fixture.
 * Typed material and original quality/publication commands remain real. */
export type NativeTestFabricFixture=(actions:{service:ProductionReadinessService;bulk:BulkPreparationService;orderId:string;warehouse:TrustedActorContext})=>Promise<void>;
export async function productionReadinessFixture(db:Pool,root:TrustedActorContext,orderId:string,workerId:string,warehouse:TrustedActorContext,options?:{roleOnly?:boolean;leaveAccessoriesForReceipt?:boolean;nativeFabric?:NativeTestFabricFixture}){
 const service=new ProductionReadinessService(db),bulk=new BulkPreparationService(db),current=await service.read(root,{kind:'order',id:orderId});
 if(!current.enrolled)return current;
 const assigned=await db.query('SELECT warehouse_worker_id FROM digital_bulk_dispatch WHERE production_order_id=$1',[orderId]);
 if(!options?.roleOnly&&!assigned.rows[0]?.warehouse_worker_id&&current.responsibility.warehouseWorkerId!==warehouse.actorId)await service.assign(root,{kind:'order',id:orderId},{expectedVersion:current.responsibility.version,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST explicit production warehouse scope'},randomUUID());
 const source=current.sourceId!;
 const forms=new DigitalDevelopmentService(db,true),sheet=await forms.read(root,source),state=await productionReadiness(db,orderId);
 if(state.technical?.state!=='effective')await confirmedTechnicalFixture(db,root,source,sheet.document!,sheet.version,workerId,undefined,undefined,sheet.roundNumber??1);
 if(!(await db.query("SELECT 1 FROM digital_development_route_facts WHERE source_id=$1 AND route_version=$2 AND kind='尾查通过'",[source,sheet.roundNumber??1])).rowCount)
  await db.query("INSERT INTO digital_development_route_facts(fact_id,source_id,route_version,kind,payload,actor_id) VALUES($1,$2,$3,'尾查通过',$4,$5)",[randomUUID(),source,sheet.roundNumber??1,JSON.stringify({actualCompletedAt:businessNow().toISOString(),note:'TEST explicit completed sample prerequisite; native sample execution tested separately'}),root.actorId]);
 const refresh=await service.read(root,{kind:'order',id:orderId}),receipt=refresh.facts.find(f=>f.kind==='fabric_receipt'&&f.scopeRef==='whole');
 if(options?.nativeFabric)await options.nativeFabric({service,bulk,orderId,warehouse});
 else if(!receipt)await bulk.reportFabric(warehouse,orderId,{expectedReportId:null,expectedReceiptVersion:0,material:'TEST本单实际主料',arrivedAt:businessNow().toISOString(),inspectedAt:businessNow().toISOString(),result:'合格',note:'TEST native quality prerequisite'},randomUUID());
 if(!options?.leaveAccessoriesForReceipt&&!refresh.facts.some(f=>f.kind==='accessories_ready'&&f.state==='ready')){
  const label=sheet.document!.materials.find(m=>m.category==='辅料'&&m.name==='TEST款号唛');
  const quantities=refresh.lines.map(line=>({lineId:line.lineId,materialId:label?.materialId??null,
   name:label?.name??'TEST辅料',quantity:line.orderQuantity,unit:'枚'}));
  await service.record(warehouse,{kind:'order',id:orderId},{kind:'accessories_ready',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:businessNow().toISOString(),note:'TEST physical material prerequisite',quantities,evidenceIds:[],sourceDocumentVersion:null,recipientId:null},randomUUID());
 }
 return service.read(root,{kind:'order',id:orderId});
}
export async function completeBulkRangeFixture(db:Pool,actor:TrustedActorContext,orderId:string,preparationId:string,kind:'纸样完成'|'唛架完成'|'预缩完成'){
 const service=new ProductionReadinessService(db),state=await service.read(actor,{kind:'order',id:orderId});
 // Preshrink and unenrolled completions do not consume a PO range.
 const lines=state.enrolled&&kind!=='预缩完成'?(await db.query('SELECT line_id FROM digital_production_po_lines WHERE production_order_id=$1',[orderId])).rows.map(r=>r.line_id as string):[];
 return new BulkPreparationService(db).complete(actor,orderId,{preparationId,kind,...(state.enrolled?{expectedReadinessRevision:state.revision,...(kind!=='预缩完成'?{range:{expectedVersion:state.ranges.filter(r=>r.preparationId===preparationId&&r.kind===kind).at(-1)?.version??0,lineIds:lines,complete:true,pendingMaterialIds:[],evidenceIds:[],note:'TEST whole applicable range completed'}}:{})}:{})},randomUUID());
}

/** Buy and receive the real original accessory before dispatch. The issue
 * references the recorded batch, never an invented stock quantity. */
export async function accessoryReceiptFixture(db:Pool,root:TrustedActorContext,orderId:string,warehouse:TrustedActorContext,unit:string,quantity:number,receiptId:string){
 const service=new ProductionReadinessService(db),resource={kind:'order' as const,id:orderId};
 const state=await service.read(root,resource);
 const original=await new DigitalDevelopmentService(db,true).read(root,state.sourceId!);
 const accessory=original.document!.materials.find(row=>row.category==='辅料')!;
 const now=businessNow().toISOString();
 // New-order samples already bought the item for sourcing. The original
 // pre-cutover case still needs a handover and an actual purchase.
 if(!state.facts.some(f=>f.kind==='material_investment'&&f.scopeRef==='whole')){
  const recipient=(await db.query('SELECT primary_merchandiser_id FROM digital_production_orders WHERE production_order_id=$1',[orderId])).rows[0].primary_merchandiser_id;
  await service.record(root,resource,{kind:'design_handover',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:now,
   note:'TEST actual material handover',quantities:[],evidenceIds:[],sourceDocumentVersion:original.version,recipientId:recipient},randomUUID());
  await service.record(root,resource,{kind:'material_investment',scopeRef:'whole',expectedVersion:0,state:'partial',
   occurredAt:now,note:'TEST original accessory purchase',quantities:[{lineId:null,materialId:accessory.materialId,name:accessory.name,quantity,unit}],
   evidenceIds:[],sourceDocumentVersion:null,recipientId:null},randomUUID());
 }
 const work=(await service.warehouseReceiptWork(warehouse,resource)).find(row=>row.materialId===accessory.materialId);
 if(!work)throw Error('TEST missing original accessory receipt work');
 const saved=await service.recordWarehouseReceiptBatch(warehouse,resource,{kind:work.kind,scopeRef:work.scopeRef,materialId:work.materialId,
  lineId:work.lineId,unit,supplierId:work.basis.supplierId,investment:work.purchase.original,materialFingerprint:work.basis.adoptedRef,
  expectedReceiptVersion:0,quantity:String(quantity),occurredAt:now,note:'TEST physical accessory receipt',evidenceIds:[receiptId]},randomUUID());
 const lot=saved.history.find(row=>row.warehouseReceipt?.materialId===accessory.materialId&&row.valid);
 if(!lot)throw Error('TEST expected valid original accessory lot');
 return (amount:number)=>({scopeRef:work.scopeRef,lineId:work.lineId,allocations:[{receipt:{recordId:lot.recordId,version:lot.version},quantity:String(amount)}]});
}

import {C2DispatchInput,type SourcingProductionService} from "../sourcing/sourcing-production-service.js";
import {PublishFirstInstructionSchema} from "@dx-rework/contracts/first-development-instruction";
import {C2AccessoryRecord,type C2NativeAccessoryReadiness} from "./c2-native-accessory-readiness.js";
import type {AttachmentService} from "../tools/attachments.js";
import {C2MaterialDecision,C2MaterialReportUpload,C2MaterialReportSelection,C2StyleLabelEvidence,type C2NativeCuttingReadiness} from "./c2-native-cutting-readiness.js";
import {C2BulkDispatch,C2BulkComplete,type C2NativeBulkPreparation} from "./c2-native-bulk-preparation.js";
import {C2WarehouseAssignment,C2FabricReceipt,C2FabricReport,type C2NativeWarehouseFabric} from "./c2-native-warehouse-fabric.js";
import {NativePreparationMaterialInput,type NativePreparationMaterialService} from "./c2-native-preparation-material.js";
import {z} from "zod";
import type {FastifyInstance,FastifyReply,FastifyRequest} from "fastify";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {
 FormalOrderCommandSchema,FormalOrderRequestSchema,FormalOrderTimingSettingsSchema,FormalOrderApplySchema,
 FormalMerchandiserInputSchema,FormalQuotePrepareSchema,FormalQuoteIeSchema,FormalQuoteMaterialSchema,FormalQuoteMaterialUnitSchema,FormalBudgetDraftSchema,
} from "@dx-rework/contracts/first-development-formal";
import {QuotationConfirmationSchema} from "@dx-rework/contracts/first-development-quotation";
import {SaveFirstInstructionDraftSchema} from "@dx-rework/contracts/first-development-instruction";
import type {FirstInstructionDraftService} from "./first-instruction-draft.js";
import {PublishBudgetSchema} from "@dx-rework/contracts/first-development-budget";
import type {FormalOrderService} from "./formal-order-service.js";
import type {FormalCommercialService} from "./formal-commercial-service.js";

const parse=<T,>(schema:z.ZodType<T>,value:unknown):T=>{
 const result=schema.safeParse(value);
 if(!result.success)throw new ApplicationError("VALIDATION_ERROR",result.error.issues[0]?.message??"请核对正式订单资料",400);
 return result.data;
};
const id=(request:FastifyRequest,name:string)=>parse(z.uuid(),(request.params as Record<string,unknown>)[name]);
const key=(request:FastifyRequest)=>typeof request.headers["idempotency-key"]==="string"?request.headers["idempotency-key"]:"";
const noStore=(reply:FastifyReply)=>reply.header("cache-control","private, no-store");

export function registerFormalOrderRoutes(app:FastifyInstance,deps:{orders:FormalOrderService;commercial:FormalCommercialService;instruction?:FirstInstructionDraftService;preparationMaterial?:NativePreparationMaterialService;warehouseFabric?:C2NativeWarehouseFabric;bulkPreparation?:C2NativeBulkPreparation;cuttingReadiness?:C2NativeCuttingReadiness;warehouseCuttingReadback?:boolean;warehouseDispatch?:SourcingProductionService;technicalReportFiles?:AttachmentService;accessories?:C2NativeAccessoryReadiness},
 actor:(request:FastifyRequest,capability?:string)=>Promise<TrustedActorContext>){
 const {orders,commercial,preparationMaterial:preparation}=deps,base="/digital-production/sources/:sourceId",source=(r:FastifyRequest)=>id(r,"sourceId");
 const settings="/digital-production/formal-order-settings";
 app.get(settings,async(r,rep)=>{noStore(rep);return orders.readSettings(await actor(r,"todo:view"));});
 app.put(settings,async r=>orders.saveSettings(await actor(r,"todo:view"),parse(FormalOrderTimingSettingsSchema,r.body),key(r)));
 app.put("/digital-production/customers/:code/default-merchandiser",async r=>{
  const code=parse(z.string().trim().min(1).max(100),(r.params as {code:unknown}).code);
  return orders.setPrimary(await actor(r,"todo:view"),code,parse(FormalMerchandiserInputSchema,r.body).merchandiserId,key(r));
 });
 app.get(base+"/formal-order",async(r,rep)=>{noStore(rep);const result=await orders.context(await actor(r),source(r));
  return {...result,...(preparation&&result.order&&await preparation.hasAdoptedOrder(result.order.productionOrderId)?{preparationMaterialEnabled:true}:{})};});
 app.post(base+"/formal-order/check",async(r,rep)=>{noStore(rep);return orders.preview(await actor(r),source(r),parse(FormalOrderCommandSchema,r.body));});
 app.post(base+"/confirm",async r=>{
  const result=await orders.confirm(await actor(r),source(r),parse(FormalOrderCommandSchema,r.body),key(r));
  return {...result,...(preparation&&await preparation.hasAdoptedOrder(result.productionOrderId)?{preparationMaterialEnabled:true}:{})};
 });
 app.post(base+"/formal-order/time-request",async r=>orders.request(await actor(r),source(r),parse(FormalOrderRequestSchema,r.body),key(r)));
 const approval="/digital-production/formal-order/time-requests/:requestId";
 app.get(approval,async(r,rep)=>{noStore(rep);return orders.readRequest(await actor(r,"todo:view"),id(r,"requestId"));});
 app.post(approval+"/apply",async r=>orders.resolve(await actor(r,"todo:view"),id(r,"requestId"),parse(FormalOrderApplySchema,r.body),key(r),"apply"));
 app.post(approval+"/withdraw",async r=>orders.resolve(await actor(r,"todo:view"),id(r,"requestId"),parse(FormalOrderApplySchema,r.body),key(r),"withdraw"));

 const commercialActor=(r:FastifyRequest)=>actor(r,"digital_production:view");
 app.get("/digital-production/quotations",async(r,rep)=>{noStore(rep);return commercial.list(await commercialActor(r));});
 app.get(base+"/quotation",async(r,rep)=>{noStore(rep);const result=await commercial.read(await commercialActor(r),source(r));
  return {...result,...(preparation&&result.permissions.merch&&await preparation.hasAdoptedOrder(result.productionOrderId)?{preparationMaterialEnabled:true}:{})};});
 app.put(base+"/quotation/assignment",async r=>commercial.prepare(await commercialActor(r),source(r),parse(FormalQuotePrepareSchema,r.body),key(r)));
 app.put(base+"/quotation/ie-price",async r=>commercial.savePrice(await commercialActor(r),source(r),parse(FormalQuoteIeSchema,r.body),key(r),"ie"));
 app.put(base+"/quotation/material-price",async r=>commercial.savePrice(await commercialActor(r),source(r),parse(FormalQuoteMaterialSchema,r.body),key(r),"material"));
 app.put(base+"/quotation/material-unit",async r=>commercial.adoptMissingPricingUnit(await commercialActor(r),source(r),parse(FormalQuoteMaterialUnitSchema,r.body),key(r)));
 app.post(base+"/quotation/confirm",async r=>commercial.confirm(await commercialActor(r),source(r),parse(QuotationConfirmationSchema,r.body),key(r)));
 if(preparation){
  const handoff=`${base}/production-readiness/materials`;
  const investment="/digital-production/orders/:orderId/production-readiness/materials";
  app.get(handoff,async(r,rep)=>{noStore(rep);return preparation.read(await actor(r),{kind:"source",id:source(r)});});
  app.post(handoff,async(r,rep)=>{noStore(rep);return preparation.record(await actor(r),{kind:"source",id:source(r)},parse(NativePreparationMaterialInput,r.body),key(r));});
  app.get(investment,async(r,rep)=>{noStore(rep);return preparation.read(await commercialActor(r),{kind:"order",id:id(r,"orderId")});});
  app.post(investment,async(r,rep)=>{
   noStore(rep);const trusted=await commercialActor(r),orderId=id(r,"orderId");
   if(deps.accessories&&z.object({kind:z.literal("accessories_ready")}).safeParse(r.body).success)
    return deps.accessories.record(trusted,orderId,parse(C2AccessoryRecord,r.body),key(r));
   return preparation.record(trusted,{kind:"order",id:orderId},parse(NativePreparationMaterialInput,r.body),key(r));
  });
  if(deps.accessories)app.get("/digital-production/orders/:orderId/production-readiness/accessories",async(r,rep)=>{
   noStore(rep);return deps.accessories!.read(await commercialActor(r),id(r,"orderId"));
  });
 }
 const warehouse=deps.warehouseFabric;
 if(warehouse){
  const order=(r:FastifyRequest)=>id(r,"orderId");
  const readiness="/digital-production/orders/:orderId/production-readiness";
  const bulk="/digital-production/orders/:orderId/bulk-preparation";
  app.get("/digital-production/warehouse/receipts",async(r,rep)=>{noStore(rep);return {...await warehouse.list(await commercialActor(r),Boolean(deps.accessories)),...(deps.bulkPreparation&&deps.technicalReportFiles?{nativePreshrink:true}:{})};});
  app.get(readiness+"/warehouse-receipt-work",async(r,rep)=>{noStore(rep);return warehouse.read(await commercialActor(r),order(r));});
  app.post(readiness+"/warehouse-receipts",async(r,rep)=>{noStore(rep);return warehouse.receive(await commercialActor(r),order(r),parse(C2FabricReceipt,r.body),key(r));});
  app.put(readiness+"/responsibility",async(r,rep)=>{noStore(rep);return warehouse.assign(await commercialActor(r),order(r),parse(C2WarehouseAssignment,r.body),key(r));});
  app.get(bulk,async(r,rep)=>{
   noStore(rep);const trusted=await commercialActor(r),id=order(r),view=await warehouse.read(trusted,id,Boolean(deps.warehouseCuttingReadback),Boolean(deps.accessories));
   // Stopping publication must not hide a snapshot that was already published.
   const published=await deps.instruction?.readPublished(trusted,id);
   const baseView={...view,...(deps.warehouseDispatch&&trusted.actorRoles.includes("warehouse_receiver")&&view.responsibility.warehouseWorkerId===trusted.actorId&&view.canRecord?{nativeFactoryDispatch:true}:{}),...(published&&deps.bulkPreparation?{nativePreparationEnabled:true}:{}),
    ...(deps.cuttingReadiness?{nativeCuttingReadiness:true}:{}),...(deps.bulkPreparation&&deps.technicalReportFiles?{nativePreshrink:true}:{})};
   return published===undefined||(published===null&&deps.instruction?.publishMode!=="enabled")
    ?baseView:{...baseView,publishedInstruction:published};
  });
  app.post(bulk+"/fabric-report",async(r,rep)=>{noStore(rep);return warehouse.inspect(await commercialActor(r),order(r),parse(C2FabricReport,r.body),key(r));});
 }
 const instruction=deps.instruction;
 const dispatch=deps.warehouseDispatch;
 if(dispatch){
   const base="/digital-production/orders/:orderId/factory-flow/dispatch";
   app.get(base,async(r,rep)=>{noStore(rep);return dispatch.nativeDispatchState(await commercialActor(r),id(r,"orderId"));});
   app.post(base,async(r,rep)=>{noStore(rep);return dispatch.dispatchNative(await commercialActor(r),id(r,"orderId"),parse(C2DispatchInput,r.body),key(r));});
 }
 const prep=deps.bulkPreparation;
 if(prep){
  const order=(r:FastifyRequest)=>id(r,"orderId");
  const base="/digital-production/orders/:orderId/bulk-preparation";
  if(deps.technicalReportFiles){
   app.get("/digital-production/warehouse/preshrink",async(r,rep)=>{noStore(rep);return prep.listPreshrink(await commercialActor(r));});
   app.get(base+"/preshrink",async(r,rep)=>{noStore(rep);return prep.readPreshrink(await commercialActor(r),order(r));});
  }
  app.get(base+"/dispatch",async(r,rep)=>{noStore(rep);return prep.read(await commercialActor(r),order(r));});
  app.put(base+"/dispatch",async(r,rep)=>{noStore(rep);return prep.allocate(await commercialActor(r),order(r),parse(C2BulkDispatch,r.body),key(r));});
  app.post(base+"/complete",async(r,rep)=>{noStore(rep);return prep.complete(await commercialActor(r),order(r),parse(C2BulkComplete,r.body),key(r));});
 }
 const cuttingReadiness=deps.cuttingReadiness;
 if(cuttingReadiness){
  const order=(r:FastifyRequest)=>id(r,"orderId"),base="/digital-production/orders/:orderId/bulk-preparation/cutting-readiness";
  app.get(base,async(r,rep)=>{noStore(rep);return cuttingReadiness.read(await commercialActor(r),order(r));});
  app.post(base+"/material-decision",async(r,rep)=>{noStore(rep);return cuttingReadiness.material(await commercialActor(r),order(r),parse(C2MaterialDecision,r.body),key(r));});
  app.post(base+"/style-label",async(r,rep)=>{noStore(rep);return cuttingReadiness.label(await commercialActor(r),order(r),parse(C2StyleLabelEvidence,r.body),key(r));});
  const files=deps.technicalReportFiles;
  if(files){
   app.post(base+"/report-upload-intents",async(r,rep)=>{
    const actor=await commercialActor(r),{materialId,instructionVersion,...upload}=parse(C2MaterialReportUpload,r.body);
    return rep.code(201).send(await files.createMaterialReportUploadIntent(actor,upload,cuttingReadiness.reportUploadScope(actor,order(r),{materialId,instructionVersion})));
   });
   app.post(base+"/reports/:attachmentId/finalize",async(r,rep)=>{
    noStore(rep);
    const actor=await commercialActor(r),selection=parse(C2MaterialReportSelection,r.body);
    return files.finalize(actor,id(r,"attachmentId"),cuttingReadiness.reportUploadScope(actor,order(r),selection));
   });
   app.get(base+"/reports/:attachmentId/download",async(r,rep)=>{
    noStore(rep);
    const actor=await commercialActor(r),attachmentId=id(r,"attachmentId");
    const grant=await files.createDownloadIntent(actor,attachmentId,binding=>binding.entityType==="digital_development"
     ?cuttingReadiness.canReadReport(actor,order(r),attachmentId):Promise.resolve(false),"attachment",undefined,{requireBound:true});
    return rep.redirect(grant.downloadUrl);
   });
  }
 }
 if(instruction){
  const path="/digital-production/orders/:orderId/instruction";
  app.get("/todos/merchandiser/orders",async(r,rep)=>{
   noStore(rep);
   return instruction.merchandiserOrders(await actor(r,"todo:view"),parse(z.object({
    page:z.coerce.number().int().min(1).max(100000).default(1),search:z.string().trim().max(100).default(""),
   }).strict(),r.query));
  });
  app.get(path+"/published",async(r,rep)=>{
   noStore(rep);
   const trusted=await actor(r,"todo:view");
   const {version}=parse(z.object({version:z.coerce.number().int().positive().max(2147483647)}).strict(),r.query);
   return instruction.readMerchandiserPublication(trusted,id(r,"orderId"),version);
  });
  if(instruction.publishMode!=="off")app.post(path+"/publish",async(r,rep)=>{
   noStore(rep);return instruction.publish(await actor(r),id(r,"orderId"),parse(PublishFirstInstructionSchema,r.body),key(r));
  });
  app.get(path,async(r,rep)=>{noStore(rep);return instruction.read(await commercialActor(r),id(r,"orderId"));});
  app.put(path,async(r,rep)=>{noStore(rep);return instruction.save(await commercialActor(r),id(r,"orderId"),parse(SaveFirstInstructionDraftSchema,r.body),key(r));});
 }
 const budget="/digital-production/orders/:orderId/budget";
 const fromOrder=async(r:FastifyRequest)=>commercial.sourceByOrderId(id(r,"orderId"));
 app.get(budget,async(r,rep)=>{noStore(rep);return commercial.readBudget(await commercialActor(r),await fromOrder(r));});
 app.put(budget,async r=>commercial.saveBudget(await commercialActor(r),await fromOrder(r),parse(FormalBudgetDraftSchema,r.body),key(r)));
 app.post(budget+"/publish",async r=>commercial.publish(await commercialActor(r),await fromOrder(r),parse(PublishBudgetSchema,r.body),key(r)));
}

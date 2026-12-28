import {costLocked,assertCostEditable,checkCostInputs} from './final-cost-lock.js';
import {readDevelopmentCustomer} from './development-customer-identity.js';
import {independentBoardPublicationBasis,prepareBoardPublication} from './development-board-publication.js';
import {activateDevelopmentDraft,developmentSourceLifecycle,preorderDraftOrder,nativeWorkbenchPreorderPublication,workbenchPreorderPublication} from './development-source-lifecycle.js';
import {effectiveMaterialDocument} from './development-current-materials.js';
import {currentPreparationMaterials,preparationContext,preparationMaterialHistory} from './preparation-material-repository.js';
import {validateSpecialCraftChoices} from './special-craft-library.js';
import {developmentRevisionSource,inheritedDevelopmentFile} from './development-revision-source.js';
import {boardRevisionRoute,isBoardRevisionRound} from './development-board-revision-route.js';
import {acceptanceBusinessContext,assertAcceptanceAssignee,observedBusinessTime,businessNow,ContextBusinessClock} from '../acceptance-clock/business-time.js';
import {validateAuxiliaryReferences} from '../access/auxiliary-catalog-service.js';
import {DevelopmentAmendmentService} from "./development-amendment-service.js";
import {developmentDraftForSave,validateDevelopmentMaterialPlan,withDevelopmentMaterialLineTotal,withDevelopmentMaterialLineTotals} from "./development-document-format.js";
import type {SaveDevelopmentAmendment,SubmitDevelopmentAmendment} from "@dx-rework/contracts/digital-development-amendments";
import {effectiveVerificationDocument} from "./development-material-verification.js";
import {documentMetadata} from "./document-metadata.js";
import {developmentDocumentSnapshot,developmentSnapshotContainsFile,developmentPublishedVersions} from './development-document-snapshot.js';
import {developmentPrintDetails} from './development-print-details.js';
import {readDevelopmentOrderRush} from './development-order-rush.js';
import {readDevelopmentMaterialSuppliers,validateDevelopmentMaterialSuppliers} from './development-material-suppliers.js';
import {materialReadiness} from "./development-material-readiness.js";
import { developmentOrderPayload,InitialCustomerOrderDraftSchema,beijingCalendarDate,formalPoDateIssues,initialCustomerDateErrors,minimumInitialCustomerDate } from "@dx-rework/contracts/digital-production";
import {developmentDocumentRow,developmentRoundsAvailable,readDevelopmentWorkbenchBasics} from "./development-round-repository.js";
import {isCustomerFeedbackEvidence,onlyNewBoardTaskAccess} from './development-workbench-board-brief.js';
import {DevelopmentRouteService} from "./development-route-service.js";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { fabricTypeIssues,ConvertDevelopmentPreorderSchema,type ConvertDevelopmentPreorder,isDevelopmentMaterialPlaceholder,hasDevelopmentMaterialPricing,SaveDevelopmentDesignerCorrectionSchema,type SaveDevelopmentDesignerCorrection,SaveDevelopmentWorkbenchBasicsSchema,type SaveDevelopmentWorkbenchBasics,DevelopmentSubmissionReceiptQuerySchema,DevelopmentSubmissionReceiptSchema,developmentAuxiliaryPlanningPublishIssues,creationOrderIssues,developmentCreationBasicsIssues,developmentPreparationQuantityIssues,projectDevelopmentSewingRows,developmentPublishErrors,usesDevelopmentMaterialPlanning,withoutDevelopmentAlternateSizeDraft, type DevelopmentDocument, type DevelopmentMaterialEvent, type DevelopmentSheet, type DevelopmentPublishedVersion, type DevelopmentSubmissionOperation } from "@dx-rework/contracts/digital-development";
import { isRootActor } from "../access/business-authority.js";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";
import { DigitalProductionAccessPolicy, digitalForbidden, digitalNotFound } from "./access-policy.js";
import { DigitalProductionTaskService } from "./task-service.js";
import { captureDevelopmentSla, developmentSlaPlan,developmentSlaRoute,developmentWorkflowVersion } from "./development-sla-enrollment.js";
import {developmentOccurrence} from './development-occurrence.js';
import {captureDevelopmentTimeline} from './fixed-development-adoption.js';
import type { BusinessClock } from "@dx-rework/domain/business-clock";
import {orderTimeAdmission,approvedOrderTimeSource,acceptsNewOrderTime} from './order-time-admission.js';
import {automaticOrderTime} from './order-time-automatic.js';
import {changeProductionMaterial} from "./development-production-change.js";
import {ProductionCraftChangeSchema,type ProductionCraftChange} from '@dx-rework/contracts/digital-development';
import {currentCraftRanges} from "./production-craft-scope.js";
import {designerTrials} from './production-trials.js';
import {changeProductionCraft} from './production-trial-service.js';
import {productionImpact} from "./production-change-impact.js";
import {productionLines,productionMaterialScopes} from "./production-change-scope.js";
import {ChangeProductionMaterialSchema,type ChangeProductionMaterial} from "@dx-rework/contracts/digital-development";
import {assembleQuotation} from './quotation-assembly.js';
import {withoutDevelopmentPrices} from './development-commercial-fields.js';
import {ProductionReadinessService} from './production-readiness-service.js';
import {assertWholeOrderActive,wholeSourceActive} from './whole-order-visibility.js';
import {captureTechnicalEnrollment,captureTechnicalRound} from './development-cycle-evidence.js';
import {captureDeferredDevelopmentRoute} from './development-native-route.js';
import {digitalSlaDefaults} from '@dx-rework/contracts/digital-sla';
import {OrderNumberRepository} from './order-number-repository.js';
import {bindFirstDevelopmentNumber} from './development-first-publish-number.js';
import {assertDevelopmentOrderBasicsEditable,developmentOrderBasicsFields,developmentOrderBasicsLocked} from './development-final-customer-lock.js';
import {PoCustomerDateService} from './po-customer-date-service.js';

import {DevelopmentPrintSheetService} from './development-print-sheet-service.js';

type Database = Pick<Pool | PoolClient, "query">;
const conflict = (message: string): never => { throw new ApplicationError("DEVELOPMENT_CONFLICT", message, 409); };
export class DigitalDevelopmentService {
  constructor(private readonly database: Pool, private readonly creationEnabled: boolean, private readonly patternOrders?:PatternRoomOrderService, private readonly now:()=>Date=()=>new Date(), private readonly businessClock?:BusinessClock,private readonly transactionClient?:PoolClient) {}
  printSheets(){return new DevelopmentPrintSheetService(this.database,this);}
  inTransaction(client:PoolClient){return new DigitalDevelopmentService(this.database,this.creationEnabled,this.patternOrders,this.now,this.businessClock,client);}
  private async source(db: Database, actor: TrustedActorContext, sourceId: string, write = false) {
    const source = (await db.query("SELECT s.*,u.display_name AS designer_name FROM digital_production_sources s JOIN app_users u ON u.id=s.created_by WHERE s.source_id=$1", [sourceId])).rows[0] ?? digitalNotFound();
    const originalDesigner=actor.actorRoles.includes("sample_designer")&&source.created_by===actor.actorId;
    const owner = isRootActor(actor) || (originalDesigner && (actor.authorizationCapabilities ?? []).includes("pattern_room:orders:create")) || await approvedOrderTimeSource(db,actor,sourceId);
    const lifecycle=await developmentSourceLifecycle(db,sourceId);
    if(lifecycle?.is_draft&&!isRootActor(actor)){
      const mayRead=originalDesigner?await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'sample_designer'):owner;
      if(!mayRead)digitalNotFound();
    }
    if (write) { if (!this.creationEnabled || !owner) digitalForbidden(); }
    else if (!await new DigitalProductionAccessPolicy(db).allowed(actor, "source", sourceId, "technical")) {
      const tasks = (await db.query("SELECT task_id FROM digital_production_task_access WHERE source_id=$1", [sourceId])).rows;
      let visible = false;
      for (const task of tasks) if (await new DigitalProductionAccessPolicy(db).allowed(actor, "task", task.task_id, "technical")) { visible = true; break; }
      if (!visible) digitalNotFound();
    }
    return { ...source, lifecycle, can_edit: owner && this.creationEnabled, can_view_order_draft: owner || Boolean(lifecycle?.is_draft&&originalDesigner) };
  }
  async authorizeUpload(actor: TrustedActorContext, sourceId: string) { await this.source(this.database, actor, sourceId, true); }
  async materialSuppliers(actor:TrustedActorContext,search:string,kind?:"面料"|"辅料"){
    if(!this.creationEnabled||!isRootActor(actor)&&!await new DigitalProductionAccessPolicy(this.database).activeRole(actor.actorId,'sample_designer'))digitalForbidden();
    return readDevelopmentMaterialSuppliers(this.database,search,kind);
  }
  async authorizeAttachmentRead(actor:TrustedActorContext,sourceId:string){await this.source(this.database,actor,sourceId);}
  async canDownload(actor: TrustedActorContext, sourceId: string, attachmentId: string,db:Database=this.database): Promise<boolean> {
    await this.source(db, actor, sourceId);
    if(await onlyNewBoardTaskAccess(db,actor,sourceId)&&await isCustomerFeedbackEvidence(db,sourceId,attachmentId))return false;
    return Boolean((await db.query("SELECT 1 FROM digital_development_attachment_bindings WHERE source_id=$1 AND attachment_id=$2", [sourceId, attachmentId])).rowCount)||await inheritedDevelopmentFile(db,sourceId,attachmentId);
  }
  private async originalRevisionPrintDetails(db:Database,actor:TrustedActorContext,selection:Parameters<typeof developmentPrintDetails>[1],revision:DevelopmentSheet['revisionSource']){
    const details=await developmentPrintDetails(db,selection,revision);
    if(details.printRevision&&revision&&await new DigitalProductionAccessPolicy(db).allowed(actor,'source',revision.rootSourceId,'technical')){
      const number=(await db.query<{design_style_no:string|null}>('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[revision.rootSourceId])).rows[0]?.design_style_no;
      if(number)details.printRevision.motherOrderNumber=number;
    }
    return details;
  }
  private async readSnapshot<T>(read:(db:PoolClient)=>Promise<T>,existing?:PoolClient):Promise<T>{
    if(existing)return read(existing);
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result=await read(db);
      await db.query('COMMIT');
      return result;
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async publishedVersion(actor:TrustedActorContext,sourceId:string,roundNumber:number,documentVersion:number,client?:PoolClient):Promise<DevelopmentPublishedVersion>{
    return this.readSnapshot(async db=>{
      const source=await this.source(db,actor,sourceId);
      const snapshot=await developmentDocumentSnapshot(db,sourceId,roundNumber,documentVersion,Boolean(source.workbench_generated_number&&await nativeWorkbenchPreorderPublication(db,sourceId)))??digitalNotFound();
      let document=withoutDevelopmentAlternateSizeDraft(snapshot.document);
      if(!source.can_view_order_draft){document={...document};delete document.customerOrderDraft;document=withoutDevelopmentPrices(document);}
      const metadata=await documentMetadata(db,snapshot.metadataRecord);
      const details=await this.originalRevisionPrintDetails(db,actor,{
        sourceId,round:roundNumber,documentVersion,designerId:source.created_by,asOf:observedBusinessTime(this.now).now,
      },await developmentRevisionSource(db,sourceId));
      const result={sourceId,designStyleNo:source.design_style_no,temporaryStyleNo:source.temporary_style_no,
        ...await readDevelopmentCustomer(db,source.customer_code,document),
        developmentType:source.development_type,designerName:source.designer_name,roundNumber,documentVersion,document,publishedAt:metadata.published.at,metadata,...details,
        ...(source.workbench_generated_number?{numberedIdentity:{orderNumber:source.design_style_no??null}}:{})};
      return result;
    },client);
  }
  async publishedVersions(actor:TrustedActorContext,sourceId:string,page=1,q=''){
    if(!Number.isSafeInteger(page)||page<1||page>1_000_000||q.length>100)throw new ApplicationError('VALIDATION_ERROR','请核对资料记录页码和查询条件',400);
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const source=await this.source(db,actor,sourceId);
      const result=await developmentPublishedVersions(db,sourceId,page,q.trim(),Boolean(source.workbench_generated_number&&await nativeWorkbenchPreorderPublication(db,sourceId)));
      await db.query('COMMIT');return result;
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async canDownloadVersion(actor:TrustedActorContext,sourceId:string,roundNumber:number,documentVersion:number,attachmentId:string,client?:PoolClient){
    return this.readSnapshot(async db=>{
      const source=await this.source(db,actor,sourceId);
      const snapshot=await developmentDocumentSnapshot(db,sourceId,roundNumber,documentVersion,Boolean(source.workbench_generated_number&&await nativeWorkbenchPreorderPublication(db,sourceId)))??digitalNotFound();
      return developmentSnapshotContainsFile(snapshot,attachmentId)&&await this.canDownload(actor,sourceId,attachmentId,db);
    },client);
  }
  private async draftDocumentOrigin(db:Database,sourceId:string,source:{created_at:Date|string;draft_reserved?:boolean|null}){
    if(!acceptanceBusinessContext())return source.created_at;
    if(source.draft_reserved)return observedBusinessTime(this.now).now;
    return (await db.query('SELECT business_time FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision LIMIT 1',[sourceId])).rows[0]?.business_time?.now??source.created_at;
  }
  async saveWorkbenchBasics(actor:TrustedActorContext,sourceId:string,raw:SaveDevelopmentWorkbenchBasics,key:string){
    const input=SaveDevelopmentWorkbenchBasicsSchema.parse(raw);
    return this.command(actor,sourceId,'workbench_basics',key,input,async db=>{
      await assertWholeOrderActive(db,'source',sourceId);
      await assertDevelopmentOrderBasicsEditable(db,sourceId);
      const sheet=await this.read(actor,sourceId,db);
      if(!sheet.canEdit)digitalForbidden();
      if(!sheet.document?.workbenchSheet||!(sheet.status==='published'||sheet.preorderPublication)||
         sheet.version!==input.documentVersion||(sheet.roundNumber??1)!==input.roundNumber)
        conflict('本单有效版单已更新，请核对后再编辑基础信息');
      const prior=await readDevelopmentWorkbenchBasics(db,sourceId,input.roundNumber,input.documentVersion);
      if((prior?.revision??0)!==input.expectedRevision)conflict('基础信息已更新，请核对后再保存');
      const brand=prior?.brand??sheet.document!.workbenchSheet!.brand;
      if(input.brand!==brand)conflict('发布后不能从基础资料更换客户');
      const basics={brand,referenceNote:input.referenceNote,revision:input.expectedRevision+1};
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,'development_workbench_basics_saved','digital_development',$4,$5,$6)`,
      [randomUUID(),actor.requestId,actor.actorId,sourceId,JSON.stringify(prior??{
        brand:sheet.document!.workbenchSheet!.brand,referenceNote:sheet.document!.workbenchSheet!.referenceNote,revision:0,
      }),JSON.stringify({roundNumber:input.roundNumber,documentVersion:input.documentVersion,basics})]);
      return basics;
    },async db=>{
      if(isRootActor(actor))return;
      const owner=(await db.query("SELECT created_by FROM digital_production_sources WHERE source_id=$1",[sourceId])).rows[0]?.created_by;
      if(owner!==actor.actorId||!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'sample_designer'))digitalForbidden();
    });
  }
  private async productionBlock(db:PoolClient,sourceId:string):Promise<'paused'|'cancelled'|undefined>{
    const state=(await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=$1",[sourceId])).rows[0]?.state;
    return !state||state==='active'?undefined:state==='paused'?'paused':'cancelled';
  }
  private async authorizeProductionChange(db:PoolClient,actor:TrustedActorContext,sourceId:string){
    const source=(await db.query("SELECT created_by FROM digital_production_sources WHERE source_id=$1",[sourceId])).rows[0];
    const root=isRootActor(actor)&&(await db.query("SELECT access_is_root_actor($1) AS ok",[actor.actorId])).rows[0]?.ok;
    if(!this.creationEnabled||!root&&(source?.created_by!==actor.actorId||!actor.actorRoles.includes('sample_designer')||
        !await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'sample_designer')))digitalForbidden();
    await assertWholeOrderActive(db,'source',sourceId);
    const preorder=await nativeWorkbenchPreorderPublication(db,sourceId);
    // "converted" identifies a development-to-preorder origin. Only the
    // linked production order establishes formal status for a native preorder.
    if(preorder&&!(await db.query("SELECT 1 FROM digital_production_orders WHERE source_id=$1",[sourceId])).rowCount)
      conflict("预下单不能增减生产信息");
    const blocked=await this.productionBlock(db,sourceId);
    if(blocked==='paused')throw new ApplicationError('PRODUCTION_CHANGE_PAUSED','订单已暂停，暂不能增减',409);
    if(blocked)throw new ApplicationError('PRODUCTION_CHANGE_CANCELLED','订单已取消，仅可查看',409);
  }
  async changeProductionCraft(actor:TrustedActorContext,sourceId:string,raw:ProductionCraftChange,key:string){
    const input=ProductionCraftChangeSchema.parse(raw);
    return this.command(actor,sourceId,'production_craft',key,input,
      db=>changeProductionCraft(db,this.database,actor,sourceId,input),db=>this.authorizeProductionChange(db,actor,sourceId));
  }
  async changeProductionMaterial(actor:TrustedActorContext,sourceId:string,raw:ChangeProductionMaterial,key:string){
    const input=ChangeProductionMaterialSchema.parse(raw);
    return this.command(actor,sourceId,'production_material',key,input,
      db=>changeProductionMaterial(db,this.database,actor,sourceId,input),db=>this.authorizeProductionChange(db,actor,sourceId));
  }
  async correctDesignerDocument(actor:TrustedActorContext,sourceId:string,raw:SaveDevelopmentDesignerCorrection,key:string){
    const input=SaveDevelopmentDesignerCorrectionSchema.parse(raw);
    return this.command(actor,sourceId,'designer_document_correction',key,input,async db=>{
      await assertWholeOrderActive(db,'source',sourceId);
      const scope=(await db.query(`SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=$1`,[sourceId])).rows[0];
      if(scope&&scope.state!=='active')conflict('本单暂停或取消，不能订正资料');
      const basis=await developmentDocumentRow(db,sourceId);
      const preorder=await nativeWorkbenchPreorderPublication(db,sourceId);
      if(!basis?.document||!(basis.status==='published'||preorder)
        ||basis.round_number!==input.roundNumber||basis.latest_round_number!==input.roundNumber||basis.version!==input.expectedDocumentVersion)
        conflict('当前资料版本或轮次已变化，请核对实际原版后再订正');
      if((await db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount&&input.materialQuantities?.length)
        conflict('本单已正式确认，采购数量请从原投料更正入口办理');
      const original=basis.document as DevelopmentDocument,document=structuredClone(original);
      const changes:Array<{field:string;materialId?:string;before:string;after:string}>=[];
      const notes=await readDevelopmentWorkbenchBasics(db,sourceId,input.roundNumber,input.expectedDocumentVersion);
      const fields=original.workbenchSheet??{version:1 as const,styleName:'',brand:'',referenceNote:'',gender:null,boardType:null,processingSelected:false,sewingRows:[]};
      for(const field of developmentOrderBasicsFields){
        const from=(field==='brand'||field==='referenceNote')?notes?.[field]??fields[field]:fields[field],value=input[field];
        if(value===undefined||value===from)continue;
        if(field==='brand')conflict('发布后不能从资料订正更换客户');
        if(field==='styleName'&&!value.trim())conflict('已登记的款式（品名）不能清空');
        changes.push({field,before:from,after:value});
      }
      if(changes.length)await assertDevelopmentOrderBasicsEditable(db,sourceId);
      if(changes.length||notes)document.workbenchSheet={...fields,...(notes?{brand:notes.brand,referenceNote:notes.referenceNote}:{}),
        ...Object.fromEntries(changes.map(({field,after})=>[field,after]))};
      for(const selected of input.materialQuantities??[]){
        const index=document.materials.findIndex(row=>row.materialId===selected.materialId);
        const previous=document.materials[index]??conflict('原材料不存在，不可新增或替代材料');
        if(!previous.name.trim())conflict('原材料不存在或尚无真实品名，不可在本次订正新增或替代材料');
        const next={...previous};
        for(const field of ['quantity','quantityUnit'] as const){
          const value=selected[field]?.trim(),from=previous[field]?.trim()??'';
          if(value===undefined||value===from)continue;
          if(from||!value)conflict('此处只补缺失的原备料数量或单位，变更已登记资料请从原投料更正办理');
          if(field==='quantityUnit'&&previous.pricingUnit&&previous.pricingUnit.trim()!==value)
            conflict('原价单位与拟补单位不同，请核对原投料和报价依据');
          changes.push({field,materialId:selected.materialId,before:from,after:value});next[field]=value;
        }
        const issues=developmentPreparationQuantityIssues({materials:[next]},true);
        if(issues.length)throw new ApplicationError('VALIDATION_ERROR',issues.map(issue=>issue.message).join('；'),400);
        if(next.quantityUnit!==previous.quantityUnit){
          const mismatch=(await db.query(`WITH latest AS(
           SELECT DISTINCT ON(record_id) body,state FROM digital_preparation_material_versions
           WHERE resource_kind='source' AND resource_id=$1 AND kind='material_investment' ORDER BY record_id,version DESC
          ) SELECT 1 FROM latest, LATERAL jsonb_array_elements(COALESCE(body->'quantities','[]')) item
          WHERE state IN('partial','ready') AND item->>'materialId'=$2 AND item->>'unit' IS DISTINCT FROM $3 LIMIT 1`,
          [sourceId,selected.materialId,next.quantityUnit])).rowCount;
          if(mismatch)conflict('原投料已登记不同的实际单位，请走原投料更正；未改变原批次');
        }
        // Older sheets can carry an exact accessory price without a supplier catalog.
        // Calculate only the newly completed line, never other rows or the original version.
        if(next.quantity!==previous.quantity||next.quantityUnit!==previous.quantityUnit){
          document.materials[index]=withDevelopmentMaterialLineTotal(next,!!document.materialSupplierCatalog||next.category==='辅料');
        }
      }
      if(!changes.length)conflict('没有可保存的资料订正');
      await checkCostInputs(db,actor,sourceId,original,document);
      const id=randomUUID(),eventId=randomUUID(),version=(await db.query(`SELECT greatest(
        (SELECT version FROM digital_development_documents WHERE source_id=$1),
        (SELECT max(document_version) FROM digital_development_rounds WHERE source_id=$1),
        (SELECT max(document_version) FROM digital_development_amendments WHERE source_id=$1))::integer+1 AS version`,[sourceId])).rows[0]!.version as number;
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,'development_designer_correction','digital_development',$4,$5,$6)`,
        [eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({version:input.expectedDocumentVersion}),
         JSON.stringify({version,round:input.roundNumber,changes,reason:input.reason})]);
      await db.query(`INSERT INTO digital_development_amendments(amendment_id,source_id,round_number,document_version,base_document_version,
        amendment_kind,correction_event_id,document,reason,changes,published_by)
        VALUES($1,$2,$3,$4,$5,'designer_correction',$6,$7,$8,$9,$10)`,
        [id,sourceId,input.roundNumber,version,input.expectedDocumentVersion,eventId,JSON.stringify(document),input.reason,JSON.stringify(changes),actor.actorId]);
      return {sourceId,roundNumber:input.roundNumber,version};
    },async db=>{
      const owner=(await db.query('SELECT created_by FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.created_by;
      const root=isRootActor(actor)&&(await db.query('SELECT access_is_root_actor($1) AS allowed',[actor.actorId])).rows[0]?.allowed;
      if(!root&&(owner!==actor.actorId||!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'sample_designer')))digitalForbidden();
    });
  }
  async readDocument(actor:TrustedActorContext,sourceId:string,roundNumber?:number,enableWorkbenchBasics=false,client?:PoolClient):Promise<DevelopmentSheet>{
    return this.readSnapshot(async db=>{
      const result=await this.read(actor,sourceId,db,roundNumber,true);
      const orderRush=(result.status==='published'||result.preorderPublication)
        &&(await readDevelopmentOrderRush(db,[{sourceId,orderId:null}])).has(`source:${sourceId}`);
      const basics=enableWorkbenchBasics&&result.document?.workbenchSheet&&result.version>0
        ?await readDevelopmentWorkbenchBasics(db,sourceId,result.roundNumber??1,result.version):undefined;
      const canEditCurrent=enableWorkbenchBasics&&this.creationEnabled&&result.canEdit&&Boolean(result.document)&&
        (result.status==='published'||Boolean(result.preorderPublication))&&(isRootActor(actor)||actor.actorRoles.includes('sample_designer')&&
        (await db.query("SELECT 1 FROM digital_production_sources WHERE source_id=$1 AND created_by=$2",[sourceId,actor.actorId])).rowCount&&
        await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'sample_designer'));
      const basicsLocked=Boolean(enableWorkbenchBasics&&result.status==='published'&&await developmentOrderBasicsLocked(db,sourceId));
      const basicsEditable=canEditCurrent&&!basicsLocked&&result.document?.workbenchSheet;
      const designerCorrectionEditable=canEditCurrent&&!basicsLocked&&result.status==='published';
      const canRequestCustomerDate=Boolean(enableWorkbenchBasics&&result.productionOrderId&&
        await new PoCustomerDateService(this.database).canRequestForOrder(actor,result.productionOrderId,db));
      const sales=result.numberedIdentity?.orderNumber
        ?await new OrderNumberRepository(db).boundSales(sourceId,result.numberedIdentity.orderNumber):undefined;
      const identity=result.status==='published'||result.preorderPublication
        ?await readDevelopmentCustomer(db,result.customerCode,result.document,result.productionOrderId,basics?.brand,result.preorderPublication?sourceId:undefined):{};
      const productionChange=canEditCurrent&&result.status==="published"&&(result.roundNumber??1)===(result.latestRoundNumber??1)&&
        (!result.preorderPublication||result.preorderPublication.converted||result.productionOrderId)?{
        ...await productionImpact(db,sourceId,result.productionOrderId??null),
        ...((blocked)=>blocked?{blocked}:{})(await this.productionBlock(db,sourceId)),
        trials:await designerTrials(db,sourceId),craftRanges:Object.fromEntries(await currentCraftRanges(db,sourceId,result.productionOrderId??null)),
        lines:await productionLines(db,result.productionOrderId??null),scopes:await productionMaterialScopes(db,sourceId,result.productionOrderId??null)
      }:null;
      return {...result,...identity,...(productionChange?{productionChange}:{}),...(orderRush?{orderRush:true as const}:{}),
        ...(basics?{workbenchBasics:basics}:{}),...(basicsEditable?{workbenchBasicsEditable:true as const}:{}),
        ...(basicsLocked?{workbenchBasicsLocked:true as const}:{}),
        ...(canRequestCustomerDate?{canRequestCustomerDate:true as const}:{}),
        ...(designerCorrectionEditable?{designerCorrectionEditable:true as const}:{}),
        ...(sales?{numberedSales:sales}:{})};
    },client);
  }
  async read(actor: TrustedActorContext, sourceId: string, db: Database = this.database, roundNumber?: number, includePrintDetails=false): Promise<DevelopmentSheet> {
    const source = await this.source(db, actor, sourceId);
    const adoptedPlan=await developmentSlaPlan(db,sourceId);
    const row = await developmentDocumentRow(db,sourceId,roundNumber);
    const latest=!row||(row.round_number??1)===(row.latest_round_number??1);
    const preorder=latest&&!source.lifecycle?.is_draft?await workbenchPreorderPublication(db,sourceId):null;
    const rounds=await developmentRoundsAvailable(db);
    if(roundNumber&&!row)digitalNotFound();
    const materialEvents = (await db.query(`SELECT m.event_id AS "eventId",m.material_id AS "materialId",m.action,m.expected_date::text AS "expectedDate",m.note,m.created_at AS "createdAt",
      e.occurred_at AS "occurredAt",e.payload->>'actualCompletedDate' AS "occurredDate",e.time_quality AS "timeQuality"
      FROM digital_development_material_events m LEFT JOIN digital_production_task_events e ON e.event_id=m.event_id
       AND e.resource_kind='source' AND e.resource_id=m.source_id AND e.event_kind='development_material_recorded'
      WHERE m.source_id=$1 ${rounds?"AND m.route_version=$2":""} ORDER BY m.sequence`, rounds?[sourceId,row?.round_number??1]:[sourceId])).rows;
    const productionOrderId=source.can_view_order_draft?(await db.query("SELECT production_order_id FROM digital_production_orders WHERE source_id=$1",[sourceId])).rows[0]?.production_order_id??null:null;
    const revisionSource=await developmentRevisionSource(db,sourceId);
    const canConfirmPublishedPreorder=Boolean(preorder&&source.can_edit&&!productionOrderId&&!revisionSource&&row?.document&&
      (row.round_number??1)===(row.latest_round_number??1));
    const conversionCandidate=Boolean(!preorder&&!productionOrderId&&!revisionSource&&latest&&source.can_edit&&source.design_style_no&&
      !source.lifecycle?.is_draft&&row?.status==='published'&&!row.document.customerOrderDraft?.withOrder);
    const active=(canConfirmPublishedPreorder||conversionCandidate)&&await wholeSourceActive(db,sourceId)&&!(await db.query(`SELECT 1 FROM digital_production_resource_lifecycle
      WHERE resource_kind='source' AND resource_id=$1 AND state<>'active'`,[sourceId])).rowCount;
    const confirmable=canConfirmPublishedPreorder&&active;
    let document:DevelopmentDocument|null=row?.document??null;
    if(document&&preorder?.converted&&preorder.document){
      document={...await effectiveMaterialDocument(db,sourceId,row.version,document,preorder),customerOrderDraft:preorder.document.customerOrderDraft};
    }
    if(document?.customerOrderDraft&&source.can_view_order_draft)document=developmentOrderPayload({document},"current").document;
    if(document?.customerOrderDraft&&!source.can_view_order_draft){document={...document};delete document.customerOrderDraft;}
    if(document&&!source.can_view_order_draft)document=withoutDevelopmentPrices(withoutDevelopmentAlternateSizeDraft(document));
    const unavailableDraftAttachments=source.lifecycle?.is_draft&&document?.files.length
      ?(await db.query<{id:string}>(`SELECT requested.id FROM unnest($2::uuid[]) requested(id) WHERE NOT EXISTS(
        SELECT 1 FROM digital_development_attachment_bindings b JOIN attachments a USING(attachment_id)
        WHERE b.source_id=$1 AND b.attachment_id=requested.id AND a.status='ready'
      )`,[sourceId,document.files.map(file=>file.attachmentId)])).rows.map(item=>item.id):[];
    const effectiveMaterials=row?.status==="published"&&(await db.query("SELECT to_regclass('digital_development_execution_facts') AS relation")).rows[0]?.relation?(await materialReadiness(db,sourceId,row.round_number??1,Boolean(includePrintDetails&&row.latest_round_number>row.round_number))).materials.filter(material=>!preorder?.converted||document?.materials.some(m=>m.materialId===material.materialId)):[];
    const draftDocumentDate=source.lifecycle?.is_draft
      ?document?.orderDate??beijingCalendarDate(new Date(await this.draftDocumentOrigin(db,sourceId,source)))
      :null;
    const createdTime=draftDocumentDate?null:source.lifecycle?.first_business_time?.now??(source.order_time_managed?(await db.query('SELECT created_business_time FROM digital_order_time_subjects WHERE source_id=$1',[sourceId])).rows[0]?.created_business_time?.now
      :acceptanceBusinessContext()?(await db.query('SELECT business_time FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision LIMIT 1',[sourceId])).rows[0]?.business_time?.now:null);
    // Managed sources are enrolled at creation; their first plan is frozen only
    // on publication. Do not downgrade their draft editor while that plan is absent.
    // An existing plan remains authoritative for historical sources.
    const timelineSchemaVersion=adoptedPlan?.timeline_schema_version??(source.order_time_managed?2:undefined);
    const forecastOnly=!isRootActor(actor)&&(Boolean(adoptedPlan)||usesDevelopmentMaterialPlanning(document));
    const forecastState=forecastOnly&&source.can_edit&&row?.status==='published'?(await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=$1",[sourceId])).rows[0]?.state:undefined;
    const details=includePrintDetails&&row?.status==='published'?await this.originalRevisionPrintDetails(db,actor,{
      sourceId,round:row.round_number??1,documentVersion:row.version,designerId:source.created_by,asOf:observedBusinessTime(this.now).now,
    },revisionSource):{};
    const locked=source.can_edit&&row?.status==='published'&&await costLocked(db,actor,sourceId);
    return { ...details,...(confirmable?{canConfirmPublishedPreorder:true as const}:{}),...(conversionCandidate&&active?{canConvertToPreorder:true as const}:{}),...(preorder?{preorderPublication:{at:preorder.business_time.now,documentVersion:preorder.document_version,...(preorder.converted?{converted:true as const}:{})}}:{}),...(source.workbench_generated_number?{numberedIdentity:{orderNumber:source.design_style_no??null}}:{}),...(source.workbench_numbering_deferred?{firstPublishNumbering:true as const}:{}),...(unavailableDraftAttachments.length?{unavailableDraftAttachments}:{}),orderTimeEnabled:Boolean(source.order_time_managed)||await acceptsNewOrderTime(db),...(timelineSchemaVersion===2?{timelineSchemaVersion:2 as const}:{}),revisionSource,independentRevisions:Boolean(adoptedPlan),...(draftDocumentDate?{draftDocumentDate}:{developmentCreatedDate:beijingCalendarDate(new Date(createdTime??source.created_at))}), metadata:await documentMetadata(db,row?.revision??row), materialReadiness:effectiveMaterials, sourceId, productionOrderId, designStyleNo: source.design_style_no??'', temporaryStyleNo: source.temporary_style_no, customerCode: preorderDraftOrder(preorder?.document)?.customerCode??source.customer_code,
      developmentType: source.development_type, designerName: source.designer_name, version: row?.version ?? 0, status: row?.status ?? "draft",
      document, publishedAt: row?.published_at ? new Date(row.published_at).toISOString() : null, taskId: row?.task_id ?? null,
      ...(row?.revision?.inherited?.development_materials?.roundNumber?{inheritedMaterialRound:row.revision.inherited.development_materials.roundNumber}:{}),
      ...(locked?{costLocked:true as const}:{}),
      canRevise:source.can_edit,roundNumber:row?.round_number??1,latestRoundNumber:row?.latest_round_number??1,canEdit: source.can_edit && (!row || row.round_number===row.latest_round_number), materialEvents:preorder?.converted?materialEvents.filter(event=>document?.materials.some(m=>m.materialId===event.materialId)):materialEvents,
      ...(forecastOnly?{materialForecastOnly:true}:{}),...(forecastState&&forecastState!=='active'?{materialForecastBlocked:'开发单已暂停或取消'}:{}) };
  }
  async submissionReceipt(actor:TrustedActorContext,sourceId:string,operation:DevelopmentSubmissionOperation,key:string){
    DevelopmentSubmissionReceiptQuerySchema.parse({operation,key});
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const source=await this.source(db,actor,sourceId);
      // This is the initiating actor's receipt, not a new source of document,
      // price or another actor's command visibility. Recheck current membership.
      if(!source.can_view_order_draft||!isRootActor(actor)&&!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'sample_designer'))digitalNotFound();
      const command=operation==='confirm'?`confirm-source:${sourceId}`:`development:${sourceId}:${operation}`;
      const stored=(await db.query('SELECT response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0]?.response;
      const matchingId=stored?.sourceId===sourceId?sourceId:null;
      const receipt=DevelopmentSubmissionReceiptSchema.parse(!stored?{status:'unconfirmed'}:operation==='confirm'
        ?{status:'completed',operation,sourceId:matchingId,productionOrderId:stored.productionOrderId}:operation==='publish_preorder'
        ?{status:'completed',operation,sourceId:matchingId,documentVersion:stored.version,publishedAt:stored.publishedAt}
        :{status:'completed',operation,sourceId:stored.status==='published'?matchingId:null,documentVersion:stored.version});
      await db.query('COMMIT');return receipt;
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async draftSaveReceipt(actor:TrustedActorContext,sourceId:string,key:string){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict('缺少有效操作标识');
    await this.source(this.database,actor,sourceId);
    const row=(await this.database.query<{version:number;sourceId:string}>(`SELECT response->>'sourceId' AS "sourceId",(response->>'version')::int AS version
      FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3`,[actor.actorId,`development:${sourceId}:save`,key])).rows[0];
    return {sourceId,version:row?.sourceId===sourceId?row.version:null};
  }
  private async command<T>(actor: TrustedActorContext, sourceId: string, command: string, key: string, input: unknown, action: (db: PoolClient) => Promise<T>, authorize?: (db: PoolClient)=>Promise<void>): Promise<T> {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) conflict("缺少有效操作标识");
    const db = this.transactionClient??await this.database.connect();
    try {
      if(!this.transactionClient)await db.query("BEGIN");
      // Same ordering as task adapters: lifecycle lock before source/attachment locks.
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
      await this.source(db, actor, sourceId, true);
      await db.query("SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE", [sourceId]);
      await authorize?.(db);
      const name = `development:${sourceId}:${command}`;
      const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior = (await db.query("SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3", [actor.actorId, name, key])).rows[0];
      if (prior && prior.payload_hash !== hash) {
        if (command !== "save" || prior.payload_hash !== createHash("sha256")
          .update(JSON.stringify(developmentOrderPayload(input,"legacy"))).digest("hex"))
          conflict("同一操作标识不能用于不同内容");
      }
      if(!prior&&(command==='production_material'||command==='production_craft'))await assertCostEditable(db,actor,sourceId);
      const syncQuotation=command==='production_material'||command==='save'||command==='publish'||command==='designer_document_correction';
      const quotationSource=!prior&&syncQuotation?await developmentDocumentRow(db,sourceId):undefined;
      const result = prior ? developmentOrderPayload(prior.response as T,"current") : await action(db);
      if (!prior) {
        if(syncQuotation)await assembleQuotation(db,sourceId,actor.actorId,undefined,quotationSource);
        await db.query("INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)", [actor.actorId, name, key, hash, JSON.stringify(result)]);
        await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,$4,'digital_development',$5,$6)", [randomUUID(), actor.requestId, actor.actorId, `development_${command}`, sourceId, JSON.stringify({ command, version: (result as { version?: number }).version })]);
      }
      if(!this.transactionClient)await db.query("COMMIT"); return result;
    } catch (error) { if(!this.transactionClient)await db.query("ROLLBACK"); throw error; } finally { if(!this.transactionClient)db.release(); }
  }
  async bindFiles(db: PoolClient, actor: TrustedActorContext, sourceId: string, document: DevelopmentDocument) {
    for (const file of [...document.files].sort((a,b) => a.attachmentId.localeCompare(b.attachmentId))) {
      const row = (await db.query("SELECT * FROM attachments WHERE attachment_id=$1 FOR UPDATE", [file.attachmentId])).rows[0];
      if (!row || row.status !== "ready" || !["image/jpeg","image/png","image/webp","application/pdf"].includes(row.mime_type)) conflict("附件必须是已上传完成的图片或 PDF");
      if (["款图","局部图"].includes(file.kind) && !row.mime_type.startsWith("image/")) conflict("款图和局部图请使用图片");
      if(await inheritedDevelopmentFile(db,sourceId,file.attachmentId))continue;
      if (row.entity_type ? row.entity_type !== "digital_development" || row.entity_id !== sourceId : row.uploaded_by !== actor.actorId) digitalForbidden();
      await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1", [file.attachmentId, sourceId]);
      await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [file.attachmentId, sourceId, actor.actorId]);
    }
  }
  async save(actor: TrustedActorContext, sourceId: string, input: { expectedVersion: number; document: DevelopmentDocument }, key: string,enableMaterialSuppliers=false) {
    return this.command(actor, sourceId, "save", key, input, async db => {
      const row=await developmentDocumentRow(db,sourceId);
      if ((row?.version ?? 0) !== input.expectedVersion) conflict("开发单已更新，请重新打开后再保存");
      if (row?.status === "published") conflict("已发布开发单不可覆盖，请通过复版记录实际修改");
      const source=(await db.query("SELECT created_at,design_style_no,customer_code,(to_jsonb(s)->>'draft_reserved')::boolean AS draft_reserved,(to_jsonb(s)->>'workbench_generated_number')::boolean AS workbench_generated_number,(to_jsonb(s)->>'workbench_numbering_deferred')::boolean AS workbench_numbering_deferred FROM digital_production_sources s WHERE source_id=$1",[sourceId])).rows[0];
      const catalog=Boolean(enableMaterialSuppliers&&input.document.templateConfirmed||source.workbench_generated_number||row?.document?.materialSupplierCatalog);
      const materialUsageSource=row ? row.document.materialUsageSource
        : (source.workbench_generated_number || input.document.materialUsageSource) ? 'published_pattern' : undefined;
      let incoming=input.document;
      let draftBrandNormalized=false;
      if(source.workbench_numbering_deferred){
        const draft=incoming.customerOrderDraft,order=draft?.order;
        if(!draft||!order)conflict('新建草稿须保留本单基本资料');
        const selected=order!;
        if(source.design_style_no){
          if(selected.customerCode!==(source.customer_code??'')||selected.designStyleNo!==source.design_style_no||
            incoming.workbenchSheet?.brand!==row?.document.workbenchSheet?.brand)
            conflict('已发布的客户和订单ID不能从草稿修改');
        }else{
          await assertWholeOrderActive(db,'source',sourceId);
          if(selected.designStyleNo)conflict('新草稿发布之前不能填写正式订单ID');
          const previous=row?.document.customerOrderDraft?.order;
          const brandChanged=previous?.customerCode!==selected.customerCode||row?.document.workbenchSheet?.brand!==incoming.workbenchSheet?.brand;
          if(brandChanged&&(await db.query("SELECT 1 FROM digital_order_time_requests WHERE source_id=$1 AND state IN ('pending','needs_designer')",[sourceId])).rowCount)
            conflict('本单已有待处理的时效申请，请沿原审批处理后再改客户');
          if(selected.customerCode){
            const customer=(await db.query<{name:string;default_merchandiser_id:string|null}>(
              'SELECT name,default_merchandiser_id FROM digital_production_customers WHERE code=$1 AND enabled AND $2=ANY(product_groups) FOR SHARE',
              [selected.customerCode,selected.productGroup])).rows[0]??conflict('客户或产品分组不可用');
            const primaryMerchandiserId=customer.default_merchandiser_id;
            draftBrandNormalized=selected.primaryMerchandiserId!==primaryMerchandiserId||
              Boolean(incoming.workbenchSheet&&incoming.workbenchSheet.brand!==customer.name);
            incoming={...incoming,customerOrderDraft:{...draft!,order:{...selected,primaryMerchandiserId}},
              ...(incoming.workbenchSheet?{workbenchSheet:{...incoming.workbenchSheet,brand:customer.name}}:{})};
          }
        }
      }
      const document=developmentDraftForSave({...incoming,materialUsageSource,materialSupplierCatalog:catalog?true:undefined},row?.document,await this.draftDocumentOrigin(db,sourceId,source),Boolean(source.workbench_generated_number));
      if(preorderDraftOrder(row?.document)&&!preorderDraftOrder(document)){
        const identity=await this.source(db,actor,sourceId,true);
        if(identity.workbench_generated_number&&await workbenchPreorderPublication(db,sourceId))conflict('已发布的预下单须沿本单补资料或确认正式订单');
      }
      if(!isRootActor(actor)&&(source.draft_reserved||usesDevelopmentMaterialPlanning(document)||usesDevelopmentMaterialPlanning(row?.document)))validateDevelopmentMaterialPlan(document,row?.document);
      const orderDraft=document.customerOrderDraft,previousSheet=row?.document.workbenchSheet;
      const revision=orderDraft||previousSheet&&previousSheet.brand!==document.workbenchSheet?.brand?
        await developmentRevisionSource(db,sourceId):null;
      if(orderDraft?.withOrder&&revision)conflict('复版沿原开发档案的客户订单，不重复填写大货数量');
      if(revision?.outputKind==='工艺布片'){
        const order=orderDraft?.order;
        if(previousSheet&&previousSheet.brand!==document.workbenchSheet?.brand||order&&order.customerCode!==(source.customer_code??''))
          conflict('工艺布片必须沿用原客户，请重新打开原草稿');
        if(order&&order.designStyleNo!==source.design_style_no)conflict('工艺布片订单ID与原单不一致');
      }
      await validateDevelopmentMaterialSuppliers(db,document,row?.document,{catalog});
      await validateAuxiliaryReferences(db,document,row?.document);
      await validateSpecialCraftChoices(db,document.craftSteps??[],row?.document?.craftSteps??[],'development');
      await this.bindFiles(db, actor, sourceId, document);
      await db.query(`INSERT INTO digital_development_documents(source_id,version,status,document,updated_by) VALUES($1,$4,'draft',$2,$3)
        ON CONFLICT(source_id) DO UPDATE SET version=EXCLUDED.version,document=EXCLUDED.document,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`, [sourceId, JSON.stringify(document), actor.actorId,(row?.version??0)+1]);
      const receipt=await this.read(actor, sourceId, db);
      return draftBrandNormalized?{...receipt,draftBrandNormalized:true as const}:receipt;
    });
  }
  /** X2 server contract. The new creation UI exposes it only after G2. */
  async convertToPreorder(actor:TrustedActorContext,sourceId:string,raw:ConvertDevelopmentPreorder,key:string){
    const input=ConvertDevelopmentPreorderSchema.parse(raw);
    return this.command(actor,sourceId,'convert_to_preorder',key,input,async db=>{
      await assertWholeOrderActive(db,'source',sourceId);
      const source=await this.source(db,actor,sourceId,true);
      const policy=new DigitalProductionAccessPolicy(db);
      if(!isRootActor(actor)&&(source.created_by!==actor.actorId||!await policy.lockActiveRole(actor.actorId,'sample_designer')))digitalForbidden();
      const row=await developmentDocumentRow(db,sourceId);
      if(!source.design_style_no||source.lifecycle?.is_draft||row?.status!=='published'||
        row.round_number!==input.expectedRound||row.version!==input.expectedVersion||row.document.customerOrderDraft?.withOrder||
        await developmentRevisionSource(db,sourceId)||await workbenchPreorderPublication(db,sourceId)||
        (await db.query("SELECT 1 FROM digital_production_orders WHERE source_id=$1 UNION ALL SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=$1 AND state<>'active'",[sourceId])).rowCount)
        return conflict('本单的类型或版本已变化，请刷新后从原单继续');
      const original=row.document as DevelopmentDocument;
      const originalOrder=original.customerOrderDraft?.order;
      const code=source.customer_code||originalOrder?.customerCode;
      if(code&&code!==input.customerCode)conflict('客户与本单已发布资料不一致');
      const customer=(await db.query<{default_merchandiser_id:string|null;product_groups:string[]}>(
        'SELECT default_merchandiser_id,product_groups FROM digital_production_customers WHERE code=$1 AND enabled FOR SHARE',[input.customerCode])).rows[0];
      const group=originalOrder?.productGroup??(customer?.product_groups.length===1?customer.product_groups[0]:null);
      if(!customer||!group||!customer.product_groups.includes(group))return conflict('本单的客户或产品分组不可用，请核对原档');
      const context=await preparationContext(db,{kind:'source',id:sourceId});
      const current=currentPreparationMaterials(await preparationMaterialHistory(db,context),null);
      const handover=current.find(fact=>fact.kind==='design_handover'&&fact.scopeRef==='whole');
      const recipientId=handover?.valid&&handover.state==='ready'?handover.recipientId:originalOrder?.primaryMerchandiserId??customer.default_merchandiser_id;
      if(!recipientId||!await policy.lockActiveRole(recipientId,'order_merchandiser'))return conflict('请先核对该客户的有效订单跟单');
      await assertAcceptanceAssignee(recipientId);
      const byId=new Map(original.materials.map(material=>[material.materialId,material]));
      const identity=(material:DevelopmentDocument['materials'][number])=>JSON.stringify([
        material.category,material.name,material.supplier,material.supplierReference?.supplierId??null,
        material.color,material.specification,material.composition,material.width,material.weight,material.quantityUnit?.trim()||'米',
      ]);
      const ids=new Set<string>();
      const materials=input.materials.map(material=>{
        const previous=byId.get(material.materialId);
        if(material.category==='辅料'||ids.has(material.materialId)||previous?.category==='辅料'||
          previous&&!isDevelopmentMaterialPlaceholder(previous)&&identity(previous)!==identity(material)||
          (material.sampleAttachmentId??null)!==(previous?.sampleAttachmentId??null))
          return conflict('请保留原物料身份，换料时删去旧行再新增');
        ids.add(material.materialId);
        // Keep approved technical fields and original sample bindings. Only the
        // current investment quantity of an existing material is editable here.
        return previous&&!isDevelopmentMaterialPlaceholder(previous)?{...previous,quantity:material.quantity}:material;
      }).filter(material=>!isDevelopmentMaterialPlaceholder(material)||hasDevelopmentMaterialPricing(material));
      const approvedFabrics=original.materials.filter(m=>m.category!=='辅料'&&!isDevelopmentMaterialPlaceholder(m));
      if(materials.length!==approvedFabrics.length||approvedFabrics.some(m=>!ids.has(m.materialId)))
        await assertCostEditable(db,actor,sourceId);
      if(!materials.length||materials.some(m=>!m.name.trim()||!m.supplier.trim()||!original.materialUsageSource&&!m.quantity.trim()))return conflict('请填写实际要投的面料及供应商');
      const time=await (this.businessClock??new ContextBusinessClock(this.database,db)).read({kind:'source',id:sourceId});
      const order=InitialCustomerOrderDraftSchema.parse({
        ...originalOrder,customerCode:input.customerCode,productGroup:group,designStyleNo:source.design_style_no,
        temporaryStyleNo:source.temporary_style_no??'',orderDate:beijingCalendarDate(new Date(time.now)),contractDeliveryDate:null,
        primaryMerchandiserId:recipientId,lines:[{poNumber:'',formalStyleNo:'',temporaryStyleNo:'',color:'',colorForeign:'',customerDeliveryDate:null,sizes:[{size:'',quantity:''}]}],
      });
      const planned=withDevelopmentMaterialLineTotals({...original,materials}).materials;
      const snapshot=withoutDevelopmentAlternateSizeDraft({...original,
        materials:[...planned,...original.materials.filter(material=>material.category==='辅料')],
        customerOrderDraft:{withOrder:true,stage:'preorder',order}});
      const added=materials.filter(row=>{
        const prior=byId.get(row.materialId);
        return !prior||isDevelopmentMaterialPlaceholder(prior);
      });
      const issues=[...developmentPreparationQuantityIssues({...snapshot,materials},true),...fabricTypeIssues({materials:added})];
      if(issues.length)throw new ApplicationError('VALIDATION_ERROR',issues.map(issue=>issue.message).join('；'),400);
      validateDevelopmentMaterialPlan(snapshot,original);
      await validateDevelopmentMaterialSuppliers(db,snapshot,original,{catalog:true,publish:true});
      const eventId=randomUUID();
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital_development_preorder_converted','digital_production',$4,$5)`,
        [eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({businessTime:time,roundNumber:row.round_number,documentVersion:row.version,recipientId})]);
      await db.query(`INSERT INTO digital_development_preorder_publications(source_id,event_id,business_time,document_version,document,recipient_id)
        VALUES($1,$2,$3,$4,$5,$6)`,[sourceId,eventId,JSON.stringify(time),row.version,JSON.stringify(snapshot),recipientId]);
      await new ProductionReadinessService(this.database).inTransaction(db).record(actor,{kind:'source',id:sourceId},{
        kind:'design_handover',scopeRef:'whole',expectedVersion:handover?.version??0,state:'ready',occurredAt:time.now,
        note:'同一开发单转为预下单，按本次确认的面料清单投料',quantities:[],
        evidenceIds:snapshot.files.filter(file=>file.kind==='款图').map(file=>file.attachmentId),sourceDocumentVersion:row.version,recipientId,
      },eventId);
      return {sourceId,version:row.version,publishedAt:time.now};
    });
  }
  async publishPreorder(actor:TrustedActorContext,sourceId:string,expectedVersion:number,key:string){
    return this.command(actor,sourceId,'publish_preorder',key,{expectedVersion},async db=>{
      await assertWholeOrderActive(db,'source',sourceId);
      const source=await this.source(db,actor,sourceId,true);
      const policy=new DigitalProductionAccessPolicy(db);
      if(!isRootActor(actor)&&!await policy.lockActiveRole(actor.actorId,'sample_designer'))digitalForbidden();
      if(!source.workbench_generated_number||!source.design_style_no&&!source.workbench_numbering_deferred)conflict('请先完成本单发号再发布预下单');
      const existing=await workbenchPreorderPublication(db,sourceId);
      if(existing){
        if(existing.document_version!==expectedVersion)conflict('本单已发布，请继续补齐本单资料');
        return {sourceId,version:existing.document_version,publishedAt:existing.business_time.now};
      }
      const row=await developmentDocumentRow(db,sourceId);
      const order=preorderDraftOrder(row?.document);
      if(!source.lifecycle?.is_draft||row?.status!=='draft'||row.version!==expectedVersion||!order)
        return conflict('请重新打开本单的当前预下单草稿再发布');
      const firstNumber=source.workbench_numbering_deferred&&!source.design_style_no;
      const originalCustomer=firstNumber?order.customerCode:source.customer_code??await new OrderNumberRepository(db).boundCustomer(sourceId,source.design_style_no);
      if(order.designStyleNo!==(source.design_style_no??'')||!originalCustomer||order.customerCode!==originalCustomer
        ||(order.temporaryStyleNo??null)!==(source.temporary_style_no??null))
        conflict('预下单资料与当前开发来源不一致');
      const recipientId=order.primaryMerchandiserId;
      if(!recipientId||!await policy.lockActiveRole(recipientId,'order_merchandiser'))
        return conflict('请指定有效订单跟单接收资料');
      await assertAcceptanceAssignee(recipientId);
      let document=row.document as DevelopmentDocument;
      const planningErrors=[...(document.materialUsageSource?creationOrderIssues(order):[]),...developmentCreationBasicsIssues(document),
        ...developmentPreparationQuantityIssues(document,true),...fabricTypeIssues(document),...developmentAuxiliaryPlanningPublishIssues(document)];
      if(planningErrors.length)throw new ApplicationError('VALIDATION_ERROR',planningErrors.map(issue=>issue.message).join('；'),400);
      await validateDevelopmentMaterialSuppliers(db,document,document,{catalog:true,publish:true,fresh:true});
      const fabrics=document.materials.filter(material=>material.category!=='辅料'&&(material.name.trim()||material.quantity.trim()||material.supplier.trim()));
      if(!fabrics.length||fabrics.some(material=>!material.name.trim()||!material.supplier.trim()||!document.materialUsageSource&&(!/^\s*(?:\d+(?:\.\d+)?|\.\d+)/.test(material.quantity)||Number.parseFloat(material.quantity)<=0)))
        conflict('请填写备料面料、实际布量及供应商');
      await this.bindFiles(db,actor,sourceId,document);
      const time=await (this.businessClock??new ContextBusinessClock(this.database,db)).read({kind:'source',id:sourceId});
      if(firstNumber){
        document=withoutDevelopmentAlternateSizeDraft(await bindFirstDevelopmentNumber(db,sourceId,source.created_by,document,true));
        await db.query('UPDATE digital_development_documents SET document=$2 WHERE source_id=$1 AND version=$3 AND status=\'draft\'',
          [sourceId,JSON.stringify(document),row.version]);
      }
      const eventId=randomUUID();
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital_development_preorder_published','digital_production',$4,$5)`,
      [eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({businessTime:time,documentVersion:row.version,recipientId})]);
      await db.query(`INSERT INTO digital_development_preorder_publications(source_id,event_id,business_time,document_version,document,recipient_id)
        VALUES($1,$2,$3,$4,$5,$6)`,[sourceId,eventId,JSON.stringify(time),row.version,JSON.stringify(withoutDevelopmentAlternateSizeDraft(document)),recipientId]);
      await new ProductionReadinessService(this.database).inTransaction(db).record(actor,{kind:'source',id:sourceId},{
        kind:'design_handover',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:time.now,note:'发布预下单备料资料',
        quantities:[],evidenceIds:document.files.filter(file=>file.kind==='款图').map(file=>file.attachmentId),sourceDocumentVersion:row.version,recipientId,
      },eventId);
      return {sourceId,version:row.version,publishedAt:time.now};
    });
  }
  async publish(actor: TrustedActorContext, sourceId: string, expectedVersion: number, key: string, patternOrder?:{categoryId:string;priceVersion:number}) {
    return this.command(actor, sourceId, "publish", key, { expectedVersion,...(patternOrder?{patternOrder}:{}) }, async db => {
      const row=await developmentDocumentRow(db,sourceId)??conflict("请先保存开发单");
      if (row.status === "published") { if (row.version === expectedVersion + 1) return this.read(actor, sourceId, db); conflict("开发单已经发布"); }
      if (row.version !== expectedVersion) conflict("开发单已更新，请重新打开后发布");
      const actorSource=preorderDraftOrder(row.document)?await this.source(db,actor,sourceId,true):null;
      const numberedPreorder=Boolean(actorSource?.workbench_generated_number);
      const preorder=numberedPreorder?await workbenchPreorderPublication(db,sourceId):null;
      if(numberedPreorder){
        if(!preorder)conflict('请先发布当前编号预下单，再提交实际开发需求');
        await assertWholeOrderActive(db,'source',sourceId);
      }
      const independentBoard=await isBoardRevisionRound(db,sourceId,1);
      const basis=independentBoard?await independentBoardPublicationBasis(db,sourceId):null;
      const prepared=basis?await prepareBoardPublication(db,basis,row.document):null;
      const document:DevelopmentDocument=prepared?.document??row.document;
      await validateSpecialCraftChoices(db,document.craftSteps??[],prepared?.retainedCrafts??[],'development');
      const revisionSource=await developmentRevisionSource(db,sourceId);
      const errors=developmentPublishErrors(numberedPreorder?{...document,customerOrderDraft:undefined}:document);
      const currentIdentity=actorSource??await this.source(db,actor,sourceId,true);
      const firstNumber=currentIdentity.workbench_numbering_deferred&&!currentIdentity.design_style_no;
      const formalDraft=firstNumber&&document.customerOrderDraft?.withOrder?document.customerOrderDraft.order:null;
      if(formalDraft)errors.push(...formalPoDateIssues(formalDraft.lines).map(issue=>issue.message));
      if(document.materialUsageSource&&!independentBoard&&!preorder){
        errors.push(...creationOrderIssues(document.customerOrderDraft?.order).map(issue=>issue.message));
      }
      const workbenchCreation=currentIdentity.workbench_generated_number||document.templateConfirmed&&document.workbenchSheet;
      if(workbenchCreation||document.materialUsageSource){
        errors.push(...developmentPreparationQuantityIssues(document,Boolean(document.customerOrderDraft?.withOrder)).map(issue=>issue.message));
      }
      if(workbenchCreation){
        errors.push(...developmentCreationBasicsIssues(document).map(issue=>issue.message));
        if(revisionSource?.outputKind!=='工艺布片'){
          if((document.craftSteps?.length??(document.craft==='印绣花'?2:0))>=2&&document.craftOrderConfirmed!==true&&!prepared?.retainedCrafts)
            errors.push('请选择并确认每一站的实际工艺顺序');
          const projection=projectDevelopmentSewingRows(document);
          errors.push(...projection.issues.map(issue=>issue.message));
          if(projection.document&&(projection.document.quantity!==document.quantity
            ||JSON.stringify(projection.document.sizes)!==JSON.stringify(document.sizes)
            ||JSON.stringify(projection.document.sizeQuantities)!==JSON.stringify(document.sizeQuantities)))
            errors.push('制作数量与当前打板分行资料不一致，请在打板信息核对，不可提交第二套数量');
        }
      }
      if (errors.length) throw new ApplicationError("VALIDATION_ERROR", errors.join("；"), 400);
      await validateDevelopmentMaterialSuppliers(db,row.document,row.document,{catalog:Boolean(numberedPreorder||row.document.materialSupplierCatalog),publish:true,fresh:Boolean(row.document.materialSupplierCatalog)});
      if(row.document.customerOrderDraft?.withOrder){
        // This is development publication, not formal PO confirmation. Preserve incomplete
        // ordering data for the later strict createOrder command without inventing sizes.
        const draft=row.document.customerOrderDraft.order;
        const source=(await db.query("SELECT design_style_no,temporary_style_no,customer_code FROM digital_production_sources WHERE source_id=$1",[sourceId])).rows[0];
        if((source.design_style_no??(firstNumber?'':null))!==draft.designStyleNo||(source.temporary_style_no??"")!==(draft.temporaryStyleNo??"")||(source.customer_code&&source.customer_code!==draft.customerCode))
          throw new ApplicationError("VALIDATION_ERROR","订购草稿的款号、代用款号及客户须与当前开发来源一致",400);
      }
      const craftPiece=revisionSource?.outputKind==='工艺布片';
      if(this.patternOrders&&!patternOrder&&!craftPiece)conflict("请先选择有效打板品类与执行价，再正式提交开发单");
      if(patternOrder&&craftPiece)conflict('工艺布片不建立整件车板执行，请刷新本单');
      if(patternOrder&&!this.patternOrders)conflict("打板执行衔接服务未配置");
      if(!orderTimeAdmission(db)&&(await developmentSourceLifecycle(db,sourceId))?.is_draft&&(await db.query(
        "SELECT 1 FROM digital_order_time_requests WHERE source_id=$1 AND state IN ('needs_designer','pending') AND operation_json->>'kind'='development_publish'",
        [sourceId])).rowCount)throw new ApplicationError('ORDER_TIME_REQUEST_REQUIRED','本开发草稿已有待处理的时效申请，请沿原审批继续',409);
      await this.bindFiles(db, actor, sourceId, row.document);
      const publishOriginalDevelopment=async()=>{
      const admission=orderTimeAdmission(db);
      if(firstNumber&&formalDraft&&!admission){
        const time=await (this.businessClock??new ContextBusinessClock(this.database,db)).read({kind:'source',id:sourceId});
        if(initialCustomerDateErrors(formalDraft.lines,minimumInitialCustomerDate(new Date(time.now))).length)
          throw new ApplicationError('ORDER_TIME_REQUEST_REQUIRED','本单尚未发号，短交期须沿本单时效申请核算后再发布',409);
      }
      const publishedDocument=withoutDevelopmentAlternateSizeDraft(firstNumber?
        await bindFirstDevelopmentNumber(db,sourceId,currentIdentity.created_by,document,false):document);
      const lifecycle=await developmentSourceLifecycle(db,sourceId);
      const time = numberedPreorder?await (this.businessClock??new ContextBusinessClock(this.database,db)).read({kind:'source',id:sourceId})
        :lifecycle?.is_draft&&admission ? admission.time : this.businessClock ? await this.businessClock.read({ kind: "source", id: sourceId })
        : observedBusinessTime(this.now);
      const activation=numberedPreorder?null:await activateDevelopmentDraft(db,actor,sourceId,time);
      if (!numberedPreorder&&(activation||await developmentSlaPlan(db, sourceId)||(await db.query("SELECT to_jsonb(s)->>'order_time_managed' AS managed FROM digital_production_sources s WHERE source_id=$1",[sourceId])).rows[0]?.managed==='true'))
        await captureDevelopmentSla(db, actor, sourceId, publishedDocument, time, `development-publish:${sourceId}:${key}`,activation&&admission?'fixed_v2':'legacy',activation);
      const routeId=randomUUID();
      const publishedPlan=await developmentSlaPlan(db,sourceId);
      const rawPhysical=()=>developmentSlaRoute(publishedDocument,craftPiece?'工艺布片':'整件样板',2);
      const physical=()=>independentBoard?boardRevisionRoute(rawPhysical(),true):['development_materials' as const,...rawPhysical()];
      if(preorder){
        const technicalEvent=randomUUID(),defaults=digitalSlaDefaults(),wash=defaults.development_washing!,warning=defaults.warning_ratio!;
        await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
          VALUES($1,$2,$3,'digital_development_preorder_technical_released','digital_development',$4,$5)`,
        [technicalEvent,actor.requestId,actor.actorId,sourceId,JSON.stringify({preorderEventId:preorder.event_id,documentVersion:row.version+1,routeId,businessTime:time})]);
        await captureTechnicalEnrollment(db,actorSource!.created_by,sourceId,technicalEvent,true);
        await captureTechnicalRound(db,actor.actorId,sourceId,1,time.now,'minutes'in wash?wash.minutes:1440,warning.kind==='ratio'?warning.percent/100:0.7);
        await captureDeferredDevelopmentRoute(db,actor.actorId,sourceId,1,routeId,
          physical(),publishedDocument,row.version+1,technicalEvent,time);
      }
      if(publishedPlan?.timeline_schema_version===2)await captureDevelopmentTimeline(db,actor.actorId,sourceId,1,routeId,
        physical(),publishedDocument,row.version+1,`development-publish:${sourceId}:${key}`,time);
      const candidates = (await db.query(`SELECT DISTINCT u.id FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id AND r.revoked_at IS NULL
        WHERE u.enabled AND r.role_code='development_clerk' ORDER BY u.id`)).rows;
      const eligible: string[] = [];
      for (const user of candidates) if (await new DigitalProductionAccessPolicy(db).activeRole(user.id, "development_clerk")) eligible.push(user.id);
      const { taskId } = await new DigitalProductionTaskService(this.database).createWithClient(db, actor, { resource: { kind: "source", id: sourceId }, kind: "development_materials", routeId, routeVersion: 1, occurrence: 1, assigneeId: eligible.length === 1 ? eligible[0]! : null });
      await db.query("UPDATE digital_development_documents SET status='published',published_at=$4,task_id=$2,version=$5,updated_by=$3,updated_at=CURRENT_TIMESTAMP,document=$6 WHERE source_id=$1", [sourceId, taskId, actor.actorId, time.now,row.version+1,JSON.stringify(publishedDocument)]);
      if (preorder||publishedPlan) {
        const designer=(await db.query("SELECT created_by FROM digital_production_sources WHERE source_id=$1",[sourceId])).rows[0].created_by;
        await new DigitalProductionTaskService(this.database).createWithClient(db,actor,{resource:{kind:"source",id:sourceId},kind:"development_shipping",routeId:randomUUID(),routeVersion:1,occurrence:1,
          assigneeId:await new DigitalProductionAccessPolicy(db).activeRole(designer,"sample_designer")?designer:null});
      }
      if(patternOrder)await this.patternOrders!.inTransaction(db).createDevelopment(actor,sourceId,patternOrder.categoryId,patternOrder.priceVersion,`development-publish:${createHash("sha256").update(`${sourceId}:${key}`).digest("hex")}`,await approvedOrderTimeSource(db,actor,sourceId));
      return this.read(actor, sourceId, db);
      };
      return numberedPreorder?publishOriginalDevelopment():automaticOrderTime(this.database,db,actor,
        {kind:'development_publish',sourceId,input:{expectedVersion,...(patternOrder?{patternOrder}:{})}},publishOriginalDevelopment);
    });
  }
  async readAmendment(actor:TrustedActorContext,sourceId:string,taskId:string){return new DevelopmentAmendmentService(this.database,this.creationEnabled).read(actor,sourceId,taskId);}
  async saveAmendment(actor:TrustedActorContext,sourceId:string,input:SaveDevelopmentAmendment,key:string){return new DevelopmentAmendmentService(this.database,this.creationEnabled).save(actor,sourceId,input,key);}
  async submitAmendment(actor:TrustedActorContext,sourceId:string,input:SubmitDevelopmentAmendment,key:string){return new DevelopmentAmendmentService(this.database,this.creationEnabled).submit(actor,sourceId,input,key);}
  async amendmentReceipt(actor:TrustedActorContext,sourceId:string,taskId:string,operation:"save"|"submit",key:string){return new DevelopmentAmendmentService(this.database,this.creationEnabled).receipt(actor,sourceId,taskId,operation,key);}
  async amendmentHistory(actor:TrustedActorContext,sourceId:string,roundNumber:number){return new DevelopmentAmendmentService(this.database,this.creationEnabled).history(actor,sourceId,roundNumber);}
  async materialEvent(actor: TrustedActorContext, sourceId: string, materialId: string, input: DevelopmentMaterialEvent, key: string) {
    return this.command(actor, sourceId, "material", key, { materialId, ...input }, async db => {
      const row = await developmentDocumentRow(db,sourceId) ?? digitalNotFound();
      if (row.status !== "published" || row.version !== input.expectedVersion) conflict("请在当前已发布开发单上确认物料");
      const clerkReceiptRequired=!isRootActor(actor)&&(usesDevelopmentMaterialPlanning(row.document)||Boolean(await developmentWorkflowVersion(db,sourceId)));
      if(clerkReceiptRequired&&input.action!=='修改预计日期')digitalForbidden();
      if((clerkReceiptRequired||input.expectedRound!==undefined)&&input.expectedRound!==(row.round_number??1))conflict("开发轮次已变化，请刷新后重新确认");
      if(input.action==='修改预计日期'&&(clerkReceiptRequired||input.expectedRound!==undefined)){
        const state=(await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=$1",[sourceId])).rows[0]?.state;
        if(state&&state!=='active')conflict("开发单已暂停或取消，不能修改预计到料日期");
      }
      const rounds=await developmentRoundsAvailable(db);
      const revision=Number((await db.query(`SELECT count(*) AS revision FROM digital_development_material_events WHERE source_id=$1 AND material_id=$2 ${rounds?"AND route_version=$3":""}`,[sourceId,materialId,...(rounds?[row.round_number??1]:[])])).rows[0].revision);
      if(revision!==input.expectedMaterialRevision)conflict("物料记录已更新，请刷新后重新确认");
      const material = (await effectiveVerificationDocument(db,sourceId,row.round_number??1,row.document as DevelopmentDocument)).materials.find(item => item.materialId === materialId);
      if (!material || !material.requiredThisRound) conflict("该物料不属于本轮所需");
      if (input.action === "确认代用" && material!.category !== "辅料") conflict("设计师代用确认仅适用于辅料；问题面料须供应链总监决定");
      if (input.action === "修改预计日期" && material!.category !== "辅料") conflict("仅可修改辅料预计到料日期");
      const eventId = randomUUID();
      await db.query(`INSERT INTO digital_development_material_events(event_id,source_id,material_id,action,expected_date,note,actor_id${rounds?',route_version':''}) VALUES($1,$2,$3,$4,$5,$6,$7${rounds?',$8':''})`, [eventId, sourceId, materialId, input.action, input.expectedDate, input.note, actor.actorId,...(rounds?[row.round_number]:[])]);
      if(input.action!=='修改预计日期'){
        const occurrence=developmentOccurrence(input.actualTime,businessNow());
        await db.query(`INSERT INTO digital_production_task_events(event_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
          VALUES($1,'source',$2,'development_material_recorded',$3,$4,$5,$6)`,[eventId,sourceId,actor.actorId,occurrence.actualCompletedAt,occurrence.timeQuality,JSON.stringify({...occurrence,materialEventId:eventId,materialId,roundNumber:row.round_number??1,action:input.action})]);
        await new DevelopmentRouteService(this.database).releaseSewing(db,actor,sourceId);
      }
      return this.read(actor, sourceId, db);
    });
  }
}

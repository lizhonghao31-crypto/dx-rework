import {holdFirstPatternUsage} from './accessory-stock-plan.js';
import {latestCostReview,matchesReviewedSource,matchesReview} from './purchase-plan.js';
import {newSheetPreshrink} from './bulk-preshrink-requirement.js';
import {developmentAmendmentsAvailable} from './development-amendment-repository.js';
import {instructionCutStarted,instructionExecution,instructionExecutionRevision} from './instruction-execution-scope.js';
import {bulkAppend,productionDifferences,assertInstructionEdit,assertInstructionRelease} from './instruction-production-fields.js';
import {annexBasis,annexView,canReadAnnexContacts} from './instruction-annex.js';
import {instructionSaveReceipt} from './instruction-command-receipts.js';
import {assembleQuotation} from './quotation-assembly.js';
import {validateSpecialCraftChoices} from './special-craft-library.js';
import {readInitialTimelineInput} from './fixed-timeline-initial-input.js';
import {technicalMeasurementDocument,currentSizedPattern,effectivePatternUsages} from './development-technical-repository.js';
import {ProductionReadinessService} from './production-readiness-service.js';
import {preparationAdoption} from './preparation-material-repository.js';
import {captureInstructionCraftPriceLineage} from './secondary-craft-instruction-lineage.js';
import {productionReadiness,recordInstructionWork} from './production-readiness-repository.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {documentMetadata} from "./document-metadata.js";
import { instructionNotice } from "./instruction-notice.js";
import { PoCustomerDateService } from "./po-customer-date-service.js";
import type { InstructionDateRequest } from "@dx-rework/contracts/production-instruction";
import { BulkPreparationService } from "./bulk-preparation-service.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { instructionColorMatch, initialInstruction, instructionErrors, instructionMatchesTechnicalSizes, changedInstructionSourceGroups, applyInstructionSourceReview, type InstructionSourceReview, type InstructionDocument, type InstructionSheet } from "@dx-rework/contracts/production-instruction";
import type { DigitalOrder } from "@dx-rework/contracts/digital-production";
import type { DevelopmentDocument } from "@dx-rework/contracts/digital-development";
import type { TrustedActorContext } from "../tools/repositories.js";
import { isRootActor } from "../access/business-authority.js";
import { ApplicationError } from "../platform/errors.js";
import { DigitalProductionAccessPolicy, digitalForbidden, digitalNotFound } from "./access-policy.js";
import { DigitalProductionIdentityService } from "./identity-service.js";
import {currentCraftRanges} from './production-craft-scope.js';
import {craftStepIdentity,craftStepLabel} from '@dx-rework/contracts/digital-craft';
import {productionLines,productionMaterialScopes,materialLineScope} from "./production-change-scope.js";
import {effectiveMaterialDocument} from "./development-current-materials.js";
import {workbenchPreorderPublication} from "./development-source-lifecycle.js";
import { developmentDocumentRow } from "./development-round-repository.js";
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {workbenchBoardBrief} from './development-workbench-board-brief.js';
import {approvedOrderTimeOrder} from './order-time-admission.js';
import {automaticOrderTime} from './order-time-automatic.js';
import {acceptsNewOrderTime} from './order-time-admission.js';
import {type ActiveWarehouseInstructionDemand,captureWarehouseInstructionDemand,readWarehouseInstructionDemands,publishedFabricLines,sourcedInstructionMaterialId} from './warehouse-instruction-demand.js';

type Database = Pick<Pool | PoolClient, "query">;
const fail = (message: string): never => { throw new ApplicationError("INSTRUCTION_CONFLICT", message, 409); };
function instructionAccessoryGroup(item:DevelopmentDocument['materials'][number]):InstructionDocument['accessories'][number]['group'] {
  // The order's use governs the factory sheets. Expense is a fallback for older materials.
  if(item.samplePurpose==='车缝')return '车缝';
  if(item.samplePurpose==='包装'||item.samplePurpose==='吊牌')return '包装';
  return item.expense==='车缝辅料'?'车缝':item.expense==='尾部辅料'?'包装':'待分类';
}
export class ProductionInstructionService {
  constructor(private readonly database: Pool, private readonly creationEnabled: boolean,private readonly transactionClient?:PoolClient) {}
  inTransaction(client:PoolClient){return new ProductionInstructionService(this.database,this.creationEnabled,client);}
  private identity = () => new DigitalProductionIdentityService(this.database, this.creationEnabled);
  private async order(db: Database, actor: TrustedActorContext, id: string, write = false) {
    const order = await this.identity().readWithClient(actor, id, db);
    const editable = isRootActor(actor) || actor.actorRoles.includes("order_merchandiser") && order.primaryMerchandiserId === actor.actorId && await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId, "order_merchandiser") || await approvedOrderTimeOrder(db,actor,id);
    if (write && !editable) digitalForbidden();
    return { order, editable };
  }
  async cutStarted(db: Database, id: string): Promise<boolean> {
    return instructionCutStarted(db,id);
  }
  private applyPatternUsage(document:InstructionDocument,seed:InstructionDocument,persisted:InstructionDocument|undefined){
    const patternRows=new Map(seed.accessories.map(row=>[row.id,row]));
    const storedRows=new Map(persisted?.accessories.map(row=>[row.id,row]));
    return {...document,accessories:document.accessories.map(input=>{
      const row={...input};
      delete row.patternRevision;
      const source=patternRows.get(row.id),stored=storedRows.get(row.id);
      if(row.group==='待分类'&&source)row.group=source.group;
      if(source?.patternRevision!==undefined&&stored?.consumption&&stored.patternRevision===undefined)return {...row,consumption:row.consumption||stored.consumption};
      if(source?.patternRevision===undefined)return row;
      return {...row,consumption:source.consumption,patternRevision:source.patternRevision};
    })};
  }
  private async seed(db: Database, order: DigitalOrder, roundNumber?:number,exactVersion?:number):Promise<{document:InstructionDocument;sourceRound:number|null;sourceVersion?:number;patternRevision?:string|null}> {
    const document = initialInstruction(); document.sizes = [...new Set(order.lines.flatMap(line => line.sizes.map(size => size.size)))];
    const row = order.sourceId ? await developmentDocumentRow(db, order.sourceId, roundNumber) : null;
    if (!row || row.status !== "published") return { document, sourceRound: null };
    const snapshot=exactVersion===undefined?undefined:await developmentDocumentSnapshot(db,order.sourceId!,row.round_number,exactVersion);
    if(exactVersion!==undefined&&!snapshot)fail('制单采用的原开发资料版本不可核对，请重试');
    const design=snapshot?.document??row.document as DevelopmentDocument;
    const usePattern=design.materialUsageSource==='published_pattern';
    const technical=exactVersion!==undefined&&exactVersion!==row.version?null:await technicalMeasurementDocument(db,order.sourceId!,row.round_number,design);
    const pattern=technical?.pattern;
    const materialUsage=usePattern?await effectivePatternUsages(db,order.sourceId!,row.round_number,design,pattern??null):undefined;
    const patternRevision=pattern?`${pattern.artifact.artifactSetId}:${pattern.artifact.version}`:null;
    const scopes=await productionMaterialScopes(db,order.sourceId!,order.productionOrderId);
    const selected=(id:string)=>order.lines.filter(line=>scopes[id]?.includes(line.lineId));
    const source=await effectiveMaterialDocument(db,order.sourceId!,exactVersion??row.version,technical?.document??design,await workbenchPreorderPublication(db,order.sourceId!));
    document.secondaryCraft=source.craft;if(source.craftSteps)document.craftSteps=source.craftSteps; document.unit = source.unit; document.process = [source.craft === "无" ? "" : source.craft, source.washing === "免洗" ? "" : source.washing].filter(Boolean).join("／");
    const ranges=await currentCraftRanges(db,order.sourceId!,order.productionOrderId,exactVersion??row.version);
    for(const step of source.craftSteps??[]){
      const scope=ranges.get(craftStepIdentity(step));
      if(scope)document.process+='／'+craftStepLabel(step)+'仅限 '+scope.lines.map(l=>[l.poNumber,l.color,l.quantity+'件'].filter(Boolean).join(' ')).join('、');
    }
    document.comments = source.instructions;
    // A first draft is not stored yet. Both editors must see the same row
    // IDs within one source snapshot, even when two points share a name.
    // The prefix cannot match a material UUID. Saved rows keep their IDs.
    if(pattern)document.sizes=[...pattern.artifact.body.baseSizeTable.sizes];
    document.measurements = source.measurements.map((item,index) => ({
      id:sourcedInstructionMaterialId(order.productionOrderId,order.sourceId!,'measurement:'+JSON.stringify([
        row.round_number,exactVersion??row.version,index,item.name,source.unit,source.sizes,item.values
      ])),
      name:item.name,tolerance:pattern?.artifact.body.baseSizeTable.measurements[index]?.tolerance??"",
      method:pattern?.artifact.body.baseSizeTable.measurements[index]?.method??"",values:document.sizes.map(size=>item.values[source.sizes.indexOf(size)]??"")
    }));
    document.images = source.files.filter(file => file.kind === "款图" || file.kind === "局部图").map(file => ({ attachmentId: file.attachmentId, kind: file.kind === "款图" ? "款图" : "其它工艺", description: "" }));
    const count=new Map<string,number>();
    for(const material of source.materials)count.set(material.materialId,(count.get(material.materialId)??0)+1);
    const materialRef=(id:string)=>count.get(id)===1?sourcedInstructionMaterialId(order.productionOrderId,order.sourceId!,id):randomUUID();
    document.fabricType=[...new Set(source.materials.flatMap(item=>item.category!=='辅料'&&item.name.trim()&&item.fabricType?[item.fabricType]:[]))].join('／');
    document.fabrics = source.materials.filter(item => item.category !== "辅料").map(item => ({ id: materialRef(item.materialId), name: item.name, part: item.part||item.label, ...(item.fabricType?{fabricType:item.fabricType}:{}), ...(item.color?{sourceColor:item.color}:{}), colors: scopes[item.materialId]?.length?Object.fromEntries(selected(item.materialId).map(l=>[l.lineId,item.color])):instructionColorMatch(order.lines,item.garmentColor,item.color), remarks: [item.width, item.weight, item.composition].filter(Boolean).join("／") }));
    const garmentColors=[...new Set(order.lines.map(line=>line.color))];
    document.accessories=source.materials.filter(item=>item.category==='辅料').map(item=>{
      const linked=usePattern&&count.get(item.materialId)===1;
      const usage=linked&&!item.designerUsage&&item.quantityUnit===item.pricingUnit?materialUsage?.(item.materialId,item.unitBasis?.usage??item.quantityUnit??''):undefined;
      // The garment list identifies the scope of one accessory. It does
      // not assign its material swatch to any of the order's fabric cells.
      return {id:materialRef(item.materialId),group:instructionAccessoryGroup(item),garmentColors:scopes[item.materialId]?.length&&selected(item.materialId).length<order.lines.length?selected(item.materialId).map(l=>[l.poNumber,l.color].filter(Boolean).join(" ")).join("、"):item.garmentColor?.trim()||garmentColors.join("、"),
        materialColor:item.color,name:item.name,category:"",part:item.part||item.label,specification:item.specification,
        consumption:item.designerUsage??(usePattern?usage?.consumption??'':item.consumption),remarks:"",
        ...(linked?{patternRevision:item.designerUsage||usage?patternRevision:null}:{})};
    });
    document.composition = source.materials.filter(item => item.category === "主布").map(item => item.composition).filter(Boolean).join("／");
    return { document, sourceRound: row.round_number ?? 1, sourceVersion:exactVersion??row.version as number,...(usePattern?{patternRevision}:{}) };
  }
  private async latestBoardSourceBasis(db:Database,order:DigitalOrder){
    if(!order.sourceId)return undefined;
    const row=await developmentDocumentRow(db,order.sourceId);
    if(row?.status!=='published'||!await workbenchBoardBrief(db,order.sourceId,row.round_number))return undefined;
    return {sourceId:order.sourceId,sourceRound:row.round_number as number,sourceVersion:row.version as number};
  }
  private async recordDevelopmentBasis(db:Database,actor:TrustedActorContext,id:string,action:string,basis:{sourceId:string;sourceRound:number;sourceVersion:number},instructionVersion:number){
    await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,$4,'digital_instruction',$5,$6)",
      [randomUUID(),actor.requestId,actor.actorId,action,id,JSON.stringify({...basis,instructionVersion})]);
  }
  // Check the actual authorization of the stored route, independently of
  // whoever later opens the workbook or updates a note.
  private async hasBulkAppend(db:Database,id:string,round:number,doc:InstructionDocument){
    if(!doc.craftSteps?.some(step=>step.craftKind==='special'))return false;
    return Boolean((await db.query(`SELECT 1 FROM digital_instruction_documents d JOIN digital_instruction_versions v
      ON v.production_order_id=d.production_order_id AND v.version=d.published_version
      WHERE d.production_order_id=$1 AND v.source_round=$2 AND v.document->'craftSteps'=$3::jsonb
      UNION ALL SELECT 1 FROM audit_events WHERE entity_type='digital_instruction' AND entity_id=$1::text
       AND action='instruction_bulk_craft_append' AND after_state->>'round'=$2::text AND after_state->'steps'=$3::jsonb LIMIT 1`,
      [id,round,JSON.stringify(doc.craftSteps)])).rowCount);
  }
  async read(actor: TrustedActorContext, id: string, db: Database = this.database, version?: number,original=false): Promise<InstructionSheet> {
    const { order, editable } = await this.order(db, actor, id);
    const cutStarted = await this.cutStarted(db, id);
    const draftAccess=editable&&!cutStarted;
    const published=(await db.query("SELECT published_version FROM digital_instruction_documents WHERE production_order_id=$1",[id])).rows[0]?.published_version??null;
    const selectedVersion=version??(!draftAccess?published:null);
    const row = !draftAccess&&!selectedVersion?undefined:(await db.query(selectedVersion ? "SELECT * FROM digital_instruction_versions WHERE production_order_id=$1 AND version=$2" : "SELECT * FROM digital_instruction_documents WHERE production_order_id=$1", selectedVersion ? [id, selectedVersion] : [id])).rows[0];
    if (version && !row) digitalNotFound();
    const latestSource=order.sourceId?await developmentDocumentRow(db,order.sourceId):null;
    const review=(await db.query(`WITH decisions AS (
      SELECT after_state,created_at,actor_id,(after_state->>'version')::int AS version FROM audit_events
      WHERE entity_type='digital_instruction' AND entity_id=$1 AND action='instruction_source_decisions'
        AND (after_state->>'version')::int<=$2
    ) SELECT latest.after_state,latest.created_at,u.display_name,
      (SELECT after_state->'decisions' @> '[{"group":"accessories","action":"retain"}]'::jsonb
       FROM decisions WHERE after_state->'decisions' @> '[{"group":"accessories"}]'::jsonb
       ORDER BY version DESC LIMIT 1) AS retained_accessories
      FROM decisions latest LEFT JOIN app_users u ON u.id=latest.actor_id ORDER BY latest.version DESC LIMIT 1`,[id,row?.version??0])).rows[0];
    const draftSeed=!review?.retained_accessories&&latestSource?.document?.materialUsageSource==='published_pattern'&&row&&!selectedVersion&&row.source_round&&draftAccess&&row.published_version!==row.version
      ?await this.seed(db,order,row.source_round):undefined;
    const seeded = row ? { document: draftSeed?.patternRevision!==undefined?this.applyPatternUsage(row.document,draftSeed.document,row.document):row.document,
      sourceRound: row.source_round,patternRevision:draftSeed?.patternRevision } : draftAccess?await this.seed(db, order):{document:initialInstruction(),sourceRound:null,patternRevision:undefined};
    // Old published copies retain their original record. All editable drafts use the live route.
    if(row&&!selectedVersion&&row.published_version!==row.version)seeded.document.preshrink=newSheetPreshrink();
    const name = order.primaryMerchandiserId ? (await db.query("SELECT display_name FROM app_users WHERE id=$1", [order.primaryMerchandiserId])).rows[0]?.display_name ?? null : null;
    const dates = await new PoCustomerDateService(this.database).read(actor, id, db);
    const latestSourceRound=latestSource?.round_number??null;
    const basis=draftAccess&&!selectedVersion&&latestSourceRound&&order.sourceId&&await workbenchBoardBrief(db,order.sourceId,latestSourceRound)
      ?`${order.sourceId}:${latestSourceRound}:${latestSource.version}`:undefined;
    const adopted=basis&&row&&seeded.sourceRound===latestSourceRound?(await db.query(`SELECT after_state->>'sourceVersion' AS version FROM audit_events
      WHERE entity_type='digital_instruction' AND entity_id=$1 AND action IN ('instruction_source_decisions','instruction_board_basis_bound')
       AND after_state->>'sourceId'=$2 AND after_state->>'sourceRound'=$3::text
       AND coalesce(after_state->>'instructionVersion',after_state->>'version')::int<=$4
      ORDER BY coalesce(after_state->>'instructionVersion',after_state->>'version')::int DESC LIMIT 1`,[id,order.sourceId,latestSourceRound,row.version])).rows[0]?.version:undefined;
    const differentExactSource=Boolean(basis&&adopted&&Number(adopted)!==latestSource.version);
    let sourceComparison:InstructionSheet["sourceComparison"];
    if(draftAccess&&!selectedVersion&&latestSourceRound&&(seeded.sourceRound!==latestSourceRound||differentExactSource)){
      const before=seeded.sourceRound?await this.seed(db,order,seeded.sourceRound,differentExactSource?Number(adopted):undefined):{document:initialInstruction()};
      const proposed=await this.seed(db,order,latestSourceRound);
      if(proposed.sourceRound&&proposed.sourceVersion)sourceComparison={sourceRound:proposed.sourceRound,sourceVersion:proposed.sourceVersion,before:before.document,proposed:proposed.document,groups:[...new Set([...changedInstructionSourceGroups(before.document,proposed.document),...productionDifferences(seeded.document,proposed.document)])]};
    }
    const sourceReview:InstructionSheet["sourceReview"]=review?{sourceRound:review.after_state.sourceRound,...(typeof review.after_state.sourceVersion==='number'?{sourceVersion:review.after_state.sourceVersion}:{}),instructionVersion:review.after_state.version,decisions:review.after_state.decisions,reviewedAt:new Date(review.created_at).toISOString(),reviewedBy:review.display_name??"",...(review.after_state.priorMeasurements?{priorMeasurements:review.after_state.priorMeasurements}:{})}:undefined;
    const activePattern=!original&&order.sourceId&&latestSourceRound?await currentSizedPattern(db,order.sourceId,latestSourceRound):null;
    const technicalTable=activePattern?.artifact.body.baseSizeTable??null;
    // Only the editor may compare with the adopted round. Historical snapshots never receive live defaults.
    const reference=draftAccess&&!selectedVersion&&seeded.sourceRound&&seeded.sourceRound===latestSourceRound&&!sourceComparison
      ?(row?(draftSeed??await this.seed(db,order,seeded.sourceRound)).document:seeded.document):undefined;
    // Before this guard, same-round drafts could contain local overrides.
    // Reuse source review to repair them without touching frozen releases.
    // The designer can change production crafts within a published round.
    // Let the editor adopt that change without first saving a dummy draft.
    if(row&&reference&&latestSourceRound&&(row.version!==published||activePattern?.sizeRevision||await developmentAmendmentsAvailable(db)&&
       (await db.query(`SELECT 1 FROM digital_development_amendments WHERE source_id=$1 AND round_number=$2
         AND changes->0->>'field'='productionCraft' LIMIT 1`,[order.sourceId,latestSourceRound])).rowCount)){
      const allowed=bulkAppend(seeded.document,reference)&&await this.hasBulkAppend(db,id,latestSourceRound,seeded.document);
      const groups=productionDifferences(seeded.document,reference,allowed);
      if(groups.length)sourceComparison={sourceRound:latestSourceRound,sourceVersion:latestSource.version,before:seeded.document,proposed:reference,groups};
    }
    const factorySource=reference&&{fabrics:reference.fabrics,accessories:reference.accessories,composition:reference.composition,comments:reference.comments,process:reference.process};
    const release=selectedVersion?(await db.query(`SELECT after_state->>'format' AS format,CASE WHEN $3::boolean THEN after_state->'annex' END AS basis FROM audit_events
      WHERE entity_type='digital_instruction' AND entity_id=$1 AND action='instruction_factory_annex'
       AND after_state->>'version'=$2::text`,[id,selectedVersion,editable])).rows[0]:undefined;
    const annex=editable?(selectedVersion?release?.basis:
      await annexBasis(db,order,seeded.document,name)):undefined;
    const factoryAnnex=annex?await annexView(db,actor,annex):undefined;
    // Include upstream changes that need not advance the instruction version.
    // Exclude generated row IDs, live timers and viewer-specific display data.
    const executionLines=editable&&cutStarted&&!version&&!original
      ?await instructionExecution(db,order,seeded.document.secondaryCraft??'无'):undefined;
    const sourceRevision=draftAccess&&!selectedVersion?createHash('sha256').update(JSON.stringify([
      await instructionExecutionRevision(db,order),order.sourceId,latestSourceRound,latestSource?.version,technicalTable,annex,order.lines.map(line=>[line.lineId,line.color,line.poNumber,line.customerDeliveryDate,line.factoryDeliveryDate,line.sizes])
    ])).digest('hex'):undefined;
    const preparation=await preparationAdoption(db,{kind:'order',id});
    const adoption=!original&&preparation;
    const fixedVersion=selectedVersion??(row?.version===published?published:null);
    const lineMap:Record<string,string[]>=!order.sourceId?{}:fixedVersion
      ?preparation?await publishedFabricLines(db,id,order.sourceId,fixedVersion):{}
      :Object.fromEntries(Object.entries(await productionMaterialScopes(db,order.sourceId,id))
          .map(([key,ids])=>[sourcedInstructionMaterialId(id,order.sourceId!,key),ids]));
    const fabricLineIds=Object.fromEntries(seeded.document.fabrics.flatMap((r:InstructionDocument['fabrics'][number])=>lineMap[r.id]?.length?[[r.id,lineMap[r.id]!]]:[]));
    return { ...(Object.keys(fabricLineIds).length?{fabricLineIds}:{}), ...(executionLines?{executionLines}:{}), ...(release?.format==='workbook'?{factoryWorkbook:true as const}:{}), ...(factoryAnnex?{factoryAnnex}:{}), ...(sourceRevision?{sourceRevision}:{}), ...(selectedVersion&&!original?{originalOrder:row.order_snapshot as DigitalOrder}:{}), ...(factorySource?{factorySource}:{}), orderTimeEnabled:await acceptsNewOrderTime(db),...(await readInitialTimelineInput(db,{kind:'order',id})?{timelineSchemaVersion:2 as const}:{}),...(technicalTable?{technicalSizeTable:technicalTable}:{}),...(adoption?{readiness:await new ProductionReadinessService(this.database).read(actor,{kind:'order',id},db,'instruction')}:{}), metadata:await documentMetadata(db,row), order: original&&selectedVersion?row.order_snapshot:selectedVersion ? {...row.order_snapshot,lines:(row.order_snapshot as DigitalOrder).lines.map(line=>{const current=order.lines.find(l=>l.lineId===line.lineId);return current?{...line,poNumber:current.poNumber,formalStyleNo:current.formalStyleNo,temporaryStyleNo:current.temporaryStyleNo}:line;})} : order, currentOrderVersion:order.version,currentDeliveryDate:order.contractDeliveryDate, document: seeded.document,...(seeded.patternRevision!==undefined?{patternRevision:seeded.patternRevision}:{}), version: row?.version ?? 0,
      publishedVersion: selectedVersion ?? published, isPublishedSnapshot:Boolean(selectedVersion), sourceRound: seeded.sourceRound, latestSourceRound,...(basis?{developmentBasis:basis}:{}), ...(sourceComparison?{sourceComparison}:{}),...(sourceReview?{sourceReview}:{}),
      versions: (await db.query("SELECT version FROM digital_instruction_versions WHERE production_order_id=$1 ORDER BY version DESC", [id])).rows.map(r => r.version),
      // Historic direct orders may have no development or technical system.
      // Root retains the existing instruction-backed handover for those orders.
      productionFieldsLocked:seeded.sourceRound!==null||!isRootActor(actor),
      ...(draftAccess&&!selectedVersion&&seeded.sourceRound&&isRootActor(actor)&&!sourceComparison?{canAppendBulkSpecial:true as const}:{}),
      legacyManualSizes:!order.sourceId&&!adoption&&!technicalTable&&!published,
      canEdit: draftAccess && !version && (Boolean(row) || this.creationEnabled), cutStarted, merchandiserName: name,
      ...dates, printedBy: (await db.query("SELECT display_name FROM app_users WHERE id=$1",[actor.actorId])).rows[0]?.display_name ?? "" };
  }
  private async command<T>(actor: TrustedActorContext, id: string, action: string, key: string, input: unknown, work: (db: PoolClient, order: DigitalOrder) => Promise<T>, leader = false, rejectingDate = false): Promise<T> {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) fail("缺少有效操作标识");
    const db = this.transactionClient??await this.database.connect();
    try {
      if(!this.transactionClient)await db.query("BEGIN"); await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
      await db.query("SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE", [id]);
      const { order } = await this.order(db, actor, id, !leader);
      if (leader && !isRootActor(actor) && !actor.actorRoles.includes("production_management")) digitalForbidden();
      const command = `instruction:${id}:${action}`, hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior = (await db.query("SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3", [actor.actorId, command, key])).rows[0];
      if (prior && prior.payload_hash !== hash) fail("操作标识已用于不同内容");
      if (prior) {
        const saved=prior.response as InstructionSheet;
        if(saved.factoryAnnex&&!canReadAnnexContacts(actor)){
          saved.factoryAnnex.factories=saved.factoryAnnex.factories.map(({name,code,work})=>({name,code,work}));
        }
        if(!this.transactionClient)await db.query("COMMIT"); return prior.response;
      }
      const state = (await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='order' AND resource_id=$1", [id])).rows[0]?.state;
      if (!rejectingDate && state && state !== "active") fail("母单已暂停或取消");
      if (!rejectingDate && await this.cutStarted(db, id)) fail("已经开裁，不能实质修改制单；编号请从母单补齐");
      const result = await work(db,order);
      await db.query("INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)", [actor.actorId, command, key, hash, JSON.stringify(result)]);
      await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,$4,'digital_instruction',$5,$6)", [randomUUID(), actor.requestId, actor.actorId, action, id, JSON.stringify({ action, version: (result as InstructionSheet).version })]);
      if(!this.transactionClient)await db.query("COMMIT"); return result;
    } catch (error) { if(!this.transactionClient)await db.query("ROLLBACK"); throw error; } finally { if(!this.transactionClient)db.release(); }
  }
  private async lockImageBindings(db: PoolClient, actor: TrustedActorContext, order: DigitalOrder, document: InstructionDocument) {
    const source = order.sourceId ? await developmentDocumentRow(db, order.sourceId) : null;
    const permitted = source?.status === "published" ? (source.document as DevelopmentDocument).files.filter(file => ["款图", "局部图", "工艺开发板"].includes(file.kind)).map(file => file.attachmentId) : [];
    const bindings: {attachmentId:string;claim:boolean}[]=[];
    for (const attachmentId of [...new Set(document.images.map(image=>image.attachmentId))].sort((a,b)=>a.localeCompare(b))) {
      const row = (await db.query("SELECT * FROM attachments WHERE attachment_id=$1 FOR UPDATE", [attachmentId])).rows[0];
      if (!row || row.status !== "ready" || !["image/jpeg", "image/png", "image/webp"].includes(row.mime_type)) fail("制单图片须为已上传完成的 JPG、PNG 或 WebP");
      const bound = (await db.query("SELECT 1 FROM digital_instruction_attachment_bindings WHERE production_order_id=$1 AND attachment_id=$2", [order.productionOrderId, attachmentId])).rowCount;
      const claim=!bound&&!(row.entity_type === "digital_development" && row.entity_id === order.sourceId && permitted.includes(attachmentId));
      if(claim&&(row.entity_type||row.uploaded_by!==actor.actorId))digitalForbidden();
      bindings.push({attachmentId,claim});
    }
    return async()=>{
      for(const {attachmentId,claim} of bindings){
        if(claim)await db.query("UPDATE attachments SET entity_type='digital_instruction',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[attachmentId,order.productionOrderId]);
        await db.query("INSERT INTO digital_instruction_attachment_bindings(production_order_id,attachment_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[order.productionOrderId,attachmentId]);
      }
    };
  }
  private async bindImages(db: PoolClient, actor: TrustedActorContext, order: DigitalOrder, document: InstructionDocument) {
    const bind=await this.lockImageBindings(db,actor,order,document);
    await bind();
  }
  private async assertConvertedFabricScope(db:Database,order:DigitalOrder,document:InstructionDocument,round?:number|null){
    if(!order.sourceId)return;
    const publication=await workbenchPreorderPublication(db,order.sourceId);
    if(!publication?.converted||!publication.document)return;
    const original=await developmentDocumentRow(db,order.sourceId,round??undefined);
    const active=new Set(publication.document.materials.map(material=>material.materialId));
    const removed=new Set((original?.document.materials as DevelopmentDocument['materials']|undefined)?.flatMap(material=>
     material.category!=='辅料'&&!active.has(material.materialId)?[sourcedInstructionMaterialId(order.productionOrderId,order.sourceId!,material.materialId)]:[])??[]);
    if(document.fabrics.some(material=>removed.has(material.id)))fail('本单已调整投料范围，请重新读取当前面料后继续制单');
  }
  async save(actor: TrustedActorContext, id: string, input: { expectedVersion: number; orderVersion: number; document: InstructionDocument;sourceRound?:number|null|undefined;expectedPatternRevision?:string|null|undefined;expectedSourceRevision?:string|undefined;expectedDevelopmentBasis?:string|undefined }, key: string) {
    return this.command(actor,id,"save",key,input,async(db,order) => {
      const current = await this.read(actor,id,db);
      if (!current.canEdit || current.version !== input.expectedVersion || order.version !== input.orderVersion) fail("母单或制单已更新，请重新打开");
      if(input.expectedSourceRevision!==undefined&&input.expectedSourceRevision!==current.sourceRevision)fail('制单来源已更新，请核对最新资料');
      if(current.developmentBasis!==input.expectedDevelopmentBasis)fail('开发资料已更新，请在原制单页重新读取并核对');
      if(current.version===0&&order.sourceId&&input.sourceRound===undefined)fail("首次保存请确认采用的开发轮次");
      if(current.version===0&&input.sourceRound!==undefined&&input.sourceRound!==current.sourceRound)fail("开发资料已更新，请重新读取初始制单后核对");
      if(input.expectedPatternRevision!==undefined&&input.expectedPatternRevision!==current.patternRevision)fail('纸样成果已更新，请重新读取制单后核对');
      const document=this.applyPatternUsage(input.document,current.document,current.document);
      document.preshrink=newSheetPreshrink();
      // Older clients can post a pending, empty usage after the first paper
      // result arrives. Only hydrate that placeholder from the matching ID.
      // A submitted value, a pinned revision or any other edit is checked as sent.
      const candidate=input.expectedPatternRevision===undefined&&current.patternRevision
        ?{...input.document,accessories:input.document.accessories.map((row,i)=>{
          const resolved=document.accessories[i]!;
          return row.patternRevision===null&&row.consumption===''&&resolved.patternRevision===current.patternRevision?resolved:row;
        })}:input.document;
      assertInstructionEdit(current,candidate,current.canAppendBulkSpecial);
      await this.assertConvertedFabricScope(db,order,document,current.sourceRound);
      await validateSpecialCraftChoices(db,input.document.craftSteps??[],current.document.craftSteps??[],'bulk');
      await this.bindImages(db,actor,order,document);
      await db.query(`INSERT INTO digital_instruction_documents(production_order_id,version,order_version,document,source_round,updated_by) VALUES($1,1,$2,$3,$4,$5)
        ON CONFLICT(production_order_id) DO UPDATE SET version=digital_instruction_documents.version+1,order_version=EXCLUDED.order_version,document=EXCLUDED.document,source_round=EXCLUDED.source_round,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`, [id,order.version,JSON.stringify(document),current.sourceRound,actor.actorId]);
      if(current.canAppendBulkSpecial&&bulkAppend(document,current.document)){
        await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
          VALUES($1,$2,$3,'instruction_bulk_craft_append','digital_instruction',$4,$5,$6)`,
          [randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({steps:current.document.craftSteps}),
           JSON.stringify({version:current.version+1,round:current.sourceRound,steps:document.craftSteps})]);
      }
      if(!current.version&&current.developmentBasis){
        const basis=await this.latestBoardSourceBasis(db,order);
        if(basis)await this.recordDevelopmentBasis(db,actor,id,'instruction_board_basis_bound',basis,1);
      }
      await recordInstructionWork(db,actor.actorId,id,'draft_saved',current.version+1);
      return this.read(actor,id,db);
    });
  }
  async reviewSource(actor:TrustedActorContext,id:string,input:InstructionSourceReview,key:string){
    return this.command(actor,id,"source_review",key,input,async(db,order)=>{
      const current=await this.read(actor,id,db),comparison=current.sourceComparison;
      if(!current.canEdit||current.version!==input.expectedVersion||order.version!==input.orderVersion)fail("母单或制单已更新，请重新核对");
      if(input.expectedSourceRevision!==undefined&&input.expectedSourceRevision!==current.sourceRevision)fail('制单来源已更新，请核对最新资料');
      if(!comparison)return fail("开发资料已变化，请重新核对最新资料");
      if(comparison.sourceRound!==input.sourceRound||comparison.sourceVersion!==input.sourceVersion)fail("开发资料已变化，请重新核对最新资料");
      if(input.decisions.length!==comparison.groups.length||new Set(input.decisions.map(item=>item.group)).size!==input.decisions.length||input.decisions.some(item=>!comparison.groups.includes(item.group)))fail("请逐项选择采用新值或保留本单原值");
      assertInstructionEdit(current,input.document);
      if(input.decisions.some(item=>item.action==='retain'&&item.group!=='comments'&&item.group!=='images'))fail('生产资料须采用原岗位有效版本');
      let document:InstructionDocument;
      try{document=applyInstructionSourceReview(this.applyPatternUsage(input.document,current.document,current.document),comparison.proposed,input.decisions,comparison.before,current.productionFieldsLocked);}catch{return fail("核对后的资料超出制单限制或尺码不一致，请调整后重试");}
      document.preshrink=newSheetPreshrink();
      await this.assertConvertedFabricScope(db,order,document,comparison.sourceRound);
      await validateSpecialCraftChoices(db,document.craftSteps??[],current.document.craftSteps??[],'bulk');
      await this.bindImages(db,actor,order,document);
      await db.query(`INSERT INTO digital_instruction_documents(production_order_id,version,order_version,document,source_round,updated_by) VALUES($1,1,$2,$3,$4,$5)
        ON CONFLICT(production_order_id) DO UPDATE SET version=digital_instruction_documents.version+1,order_version=EXCLUDED.order_version,document=EXCLUDED.document,source_round=EXCLUDED.source_round,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`,[id,order.version,JSON.stringify(document),comparison.sourceRound,actor.actorId]);
      const priorMeasurements=input.document.unit!==document.unit?{unit:input.document.unit,sizes:input.document.sizes,measurements:input.document.measurements}:undefined;
      await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state) VALUES($1,$2,$3,'instruction_source_decisions','digital_instruction',$4,$5,$6)",[randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({sourceRound:current.sourceRound,version:current.version}),JSON.stringify({sourceId:order.sourceId,sourceRound:comparison.sourceRound,sourceVersion:comparison.sourceVersion,version:current.version+1,decisions:input.decisions,...(priorMeasurements?{priorMeasurements}:{})})]);
      return this.read(actor,id,db);
    });
  }
  async publish(actor: TrustedActorContext,id:string,input:{expectedVersion:number;orderVersion:number;expectedPatternRevision?:string|null|undefined;expectedReadinessRevision?:string|undefined;expectedSourceRevision?:string|undefined;expectedDevelopmentBasis?:string|undefined},key:string) {
    return this.command(actor,id,"publish",key,input,async(db,order) => {
      const current=await this.read(actor,id,db);
      if (!current.canEdit || !current.version || current.version!==input.expectedVersion || order.version!==input.orderVersion) fail("母单或制单已更新，请重新打开");
      if(current.publishedVersion===current.version)return current;
      if(input.expectedSourceRevision!==undefined&&input.expectedSourceRevision!==current.sourceRevision)fail('制单来源已更新，请核对最新资料');
      if(current.developmentBasis!==input.expectedDevelopmentBasis)fail('开发资料已更新，请在原制单页重新读取并核对');
      if(input.expectedPatternRevision!==undefined&&input.expectedPatternRevision!==current.patternRevision)fail('纸样成果已更新，请重新读取制单后核对');
      const previous=current.publishedVersion?(await db.query('SELECT document FROM digital_instruction_versions WHERE production_order_id=$1 AND version=$2',[id,current.publishedVersion])).rows[0]?.document as InstructionDocument|undefined:undefined;
      const originalCraftSource=order.sourceId?await this.seed(db,order,current.sourceRound??undefined):null;
      if(originalCraftSource&&current.document.craftSteps?.some(step=>step.craftKind==='special'))await validateSpecialCraftChoices(db,current.document.craftSteps??[],[...(previous?.craftSteps??[]),...(originalCraftSource.document.craftSteps??[])],'bulk');
      if(current.sourceRound!==current.latestSourceRound||current.sourceComparison)fail("开发单有新资料，请逐项核对采用或保留后发布");
      const basis=current.developmentBasis?await this.latestBoardSourceBasis(db,order):undefined;
      if(originalCraftSource?.sourceRound)assertInstructionRelease(current.document,originalCraftSource.document,current.technicalSizeTable,previous,
        bulkAppend(current.document,originalCraftSource.document)&&await this.hasBulkAppend(db,id,originalCraftSource.sourceRound,current.document));
      const readiness=await productionReadiness(db,id);
      let previousDemand:ActiveWarehouseInstructionDemand|undefined;
      // Printing scope survives even when the warehouse has no matching per-piece quantity.
      const fabricLineIds:Record<string,string[]>={...current.fabricLineIds};
      let warehouseDemand:ReturnType<typeof captureWarehouseInstructionDemand>=null;
      if(readiness.adoption){if(input.expectedReadinessRevision!==readiness.instructionRevision&&input.expectedReadinessRevision!==readiness.revision)fail('产前依据已变化，请刷新并核对当前有效资料');if(readiness.finalReasons.length)fail(readiness.finalReasons.join('；'));
       const technical=(await currentSizedPattern(db,order.sourceId!,current.sourceRound!))!.artifact;
       if(!instructionMatchesTechnicalSizes(current.document,order,technical.body.baseSizeTable))fail('制单尺寸与当前有效技术尺寸表不一致，请明确采用技术表；缺订购尺码请由设计师或纸样师补齐');
       if(readiness.document&&technical.artifactSetId===readiness.technical?.artifactRef?.id&&technical.version===readiness.technical.artifactRef.version){
        const inherited=originalCraftSource??await this.seed(db,order,current.sourceRound!);
        if(current.publishedVersion)previousDemand=(await readWarehouseInstructionDemands(db,[id])).get(id);
        const previousTracked=previousDemand?.demand.tracked;
        // Bind the published demand to the same verified original receipts.
        // A filled-in fabric composition must not manufacture a new stock identity.
        const handover=readiness.materials.find(row=>row.kind==='design_handover'&&row.scopeRef==='whole');
        const applied=handover?.valid&&handover.investmentScopeBasis?.purchasePlan?handover.preorderApplicability:undefined;
        const preorderReferences=applied?.full&&applied.sourceVersion===readiness.document.version&&applied.roundNumber===current.sourceRound
          ?applied.originalFingerprints:{};
        const scopes=await productionMaterialScopes(db,order.sourceId!,id);
        const design=readiness.document.document as DevelopmentDocument;
        if(design.materialUsageSource==='published_pattern'){
         const review=await latestCostReview(db,order.sourceId!);
         const approved=review?.snapshot.orderId===id&&await matchesReviewedSource(db,review,readiness.document.version)&&matchesReview(review,id,await productionLines(db,id))
          ?review.snapshot.rows:undefined;
         for(const material of design.materials){
          const row=approved?.find(r=>r.rowId===material.materialId);
          // The approved all-PO scope takes precedence over the sample colour.
          const matched=row&&!scopes[material.materialId]&&material.garmentColor
           ?(row.productionScope?.lines??order.lines).map(l=>l.lineId)
           :materialLineScope(order.lines,scopes[material.materialId],material.garmentColor);
          if(matched)scopes[material.materialId]=matched;
         }
        }
        const fabricIds=new Set(current.document.fabrics.map(row=>row.id));
        for(const [key,lineIds] of Object.entries(scopes)){
         const fabricId=sourcedInstructionMaterialId(id,order.sourceId!,key);
         if(fabricIds.has(fabricId)&&lineIds.length)fabricLineIds[fabricId]=lineIds;
        }
        warehouseDemand=captureWarehouseInstructionDemand({order,preorderReferences,round:current.sourceRound!,document:current.document,inherited:inherited.document,
         scopes,
         materials:(readiness.document.document as DevelopmentDocument).materials,artifact:technical,adoptedTarget:{sourceId:order.sourceId!,round:current.sourceRound!},...(previousTracked?{previousTracked}:{})});
       }
      }
      const issues=instructionErrors(current.document,order);if(issues.length)fail(issues.join("；"));
      const bind=await this.lockImageBindings(db,actor,order,current.document);
      const operation={kind:'instruction_publish' as const,orderId:id,input:{expectedVersion:input.expectedVersion,orderVersion:input.orderVersion,
        ...(input.expectedSourceRevision?{expectedSourceRevision:input.expectedSourceRevision}:{}),
        ...(input.expectedDevelopmentBasis?{expectedDevelopmentBasis:input.expectedDevelopmentBasis}:{}),
        ...(input.expectedPatternRevision!==undefined?{expectedPatternRevision:input.expectedPatternRevision}:{}),
        ...(input.expectedReadinessRevision!==undefined?{expectedReadinessRevision:input.expectedReadinessRevision}:{})}};
      return automaticOrderTime(this.database,db,actor,operation,async()=>{
        const annex=await annexBasis(db,order,current.document,current.merchandiserName);
        if(JSON.stringify(await annexView(db,actor,annex))!==JSON.stringify(current.factoryAnnex))fail('工厂资料已更新，请核对最新资料');
        await bind();
        await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'instruction_factory_annex','digital_instruction',$4,$5)",
          [randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({version:current.version,format:'workbook',annex})]);
        await db.query("INSERT INTO digital_instruction_versions(production_order_id,version,order_version,document,order_snapshot,source_round,published_by,published_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,current.version,order.version,JSON.stringify(current.document),JSON.stringify(order),current.sourceRound,actor.actorId,businessNow().toISOString()]);
        await db.query("UPDATE digital_instruction_documents SET published_version=version,document=$2 WHERE production_order_id=$1",[id,JSON.stringify(current.document)]);
        if(order.sourceId&&originalCraftSource?.sourceRound&&originalCraftSource.sourceVersion&&originalCraftSource.sourceRound===current.sourceRound)
         await captureInstructionCraftPriceLineage(db,actor,id,order.sourceId,originalCraftSource.sourceRound,originalCraftSource.sourceVersion,current.version,current.document,originalCraftSource.document);
        if(basis)await this.recordDevelopmentBasis(db,actor,id,'instruction_board_basis_published',basis,current.version);
        if(readiness.adoption)await db.query('INSERT INTO digital_instruction_preparation_bases(production_order_id,instruction_version,readiness_revision,technical_revision,basis_json) VALUES($1,$2,$3,$4,$5)',[id,current.version,readiness.instructionRevision,readiness.technical!.revision,JSON.stringify({artifact:readiness.technical!.artifactRef,review:readiness.technical!.reviewRef,comment:readiness.technical!.finalCommentRef,...(basis?{developmentBasis:basis}:{}),fabricScope:{sourceId:order.sourceId,lineIds:fabricLineIds},...(warehouseDemand?{warehouseDemand}:{})})]);
        if(warehouseDemand&&readiness.document)
          await holdFirstPatternUsage(db,actor.actorId,{version:current.version,demand:warehouseDemand},readiness.document.document.materials,previousDemand);
        await recordInstructionWork(db,actor.actorId,id,'published',current.version,{technicalRevision:readiness.technical?.revision??null});
        await instructionNotice(db,order,current.version,"大货制单已发布",`instruction:${id}:${current.version}`);
        await new BulkPreparationService(this.database).sync(db,actor,id);
        if(order.sourceId&&(current.document.craftSteps?.some(step=>step.craftKind==='special')||previous?.craftSteps?.some(step=>step.craftKind==='special')||(await developmentDocumentRow(db,order.sourceId))?.document?.craftSteps?.some((step:{craftKind:string})=>step.craftKind==='special')))await assembleQuotation(db,order.sourceId,actor.actorId);
        return this.read(actor,id,db);
      });
    });
  }
  async requestDate(actor:TrustedActorContext,id:string,input:InstructionDateRequest,key:string){
    await new PoCustomerDateService(this.database).request(actor,id,input,key);
    return this.read(actor,id);
  }
  async decisionReceipt(actor:TrustedActorContext,id:string,requestId:string,approved:boolean,key:string){return new PoCustomerDateService(this.database).decisionReceipt(actor,id,requestId,approved,key);}
  async saveReceipt(actor:TrustedActorContext,id:string,key:string){return instructionSaveReceipt(this.database,actor,id,key);}
  async decideDate(actor:TrustedActorContext,id:string,requestId:string,approved:boolean,key:string){
    await new PoCustomerDateService(this.database).decide(actor,id,requestId,approved,key);
    try{return await this.read(actor,id);}catch(cause){
      const error=new ApplicationError('PO_CUSTOMER_DECISION_READ_UNAVAILABLE','原改期决定已返回，当前制单资料读取失败；请只读核对原决定回执',503);
      Object.defineProperty(error,'cause',{value:cause});throw error;
    }
  }
  async legacyDateGuard(db: PoolClient, id: string) {
    if (!(await db.query("SELECT to_regclass('digital_instruction_documents') AS relation")).rows[0]?.relation) return false;
    const state=(await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='order' AND resource_id=$1",[id])).rows[0]?.state;
    if(state && state!=="active")fail("母单已暂停或取消");
    if(await this.cutStarted(db,id))fail("已经开裁，不能实质修改客户交付期");
    return true;
  }
  async legacyDateNotice(db: PoolClient, actor: TrustedActorContext, id: string, title: string, key: string, directorsOnly=false) {
    if (!(await db.query("SELECT to_regclass('digital_instruction_notices') AS relation")).rows[0]?.relation) return;
    await instructionNotice(db,await this.identity().readWithClient(actor,id,db),null,title,key,directorsOnly);
  }
  async authorizeUpload(actor:TrustedActorContext,id:string){const current=await this.read(actor,id);if(!current.canEdit)digitalForbidden();}
  async originalVersions(actor:TrustedActorContext,id:string,page:number,q:string){
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await this.order(db,actor,id);
      const row=(await db.query(`WITH matching AS (SELECT version,published_at,source_round FROM digital_instruction_versions WHERE production_order_id=$1 AND ($2::text='' OR strpos(lower('大货制单 已发布版本 '||version),lower($2))>0)),
       chosen AS (SELECT * FROM matching ORDER BY version DESC LIMIT 15 OFFSET $3)
       SELECT (SELECT count(*)::int FROM matching) AS total,COALESCE(jsonb_agg(jsonb_build_object('version',version,'publishedAt',published_at,'sourceRound',source_round) ORDER BY version DESC),'[]'::jsonb) AS items FROM chosen`,[id,q,(page-1)*15])).rows[0]!;
      await db.query('COMMIT');return {id,page,pageSize:15,total:row.total,items:row.items};
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async originalVersion(actor:TrustedActorContext,id:string,version:number){
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const sheet=await this.read(actor,id,db,version,true);
      const row=(await db.query('SELECT order_snapshot FROM digital_instruction_versions WHERE production_order_id=$1 AND version=$2',[id,version])).rows[0]??digitalNotFound();
      // Keep the saved PO/style identities. The normal historical reader's
      // current-label overlay remains unchanged for its existing consumers.
      const saved={...sheet};delete saved.technicalSizeTable;delete saved.sourceComparison;delete saved.readiness;
      await db.query('COMMIT');return {...saved,order:row.order_snapshot as DigitalOrder,canEdit:false};
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async canDownloadOriginal(actor:TrustedActorContext,id:string,version:number,attachmentId:string){
    const sheet=await this.originalVersion(actor,id,version);
    return sheet.document.images.some(image=>image.attachmentId===attachmentId)&&this.canDownload(actor,id,attachmentId);
  }
  async canDownload(actor:TrustedActorContext,id:string,attachmentId:string){
    const current=await this.read(actor,id);
    if(current.canEdit){
      if((await this.database.query("SELECT 1 FROM digital_instruction_attachment_bindings WHERE production_order_id=$1 AND attachment_id=$2",[id,attachmentId])).rowCount)return true;
      return current.document.images.some(image=>image.attachmentId===attachmentId)||Boolean(current.sourceComparison&&[...current.sourceComparison.before.images,...current.sourceComparison.proposed.images].some(image=>image.attachmentId===attachmentId));
    }
    return Boolean((await this.database.query("SELECT 1 FROM digital_instruction_versions v CROSS JOIN LATERAL jsonb_array_elements(v.document->'images') image WHERE v.production_order_id=$1 AND image->>'attachmentId'=$2 LIMIT 1",[id,attachmentId])).rowCount);
  }
}

import {lockedCostSources,onlyFormalScope,rejectLockedCost,sameCostInputs} from './final-cost-lock.js';
import {workbenchBoardBrief} from './development-workbench-board-brief.js';
import {boardOnlyContinuity} from './development-board-craft-continuity.js';
import {costFeeLabels,costItemKey,type DesignCosts,type DesignCostSheet} from '@dx-rework/contracts/digital-quotation';
import {sourceCostFees} from './cost-fee-settings.js';
import {bondingPriceKey} from '@dx-rework/contracts/digital-quotation';
import {developmentSourceLifecycle} from './development-source-lifecycle.js';
import {wholeSourceActive} from './whole-order-visibility.js';
import {currentCraftRanges,checkedRange} from "./production-craft-scope.js";
import {productionTrials,trialDecision,trialTarget} from './production-trials.js';
import {productionLines,productionMaterialScopes,productionScope,materialLineScope} from "./production-change-scope.js";
import {quotationMaterialConsumptionBasis,effectiveMaterialPriceBasis,quotationMaterialPricingUnit} from './quotation-material-unit.js';
import {notifySpecialCraftQuotes} from './special-craft-quotation-todos.js';
import {readInstructionCraftPriceLineage,readOriginalDevelopmentCraftDecisions} from './secondary-craft-instruction-lineage.js';
import {craftQuoteForBoardParent,matchedBoardCraftApprovalBasis,matchedCraftApprovalRequirements,originalBoardCraftStep,readCraftBoardParent} from './secondary-craft-board-lineage.js';
import {craftStepIdentity,craftStepLabel,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {BudgetDocument,BudgetRow} from '@dx-rework/contracts/digital-budget';
import {isDevelopmentMaterialPlaceholder,type DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import type {QuotationAssignment,QuotationAssembly,QuotationConsumptionSource} from '@dx-rework/contracts/digital-quotation';
import {developmentDocumentRow} from './development-round-repository.js';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {publishedMaterialUsages,matchesPatternSource,publishedTechnicalArtifact,technicalDocumentFingerprint} from './development-technical-repository.js';
import {businessNow} from '../acceptance-clock/business-time.js';

export type CraftPriceOrigin={rowId:string;scopeId:string;round:number;sourceVersion:number}&
 ({kind:'instruction';quoteId:string;instructionVersion:number;designSourceId:string;designRound:number;designVersion:number;boardStepId?:string}|{kind:'board';quoteId:string;stepId:string});
export type PriceSource={finishingUnitPrice?:string;actorId:string;role:string;version:number;recordedAt:string;documentPriceHash?:string;unitCorrectionVersion?:number;secondaryCraftDecisionId?:string;craftPriceOrigin?:CraftPriceOrigin};
export type AssembledQuotation={quote_id:string;source_id:string|null;production_order_id:string|null;version:number;confirmed_version:number|null;document:BudgetDocument;assignments:QuotationAssignment[];consumption_sources:Record<string,QuotationConsumptionSource>;price_sources:Record<string,PriceSource>;assembly?:QuotationAssembly|null};
/** The original approval is carried separately from any new local revision.
 * Only a current exact craft row may use the stored provenance to read it. */
export function inheritedCraftPriceOrigin(quote:AssembledQuotation,rowId:string){
 const ref=quote.assembly?.rows[rowId],price=quote.price_sources[rowId],origin=price?.craftPriceOrigin;
 return ref?.kind==='craft'&&price?.secondaryCraftDecisionId&&origin&&
  ref.stage===(origin.kind==='board'?'development':'bulk')?origin:undefined;
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function rowId(sourceId:string,key:string){const h=digest([sourceId,key]);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;}

const commercialFingerprint=(document:DevelopmentDocument)=>technicalDocumentFingerprint({...document,craft:'无',washing:'免洗'});

type QuotationBasisChange={kind:'unchanged'|'source_pointer'|'commercial';movedToInstruction?:boolean;quote:AssembledQuotation};

/** Compare the effective source to the stored quote under the caller's lifecycle
 * lock. Calculation never writes, notifies, or changes the stored version. */
// A sheet can move the exact approved design step to its production row.
// Only its ID changes in the monetary document. Verify the original decision,
// scope, worker, units and all other rows before keeping the commercial version.
function isInstructionHandoff(old:AssembledQuotation,next:AssembledQuotation){
 const from=old.assembly,to=next.assembly;
 if(!from?.costSheet||!to||from.sourceVersion!==to.sourceVersion||from.roundNumber!==to.roundNumber||
    !isDeepStrictEqual(from.costSheet,to.costSheet)||!isDeepStrictEqual(old.consumption_sources,next.consumption_sources))return false;
 const moved=new Map<string,string>();
 for(const [id,ref] of Object.entries(to.rows)){
  if(from.rows[id]){
   if(!isDeepStrictEqual(from.rows[id],ref))return false;
   continue;
  }
  const price=next.price_sources[id],origin=price?.craftPriceOrigin;
  if(ref.stage!=='bulk'||!ref.craftRef||origin?.kind!=='instruction'||origin.quoteId!==old.quote_id||
    origin.designSourceId!==old.source_id||origin.designRound!==from.roundNumber||origin.designVersion!==from.sourceVersion||
    !price?.secondaryCraftDecisionId)return false;
  const before=from.rows[origin.rowId],previous=old.price_sources[origin.rowId];
  if(before?.stage!=='development'||before.craftRef?.libraryId!==ref.craftRef.libraryId||
    before.craftRef.libraryVersion!==ref.craftRef.libraryVersion||!previous||previous.craftPriceOrigin||
    !isDeepStrictEqual({...previous,craftPriceOrigin:origin},price))return false;
  moved.set(id,origin.rowId);
 }
 if(!moved.size)return false;
 const remap=<T extends {rowId:string}>(v:T)=>({...v,rowId:moved.get(v.rowId)??v.rowId});
 return isDeepStrictEqual(old.document,{...next.document,rows:next.document.rows.map(remap)})&&
  isDeepStrictEqual(old.assignments,next.assignments.map(remap))&&Object.entries(old.price_sources).every(([id,price])=>
   [...moved.values()].includes(id)||isDeepStrictEqual(next.price_sources[id],price));
}

export async function planQuotationBasis(db:PoolClient,sourceId:string,appliedVersion?:number,previousSource?:Awaited<ReturnType<typeof developmentDocumentRow>>,edit?:Pick<DesignCosts,'fees'|'loss'>):Promise<QuotationBasisChange|undefined>{
 if(!await wholeSourceActive(db,sourceId))return;
 const saved=await developmentDocumentRow(db,sourceId);
 if(saved?.document?.quotationMode!=='automatic_v1'||(await developmentSourceLifecycle(db,sourceId))?.is_draft)return;
 const document=saved.document as DevelopmentDocument,round=saved.round_number??1;
 const source=(await db.query('SELECT s.created_by,o.production_order_id FROM digital_production_sources s LEFT JOIN digital_production_orders o USING(source_id) WHERE s.source_id=$1',[sourceId])).rows[0];
 if(!source)return;
 const old=(await db.query('SELECT * FROM digital_quotation_documents WHERE source_id=$1 FOR UPDATE',[sourceId])).rows[0] as AssembledQuotation|undefined;
 // A historical manual quote is never silently converted, even when source data gains prices.
 if(old&&!old.assembly)return {kind:'unchanged',quote:old};
 // A legacy hash can only be upgraded against its actual source version.
 // Document-changing commands provide the pre-write row under the lifecycle lock.
 const legacySource=previousSource??saved;
 const legacyDocument=old?.assembly?.sourceVersion===legacySource?.version&&old?.assembly?.roundNumber===(legacySource?.round_number??1)?legacySource?.document as DevelopmentDocument:undefined;
 const priorMaterials=legacyDocument?.materials??(old?.assembly&&Object.values(old.assembly.rows).some(row=>row.kind==='material')
  ?(await developmentDocumentSnapshot(db,sourceId,old.assembly.roundNumber,old.assembly.sourceVersion,true))?.document.materials:undefined);
 const priorById=new Map(priorMaterials?.map(material=>[material.materialId,material]));
 const scopes=await productionMaterialScopes(db,sourceId,source.production_order_id);
 const ranges=await currentCraftRanges(db,sourceId,source.production_order_id,saved.version);
 // Only the native designer workflow has a source-frozen set of fees.
 const defaults=document.workbenchSheet&&document.materialUsageSource==='published_pattern'?await sourceCostFees(db,sourceId):undefined;
 const lines=defaults||ranges.size||Object.keys(scopes).length?await productionLines(db,source.production_order_id):[];
 const priorSheet=old?.assembly?.costSheet;
 const costSheet:DesignCostSheet|undefined=defaults?{
  roundNumber:round,expectedDocumentVersion:saved.version,
  pieces:lines.reduce((sum,line)=>sum+line.quantity,0)||null,materials:{},
  fees:edit?.fees??priorSheet?.fees??costFeeLabels.map(name=>({name,unitPrice:defaults.amounts[name]})),
  loss:edit?edit.loss:priorSheet?.loss??null,
 }:undefined;
 const board=Boolean(costSheet&&round>1&&await workbenchBoardBrief(db,sourceId,round));
 const priorApproved=old?.assembly?.costSheet&&priorSheet&&round>old.assembly.roundNumber&&
  (await lockedCostSources(db,[sourceId])).has(sourceId)?
   await developmentDocumentSnapshot(db,sourceId,old.assembly.roundNumber,old.assembly.sourceVersion,true):undefined;
 const continued=!!priorApproved&&sameCostInputs(priorApproved.document,document);
 const carryBoard=continued||Boolean(board&&priorSheet&&priorSheet.roundNumber<round&&
   await boardOnlyContinuity(db,sourceId,priorSheet.roundNumber,round));
 const productionEdit=old?.assembly?.roundNumber===round&&legacyDocument&&legacySource.version!==saved.version&&
   (await db.query("SELECT 1 FROM digital_development_amendments WHERE source_id=$1 AND document_version=$2 AND changes->0->>'field'='productionMaterial'",[sourceId,saved.version])).rowCount;
 const matches=(id:string,basis:string,legacyBasis:()=>string)=>{
  const ref=old?.assembly?.rows[id];
  return ref?.dependencyVersion===2?ref.basis===basis:Boolean(legacyDocument&&ref?.basis===legacyBasis());
 };
 const artifact=await publishedTechnicalArtifact(db,sourceId,round);
 const validArtifact=artifact&&!(board&&artifact.artifact.inheritedFrom)&&await matchesPatternSource(db,sourceId,round,document,artifact)?artifact:null;
 // A board can be opened before a replacement paper exists. Preserve
 // the approved quote in that interval; a blank artifact isn't a zero usage.
 if(continued&&old&&!validArtifact)return {kind:'unchanged',quote:old};
 const materialUsage=publishedMaterialUsages(validArtifact);
 const plan=(await db.query("SELECT entries FROM digital_development_round_arrangements WHERE source_id=$1 AND round_number=$2",[sourceId,round])).rows[0]?.entries??{};
 const trials=await productionTrials(db,sourceId);
 const tasks=(await db.query(`SELECT t.task_id,a.task_kind,a.assignee_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  WHERE a.source_id=$1 AND t.route_version=$2 AND t.state<>'cancelled' ORDER BY t.created_at,t.task_id`,[sourceId,round])).rows;
 // Special crafts reuse the printing task kind, but never its quotation identity.
 // Only mixed/special routes need this table; legacy automatic quotes keep their
 // original pre-timeline schema path.
 const craftRecipients=document.craftSteps?.some(step=>step.craftKind==='special')?(await db.query(`SELECT s.special_craft_id,s.craft_kind,s.step_id,p.task_id,a.assignee_id
  FROM digital_timeline_craft_steps s LEFT JOIN digital_timeline_task_positions p ON p.step_id=s.step_id AND p.phase='work'
  LEFT JOIN digital_production_tasks t ON t.task_id=p.task_id
  LEFT JOIN digital_production_task_access a ON a.task_id=t.task_id AND t.state<>'cancelled'
  WHERE s.source_id=$1 AND s.round_number=$2`,[sourceId,round])).rows:[];
 const recipient=(kind:string,fallback:string|null=null):string|null=>{
  const task=tasks.filter(t=>t.task_kind===kind&&!trials.some(trial=>trial.taskId===t.task_id)&&!craftRecipients.some(c=>c.task_id===t.task_id&&c.craft_kind==='special')).at(-1);
  return task?task.assignee_id:Object.hasOwn(plan,kind)?plan[kind]:fallback;
 };
 const rows:BudgetRow[]=[],assignments:QuotationAssignment[]=[],consumptions:AssembledQuotation['consumption_sources']={},prices:AssembledQuotation['price_sources']={};
 const materialPricingUnits:NonNullable<QuotationAssembly['materialPricingUnits']>={};
 const refs:QuotationAssembly['rows']={},at=businessNow().toISOString(),nextVersion=appliedVersion??(old?.version??0)+1;
 const add=(row:BudgetRow,assignment:QuotationAssignment,ref:QuotationAssembly['rows'][string])=>{rows.push(row);assignments.push(assignment);refs[row.rowId]=ref;};
 for(const m of document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m))){
  const id=m.materialId,tech=recipient('development_pattern',old?.assignments.find(a=>a.rowId===id)?.technicalAssigneeId??null),correction=quotationMaterialPricingUnit(m,old?.assembly?.materialPricingUnits?.[id]),unit=correction?.unit??m.pricingUnit??'';
  const lineScope=materialLineScope(lines,scopes[id],costSheet?m.garmentColor:undefined);
  if(lineScope)scopes[id]=lineScope;
  if(correction)materialPricingUnits[id]=correction;
  const basis=quotationMaterialConsumptionBasis(m,unit,commercialFingerprint(document),tech);
  const prior=old?.document.rows.find(r=>r.rowId===id),same=matches(id,basis,()=>digest([old!.assembly!.roundNumber,m.materialId,m.name,m.specification,unit,technicalDocumentFingerprint(legacyDocument!),tech]))
   &&(!legacyDocument||old?.assembly?.rows[id]?.dependencyVersion===2||commercialFingerprint(legacyDocument)===commercialFingerprint(document))
    ||Boolean(productionEdit&&legacyDocument&&priorById.has(id)&&old?.assembly?.rows[id]?.basis===quotationMaterialConsumptionBasis(m,unit,commercialFingerprint(legacyDocument),tech));
  const conversion=m.unitBasis&&m.unitBasis.purchase===unit&&m.unitBasis.usage!==unit?m.unitBasis:undefined;
  if(costSheet)costSheet.materials[id]={color:m.color,composition:m.composition,
   group:m.category!=='辅料'?'面料':m.expense??(m.samplePurpose==='包装'||m.samplePurpose==='吊牌'?'尾部辅料':'车缝辅料')};
  const designerOwned=m.category==='辅料'&&Boolean(costSheet||m.designerUsage);
  const sourceConsumption=designerOwned?undefined:materialUsage(id,conversion?.usage??unit);
  const artifactRevision=artifact?`${artifact.artifact.artifactSetId}:${artifact.artifact.version}`:'';
  const keepManual=document.materialUsageSource!=='published_pattern'&&same&&old?.consumption_sources[id]?.kind==='technical_manual'&&old.assembly?.rows[id]?.artifactRevision===artifactRevision;
  let consumption='';
  if(!designerOwned&&keepManual){consumption=prior?.consumption??'';consumptions[id]=old!.consumption_sources[id]!;}
  else if(sourceConsumption&&sourceConsumption.consumption!==''&&unit){
   consumption=sourceConsumption.consumption;
   const existing=old?.consumption_sources[id];
   consumptions[id]=same&&existing?.artifactRef?.id===validArtifact!.artifact.artifactSetId&&existing.artifactRef.version===validArtifact!.artifact.version?existing:
    {kind:'technical_artifact',actorId:validArtifact!.artifact.createdBy,version:nextVersion,recordedAt:at,artifactRef:{id:validArtifact!.artifact.artifactSetId,version:validArtifact!.artifact.version,materialId:id}};
  }
  else if(!designerOwned&&same&&old?.assembly?.roundNumber===round&&old?.consumption_sources[id]?.kind==='technical_artifact'&&artifactRevision&&old.assembly?.rows[id]?.artifactRevision===artifactRevision){
   // A craft-only edit does not revoke an already adopted material quantity.
   // A changed/withdrawn artifact head still requires a valid new source above.
   consumption=prior?.consumption??'';consumptions[id]=old.consumption_sources[id]!;
  }
  if(!consumption&&m.category==="辅料"&&m.designerUsage&&unit&&unit===m.quantityUnit&&unit===m.pricingUnit){
   consumption=m.designerUsage;
   consumptions[id]=same&&prior?.consumption===consumption&&old?.consumption_sources[id]?.kind==="designer_usage"?old.consumption_sources[id]:
     {kind:"designer_usage",actorId:saved.revision?.updated_by??saved.updated_by??source.created_by,version:saved.version,recordedAt:at};
  }
  const previous=priorById.get(id),oldBasis=old?.assembly?.rows[id]?.priceBasis;
  const priceBasis=effectiveMaterialPriceBasis(m,unit,previous&&prior?{material:previous,unit:prior.unit,priceBasis:oldBasis}:undefined);
  const override=old?.price_sources[id]?.documentPriceHash===priceBasis;
  const unitPrice=override?prior?.unitPrice??'':m.unitPrice??'';
  if(override&&old?.price_sources[id])prices[id]=old.price_sources[id]!;
  else if(unitPrice!==''&&unit)prices[id]=(same||carryBoard)&&oldBasis===priceBasis&&prior?.unitPrice===unitPrice&&old?.price_sources[id]?old.price_sources[id]!:{actorId:saved.revision?.updated_by??saved.updated_by??source.created_by,role:'development_document',version:saved.version,recordedAt:at};
  // The old assignment is part of the commercial fingerprint. Retain its
  // stored value without granting a pricing task or changing an existing version.
  const legacyOwner=old?.assembly?.rows[id]?.kind==='material'?old.assignments.find(a=>a.rowId===id)?.priceAssigneeId:null;
  add({...productionScope(lines,scopes[id]),...(conversion?{unitBasis:conversion}:{}),rowId:id,section:m.category==='辅料'?'辅料':'主料',category:m.category,name:m.name,specification:m.specification,unit,supplier:m.supplier,consumption,unitPrice},
   {rowId:id,technicalAssigneeId:tech,priceAssigneeId:legacyOwner??null,priceRole:'sample_designer'},
   {kind:'material',sourceRef:id,basis,dependencyVersion:2,stage:'development',artifactRevision,priceBasis});
 }
 const coverage=(key:string)=>{
  const range=ranges.get(key.replace(/^craft:/,''));
  return range?{productionScope:checkedRange(range,lines)}:{};
 };
 const component=(key:string,name:string,kind:'ie'|'craft',priceRole:QuotationAssignment['priceRole'],craftRef?:{libraryId:string;libraryVersion:number;stepId:string|null},stage:'development'|'bulk'='development',inheritedPrice?:{priceSource:PriceSource;amount:string})=>{
  const id=rowId(sourceId,key),prior=old?.document.rows.find(r=>r.rowId===id);
  // Existing commercial hashes include the original ID. Keep that input only
  // for its matching row, never as authority or as the source of a new price.
  const original=old?.assembly?.rows[id]?.kind===kind?old.assignments.find(a=>a.rowId===id&&a.priceRole===priceRole):null;
  const worker=original?.priceAssigneeId??null;
  const basis=digest([key,commercialFingerprint(document),worker,...(craftRef?[craftRef.libraryId,craftRef.libraryVersion,stage]:[])]);
  const same=Boolean(productionEdit&&legacyDocument&&old?.assembly?.rows[id]?.basis===digest([key,commercialFingerprint(legacyDocument),worker,...(craftRef?[craftRef.libraryId,craftRef.libraryVersion,stage]:[])]))||
   matches(id,basis,()=>digest([old!.assembly!.roundNumber,key,technicalDocumentFingerprint(legacyDocument!),legacyDocument!.craftSteps??null,worker]))
   &&(!legacyDocument||old?.assembly?.rows[id]?.dependencyVersion===2||commercialFingerprint(legacyDocument)===commercialFingerprint(document));
  const existingPrice=old?.price_sources[id];
  const approvedPrice=kind==='craft'&&old&&old.assembly?.roundNumber===round&&existingPrice?.secondaryCraftDecisionId&&!existingPrice.craftPriceOrigin
   &&old.assignments.find(value=>value.rowId===id)?.priceRole===priceRole;
  const carried=carryBoard&&original&&prior&&old?.assembly?.rows[id]?.sourceRef===key;
  const quoteRound=old?.assembly?.rows[id]?.quoteRound??(carried?old?.assembly?.roundNumber:undefined);
  const preserve=(same||approvedPrice||carried)&&existingPrice&&!existingPrice.craftPriceOrigin;
  // Even an unchanged commercial fingerprint must bind the actual old
  // approval to its original board/step when entering the new round.
  const carryInherited=Boolean(inheritedPrice&&(!preserve||
   stage==='development'&&inheritedPrice.priceSource.craftPriceOrigin?.kind==='board'&&old?.assembly?.roundNumber!==round));
  const unitPrice=carryInherited?inheritedPrice!.amount:preserve?prior?.unitPrice??'':same&&!existingPrice?prior?.unitPrice??'':'';
  if(unitPrice!==''){if(carryInherited)prices[id]=inheritedPrice!.priceSource;else if(preserve)prices[id]=existingPrice;}
  add({...coverage(key),rowId:id,section:'外发工序',category:kind==='ie'?'IE加工':'工艺',name,specification:'',unit:'件',supplier:'',consumption:'1',unitPrice,
    ...(preserve&&!carryInherited&&prior?.poPrices?{poPrices:prior.poPrices}:{})},
   {rowId:id,technicalAssigneeId:null,priceAssigneeId:worker,priceRole},{kind,sourceRef:key,...(quoteRound&&(key===bondingPriceKey||priceRole==='embroidery_washing_merchandiser')?{quoteRound}:{}),basis,dependencyVersion:2,...(stage==='bulk'?{assignmentVersion:same?old?.assembly?.rows[id]?.assignmentVersion??old?.version??nextVersion:nextVersion}:{}),stage,...(craftRef?{craftRef}:{})});
 };
 component('ie:processing','IE加工单价','ie','ie_reviewer');
 // One price revision, one IE work item. Only sewing is an outsourcing reference.
 const sewingId=rowId(sourceId,'ie:processing'),sewing=prices[sewingId];
 if(sewing?.finishingUnitPrice!==undefined){
  const key='ie:finishing',id=rowId(sourceId,key);
  prices[id]=sewing;
  add({rowId:id,section:'外发工序',category:'尾部',name:'尾部',specification:'',unit:'件',supplier:'',consumption:'1',unitPrice:sewing.finishingUnitPrice},
   {rowId:id,technicalAssigneeId:null,priceAssigneeId:null,priceRole:'ie_reviewer'},
   {kind:'processing',sourceRef:key,basis:refs[sewingId]!.basis,stage:'development',dependencyVersion:2});
 }
 if(document.bondingPrice)component(bondingPriceKey,'压胶','craft','bonding_worker');
 const steps:CraftStepChoice[]=document.craftSteps??(document.craft==='无'?[]:document.craft==='印绣花'?[{craftKind:'embroidery',sequence:1},{craftKind:'printing',sequence:2}]:[{craftKind:document.craft==='印花'?'printing':'embroidery',sequence:1}]);
 // Formal production may add its own special craft. Only the exact adopted
 // development step can carry its original approval across the stage boundary.
 const instruction=source.production_order_id?(await db.query(`SELECT v.document,v.version FROM digital_instruction_documents d JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version WHERE d.production_order_id=$1`,[source.production_order_id])).rows[0]:null;
 const bulkSteps:CraftStepChoice[]=instruction?.document?.craftSteps??[];
 const bulkSpecial=bulkSteps.filter(step=>step.craftKind==='special'&&!trials.some(t=>t.adopted&&craftStepIdentity(t.step)===craftStepIdentity(step)));
 const useBulkSpecial=Boolean(instruction&&(bulkSpecial.length||old?.assembly&&Object.values(old.assembly.rows).some(row=>row.stage==='bulk'&&row.craftRef)||steps.some(step=>step.craftKind==='special')));
 const specialRecipients=craftRecipients.filter(row=>row.craft_kind==='special');
 const hasBoardCarry=saved.status==='published'&&steps.length>0&&!useBulkSpecial;
 const parent=hasBoardCarry?await readCraftBoardParent(db,sourceId,round):null;
 const parentQuote=parent?(parent.scopeId===sourceId&&old?.assembly?.roundNumber===parent.round?old:await craftQuoteForBoardParent(db,parent)):null;
 const parentDecisions=parent&&parentQuote?await readOriginalDevelopmentCraftDecisions(db,parentQuote.quote_id,parent.scopeId,parent.round):new Map<string,never>();

 for(const step of steps.filter(step=>!useBulkSpecial||step.craftKind!=='special'||trials.some(t=>t.adopted&&!t.stopped&&craftStepIdentity(t.step)===craftStepIdentity(step)))){
  const active=trials.find(t=>t.adopted&&!t.stopped&&craftStepIdentity(t.step)===craftStepIdentity(step));
  if(active){
   const target=trialTarget(sourceId,active),id=active.taskId;
   const decision=old&&await trialDecision(db,sourceId,active,old.quote_id);
   if(decision){
    const existing=old?.price_sources[id];
    prices[id]=existing?.secondaryCraftDecisionId===decision.decision_id?existing!:{
     actorId:decision.author_id,version:(old?.version??0)+1,recordedAt:new Date(decision.decided_at).toISOString(),
     role:'pattern_room_worker',secondaryCraftDecisionId:decision.decision_id};
   }
   add({...coverage(craftStepIdentity(step)),rowId:id,section:'外发工序',category:'工艺',name:target.label,specification:'',unit:'件',supplier:'',consumption:'1',
      unitPrice:decision?.payload.unitPrice??'',...(decision?.payload.poPrices?{poPrices:decision.payload.poPrices}:{})},
     {rowId:id,technicalAssigneeId:null,priceAssigneeId:null,priceRole:'pattern_room_worker'},
     {kind:'craft',sourceRef:'craft:'+craftStepIdentity(step),stage:'development',dependencyVersion:2,basis:target.basis});
   continue;
  }
  const own=step.specialCraft?specialRecipients.find(row=>row.special_craft_id===step.specialCraft!.id):null;
  const key=`craft:${craftStepIdentity(step)}`,craftRef=step.specialCraft?{libraryId:step.specialCraft.id,libraryVersion:step.specialCraft.version,stepId:own?.step_id??null}:undefined;
  const id=rowId(sourceId,key),rowRef:QuotationAssembly['rows'][string]={kind:'craft',stage:'development',sourceRef:key,basis:'',...(craftRef?{craftRef}:{})};
  let inheritedPrice:{priceSource:PriceSource;amount:string}|undefined;
  if(parent){
   const previousId=rowId(parent.scopeId,key),before=parentQuote?.assembly?.rows[previousId],beforePrice=parentQuote?.price_sources[previousId];
   const reused=old?.price_sources[id],carried=reused?.craftPriceOrigin?.kind==='board'?reused.craftPriceOrigin:null;
   const stepId=before&&beforePrice?.secondaryCraftDecisionId&&!beforePrice.craftPriceOrigin?await originalBoardCraftStep(db,parent.scopeId,parent.round,before):null;
   const exactDecision=beforePrice?.secondaryCraftDecisionId?parentDecisions.get(beforePrice.secondaryCraftDecisionId):null;
   const oldSource=stepId&&parentQuote?.assembly&&exactDecision?.rowId===previousId?{
    kind:'board' as const,quoteId:parentQuote.quote_id,rowId:previousId,scopeId:parent.scopeId,round:parent.round,sourceVersion:exactDecision.sourceVersion,stepId,
   }:beforePrice?.craftPriceOrigin?.kind==='board'?beforePrice.craftPriceOrigin:carried;
   const priorPrice=oldSource===carried?reused:beforePrice;
   if(oldSource&&priorPrice?.secondaryCraftDecisionId&&await matchedBoardCraftApprovalBasis(db,{sourceId,round,version:saved.version,document,ref:rowRef},
     {sourceId:oldSource.scopeId,round:oldSource.round,version:oldSource.sourceVersion,ref:before??rowRef,stepId:oldSource.stepId})){
    const approved=(await readOriginalDevelopmentCraftDecisions(db,oldSource.quoteId,oldSource.scopeId,oldSource.round)).get(priorPrice.secondaryCraftDecisionId);
    if(approved?.rowId===oldSource.rowId&&approved.sourceVersion===oldSource.sourceVersion&&approved.unit==='件'){
     inheritedPrice={amount:approved.unitPrice,priceSource:{...priorPrice,craftPriceOrigin:oldSource}};
    }
   }
  }
  component(key,craftStepLabel(step),'craft','pattern_room_worker',craftRef,'development',inheritedPrice);
 }
 const bulkAdopted=bulkSpecial.length?(await db.query(`SELECT s.special_craft_id,s.special_craft_version,s.step_id FROM digital_bulk_preparations p JOIN digital_timeline_craft_steps s ON s.route_ref=p.preparation_id OR s.route_ref IN (SELECT canonical_route_ref FROM digital_timeline_order_routes WHERE route_ref=p.preparation_id) WHERE p.production_order_id=$1 AND p.instruction_version=$2 AND p.source_round=$3 AND s.craft_kind='special'`,[source.production_order_id,instruction.version,round])).rows:[];
 const lineage=old&&instruction&&source.production_order_id&&bulkSpecial.length
  ?await readInstructionCraftPriceLineage(db,source.production_order_id,sourceId,round,instruction.version):null;
 const sourceDecisions=lineage&&old?await readOriginalDevelopmentCraftDecisions(db,old.quote_id,sourceId,round):new Map<string,never>();
 const adoptedDesign=lineage?await developmentDocumentSnapshot(db,sourceId,round,lineage.source_version,true):null;
 if(useBulkSpecial)for(const step of bulkSpecial){
  const key=`craft:bulk:${craftStepIdentity(step)}`;
  const adopted=bulkAdopted.find(row=>row.special_craft_id===step.specialCraft!.id&&row.special_craft_version===step.specialCraft!.version);
  const originalId=rowId(sourceId,`craft:${craftStepIdentity(step)}`),originalRef=old?.assembly?.rows[originalId]??old?.assembly?.priorCraftRows?.[originalId]?.ref;
  const oldPrice=old?.price_sources[originalId]??old?.assembly?.priorCraftRows?.[originalId]?.priceSource as PriceSource|undefined;
  const boardOrigin=oldPrice?.craftPriceOrigin?.kind==='board'?oldPrice.craftPriceOrigin:null;
  const originalChosen=Boolean(lineage&&lineage.steps.some(choice=>choice.libraryId===step.specialCraft!.id&&choice.libraryVersion===step.specialCraft!.version));
  let inheritedPrice:{priceSource:PriceSource;amount:string}|undefined;
  if(old&&lineage&&adoptedDesign&&originalChosen&&oldPrice?.secondaryCraftDecisionId&&originalRef?.stage==='development'&&
    originalRef.craftRef?.libraryId===step.specialCraft!.id&&originalRef.craftRef.libraryVersion===step.specialCraft!.version){
   const decisions=boardOrigin?await readOriginalDevelopmentCraftDecisions(db,boardOrigin.quoteId,boardOrigin.scopeId,boardOrigin.round):sourceDecisions;
   const decision=decisions.get(oldPrice.secondaryCraftDecisionId);
   const origin=boardOrigin??{quoteId:old.quote_id,rowId:originalId,scopeId:sourceId,round,sourceVersion:decision?.sourceVersion};
   if(decision?.rowId===origin.rowId&&decision.sourceVersion===origin.sourceVersion&&decision.unit==='件'){
    const current={sourceId,round,version:adoptedDesign.documentVersion,document:adoptedDesign.document,ref:originalRef};
    const previous={sourceId:origin.scopeId,round:origin.round,version:decision.sourceVersion,ref:originalRef};
    const applicable=boardOrigin?await matchedBoardCraftApprovalBasis(db,current,{...previous,stepId:boardOrigin.stepId}):
     Boolean(originalRef.craftRef.stepId&&await matchedCraftApprovalRequirements(db,current,previous));
    if(applicable)inheritedPrice={amount:decision.unitPrice,priceSource:{...oldPrice,craftPriceOrigin:{kind:'instruction',quoteId:origin.quoteId,rowId:origin.rowId,
     scopeId:origin.scopeId,round:origin.round,sourceVersion:decision.sourceVersion,instructionVersion:instruction.version,designSourceId:sourceId,
     designRound:round,designVersion:lineage.source_version,...(boardOrigin?{boardStepId:boardOrigin.stepId}:{})}}};
   }
  }
  component(key,craftStepLabel(step),'craft','pattern_room_worker',{libraryId:step.specialCraft!.id,libraryVersion:step.specialCraft!.version,stepId:adopted?.step_id??null},'bulk',inheritedPrice);
 }
 if(document.washing!=='免洗'){const key=`craft:${document.washing}`;component(key,document.washing,'craft','embroidery_washing_merchandiser');}
 // Derive billable rows on every assembly. A physical carton (or other named
 // material) always takes precedence over its per-piece allowance.
 if(costSheet){
  const present=new Set(rows.map(r=>costItemKey(r.name)));
  for(const fee of [...costSheet.fees,...(costSheet.loss===null?[]:[{name:'另加损耗',unitPrice:costSheet.loss}])]){
   const loss=fee.name==='另加损耗',key=loss?'cost:loss':'cost:fee:'+costItemKey(fee.name);
   if(!loss&&present.has(costItemKey(fee.name)))continue;
   const id=rowId(sourceId,key),basis=digest([key,fee.name,fee.unitPrice]),prior=old?.price_sources[id];
   prices[id]=prior&&old?.assembly?.rows[id]?.basis===basis?prior:
    {actorId:source.created_by,version:nextVersion,recordedAt:at,role:'design_cost'};
   add({rowId:id,section:'外发工序',category:loss?'另加损耗':'本款费用',name:fee.name,specification:'',unit:'件',supplier:'',consumption:'1',unitPrice:fee.unitPrice},
    {rowId:id,priceRole:'sample_designer',priceAssigneeId:null,technicalAssigneeId:null},
    {kind:'processing',sourceRef:key,basis,stage:'development',dependencyVersion:2});
  }
 }
 const output:BudgetDocument={fabricType:old?.document.fabricType??'',productCategory:old?.document.productCategory??document.template,monthSeries:old?.document.monthSeries??'',date:document.orderDate,currency:'人民币',rows,freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]};
 const priorCraftRows={...old?.assembly?.priorCraftRows};
 for(const [id,ref] of Object.entries(old?.assembly?.rows??{}))if(ref.craftRef&&!refs[id]){
  const row=old!.document.rows.find(row=>row.rowId===id),assignment=old!.assignments.find(a=>a.rowId===id);
  if(row&&assignment)priorCraftRows[id]={row,assignment,ref,...(old!.price_sources[id]?{priceSource:old!.price_sources[id]}:{})};
 }
 const assembly:QuotationAssembly={...(costSheet?{costSheet}:{}),...(Object.keys(priorCraftRows).length?{priorCraftRows}:{}),schemaVersion:1,sourceVersion:saved.version,roundNumber:round,...(Object.keys(materialPricingUnits).length?{materialPricingUnits}:{}),fingerprint:digest(Object.keys(materialPricingUnits).length?[output,assignments,refs,materialPricingUnits]:[output,assignments,refs]),rows:refs};
 if(old&&bulkSpecial.length&&isInstructionHandoff(old,{...old,assembly,document:output,price_sources:prices,consumption_sources:consumptions,assignments})){
  for(const ref of Object.values(refs))if(ref.assignmentVersion===nextVersion)ref.assignmentVersion=old.version;
  assembly.fingerprint=digest(Object.keys(materialPricingUnits).length?[output,assignments,refs,materialPricingUnits]:[output,assignments,refs]);
  return {kind:'source_pointer',movedToInstruction:true,quote:{...old,assembly,document:output,assignments,price_sources:prices,consumption_sources:consumptions}};
 }
 // A new paper version with identical commercial inputs updates lineage
 // only. Never relabel the original customer confirmation or frozen budget.
 if(carryBoard&&old?.assembly&&validArtifact&&isDeepStrictEqual(old.document,output)
  &&isDeepStrictEqual(old.price_sources,prices)&&(isDeepStrictEqual(old.assignments,assignments)||
   continued&&isDeepStrictEqual(old.assignments,assignments.map((a,i)=>refs[a.rowId]?.kind==='material'?
    {...a,technicalAssigneeId:old.assignments[i]?.technicalAssigneeId}:a)))
  &&isDeepStrictEqual(priorSheet?.materials,costSheet?.materials)
  &&rows.filter(r=>refs[r.rowId]?.kind==='craft').every(r=>isDeepStrictEqual(refs[r.rowId]?.craftRef,old.assembly?.rows[r.rowId]?.craftRef))){
  return {kind:'source_pointer',quote:{...old,assembly,consumption_sources:consumptions,assignments}};
 }
 if(old?.assembly&&isDeepStrictEqual(old.document,output)&&isDeepStrictEqual(old.assignments,assignments)
  &&isDeepStrictEqual(old.consumption_sources,consumptions)&&isDeepStrictEqual(old.price_sources,prices)
  &&isDeepStrictEqual({...old.assembly,...(priorSheet?{costSheet:{...priorSheet,expectedDocumentVersion:saved.version}}:{}),sourceVersion:saved.version},assembly)){
  if(old.assembly.sourceVersion===saved.version)return {kind:'unchanged',quote:old};
  return {kind:'source_pointer',quote:{...old,assembly}};
 }
 // A paper re-publication can replace the PLT and update the artifact
 // reference while keeping the exact approved economic rows and prices.
 if(priorSheet&&old?.assembly&&validArtifact&&old.assembly.roundNumber===round&&
   isDeepStrictEqual(old.document,output)&&isDeepStrictEqual(old.price_sources,prices)&&
   isDeepStrictEqual(old.assignments,assignments)&&isDeepStrictEqual({...priorSheet,expectedDocumentVersion:saved.version},costSheet)&&
   isDeepStrictEqual(old.assembly.materialPricingUnits,assembly.materialPricingUnits)&&
   (await lockedCostSources(db,[sourceId])).has(sourceId)){
  return {kind:'source_pointer',quote:{...old,assembly,consumption_sources:consumptions}};
 }
 return {kind:'commercial',quote:{quote_id:old?.quote_id??randomUUID(),source_id:sourceId,
  production_order_id:source.production_order_id??null,version:nextVersion,confirmed_version:old?.confirmed_version??null,
  document:output,assignments,consumption_sources:consumptions,price_sources:prices,assembly}};
}

/** Apply only within the transaction that calculated the plan. No snapshots or
 * frozen budget versions are written by either branch. */
export async function applyQuotationBasis(db:PoolClient,change:QuotationBasisChange,actorId:string,firstOrderId?:string):Promise<AssembledQuotation>{
 const quote=change.quote;
 if(change.kind==='unchanged')return quote;
 if(change.kind==='source_pointer'){
  if(!change.movedToInstruction){
   await db.query('UPDATE digital_quotation_documents SET assembly=$2,consumption_sources=$3,assignments=$4 WHERE quote_id=$1',[quote.quote_id,JSON.stringify(quote.assembly),JSON.stringify(quote.consumption_sources),JSON.stringify(quote.assignments)]);
   return quote;
  }
  await db.query(`UPDATE digital_quotation_documents SET assembly=$2,consumption_sources=$3,document=$4,
    assignments=$5,price_sources=$6 WHERE quote_id=$1`,[quote.quote_id,quote.assembly,quote.consumption_sources,quote.document,
     JSON.stringify(quote.assignments),quote.price_sources]);
  return quote;
 }
 // Defensive check for indirect rebuilds (including a stale task or
 // instruction). No commercial revision may supersede a final approval.
 if(quote.source_id&&(await lockedCostSources(db,[quote.source_id])).has(quote.source_id)&&
  !(firstOrderId&&quote.production_order_id===firstOrderId&&await onlyFormalScope(db,quote))&&
  !(await db.query('SELECT access_is_root_actor($1) AS allowed',[actorId])).rows[0]?.allowed)rejectLockedCost();
 const result=await db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,production_order_id,version,document,assignments,consumption_sources,price_sources,assembly,updated_by)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(quote_id) DO UPDATE SET version=EXCLUDED.version,document=EXCLUDED.document,assignments=EXCLUDED.assignments,
  consumption_sources=EXCLUDED.consumption_sources,price_sources=EXCLUDED.price_sources,assembly=EXCLUDED.assembly,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP RETURNING *`,
  [quote.quote_id,quote.source_id,quote.production_order_id,quote.version,JSON.stringify(quote.document),JSON.stringify(quote.assignments),JSON.stringify(quote.consumption_sources),JSON.stringify(quote.price_sources),JSON.stringify(quote.assembly),actorId]);
 const assembled=result.rows[0] as AssembledQuotation;await notifySpecialCraftQuotes(db,assembled);return assembled;
}

export async function assembleQuotation(db:PoolClient,sourceId:string,actorId:string,appliedVersion?:number,previousSource?:Awaited<ReturnType<typeof developmentDocumentRow>>){
 const change=await planQuotationBasis(db,sourceId,appliedVersion,previousSource);
 return change?applyQuotationBasis(db,change,actorId):undefined;
}

export function quotationHasPrice(q:AssembledQuotation,row:BudgetRow,assignment:QuotationAssignment|undefined){
 return Boolean(row.unitPrice!==''&&q.price_sources[row.rowId]&&
  (q.assembly?.rows[row.rowId]?.sourceRef.startsWith('cost:')&&q.price_sources[row.rowId]!.role==='design_cost'||
   q.assembly?.rows[row.rowId]?.kind==='material'||!q.assembly&&assignment?.priceRole==='sample_designer'||assignment&&['ie_reviewer','pattern_room_worker','embroidery_washing_merchandiser','bonding_worker'].includes(assignment.priceRole)&&[assignment.priceRole,'root_superuser'].includes(q.price_sources[row.rowId]!.role)));
}

export function quotationComplete(q:AssembledQuotation){
 return q.document.rows.length>0&&q.document.rows.every(row=>{
  const assignment=q.assignments.find(a=>a.rowId===row.rowId),material=!q.assembly||q.assembly.rows[row.rowId]?.kind==='material';
  return Boolean(row.name&&row.unit&&row.consumption!==''&&quotationHasPrice(q,row,assignment)&&(!material||(q.consumption_sources[row.rowId]&&(assignment?.technicalAssigneeId||q.consumption_sources[row.rowId]?.kind==='designer_usage'&&row.section==='辅料'))));
 });
}

import {readPricingProposal} from './quotation-pricing-recalculation.js';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {calculateQuotationPricing,calculateQuotationUnitCost,quotationDraftReviewSummary,QuotationPricingInputSchema,
  type DesignerQuotationStatus,type QuotationAssignment,type QuotationLineReviewCommand,type QuotationReadiness,type QuotationPricingInput,type QuotationResource,type QuotationReviewField} from '@dx-rework/contracts/digital-quotation';
import type {BudgetRow} from '@dx-rework/contracts/digital-budget';
import {businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import {DigitalProductionAccessPolicy,digitalForbidden,digitalNotFound} from './access-policy.js';
import {quotationComplete,quotationHasPrice,type AssembledQuotation} from './quotation-assembly.js';
import {publishedTechnicalArtifact,effectivePatternUsages} from './development-technical-repository.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {approvedSecondaryCraftRows,hasUnmappedSecondaryCraft,requiredCraftRows,secondaryCraftReady} from './secondary-craft-quotation.js';
import {secondaryCraftDecisionAuthorityReady} from './secondary-craft-approval-authority.js';

type ReadDatabase=Pick<PoolClient,'query'>;

const conflict=(message:string):never=>{throw new ApplicationError('QUOTATION_CONFLICT',message,409);};

function fieldSource(quote:AssembledQuotation,rowId:string,field:QuotationReviewField) {
  return field==='consumption' ? quote.consumption_sources[rowId] : quote.price_sources[rowId];
}

function rowKind(quote:AssembledQuotation,row:BudgetRow,assignment:QuotationAssignment|undefined){
  if(quote.assembly)return quote.assembly.rows[row.rowId]?.kind;
  if(row.section!=='外发工序')return 'material';
  if(assignment?.priceRole==='ie_reviewer')return 'ie';
  if(assignment)return requiredCraftRows(quote).some(craft=>craft.rowId===row.rowId)?'craft':'processing';
}

function costRows(quote:AssembledQuotation) {
  return quote.document.rows.map(row=>{
    const assignment=quote.assignments.find(value=>value.rowId===row.rowId);
    const kind=rowKind(quote,row,assignment);
    const usage=quote.consumption_sources[row.rowId];
    const hasIdentity=Boolean(kind&&row.name&&row.unit);
    const hasPrice=quotationHasPrice(quote,row,assignment);
    const hasUsage=Boolean(row.consumption!==''&&(kind!=='material'||
      row.section==='辅料'&&usage?.kind==='designer_usage'||
      assignment?.technicalAssigneeId&&usage&&(!quote.assembly||usage.kind==='technical_artifact')));
    return {row,kind,hasIdentity,hasPrice,hasUsage,complete:hasIdentity&&hasPrice&&hasUsage,
      requiresCraftReview:kind==='craft'};
  });
}

export function workbenchCost(quote:AssembledQuotation){
  return costRows(quote).every(value=>value.complete) ? calculateQuotationUnitCost(quote.document) : null;
}

type LineReview = {
  review_id:string;
  row_id:string;
  field:QuotationReviewField;
  reason:string;
  return_field_version:number|null;
  resubmit_field_version:number|null;
};

const roundFor=(quote:AssembledQuotation):number|null=>quote.assembly?.roundNumber??(quote.source_id===null?1:null);

async function currentTechnicalUse(db:ReadDatabase,quote:AssembledQuotation){
  const all=quote.document.rows.filter(row=>quote.assembly?.rows[row.rowId]?.kind==='material');
  if(!all.length)return {blocks:[] as string[],unresolvedRows:new Set<string>()};
  const source=quote.source_id?await developmentDocumentRow(db,quote.source_id):null;
  const round=quote.assembly?.roundNumber;
  const material=all.filter(row=>{
    if(quote.consumption_sources[row.rowId]?.kind!=='designer_usage'||row.section!=='辅料'||source?.round_number!==round)return true;
    const item=source?.document?.materials.find((m:{materialId:string})=>m.materialId===row.rowId);
    return !(item?.category==='辅料'&&item.pricingUnit===row.unit&&item.quantityUnit===row.unit&&item.designerUsage===row.consumption&&row.consumption!=='');
  });
  if(!material.length)return {blocks:[] as string[],unresolvedRows:new Set<string>()};
  const artifact=source?.document&&quote.source_id&&round!==undefined
    ?await publishedTechnicalArtifact(db,quote.source_id,round):null;
  if(!source?.document||source.round_number!==round||!artifact||!quote.source_id||!round){
    return {blocks:['待正式纸样技术成果'],unresolvedRows:new Set(material.map(row=>row.rowId))};
  }
  const retained=await effectivePatternUsages(db,quote.source_id,round,source.document,artifact);
  const unresolvedRows=new Set(material.filter(row=>{
    if(retained(row.rowId,row.unitBasis?.usage??row.unit)?.consumption!==row.consumption)return true;
    const adopted=quote.consumption_sources[row.rowId];
    return adopted?.kind!=='technical_artifact'||adopted.artifactRef?.id!==artifact.artifact.artifactSetId
      ||adopted.artifactRef.version!==artifact.artifact.version||adopted.artifactRef.materialId!==quote.assembly!.rows[row.rowId]?.sourceRef;
  }).map(row=>row.rowId));
  return {blocks:unresolvedRows.size?['待采用当前正式技术成果的单件用量']:[],unresolvedRows};
}

export async function assertCurrentWorkbenchTechnicalUse(db:PoolClient,quote:AssembledQuotation){
  const [block]=(await currentTechnicalUse(db,quote)).blocks;
  if(block)conflict(block);
}

// A retired pricing task cannot be resubmitted. Keep the original audit
// record, but only evaluate fields that can still be reviewed on this draft.
export function isDevelopmentMaterialPrice(quote:Pick<AssembledQuotation,'assembly'>,rowId:string,field:QuotationReviewField){
  return field==='unitPrice'&&quote.assembly?.rows[rowId]?.kind==='material';
}
export async function currentQuotationReviews(db:ReadDatabase,
  quote:Pick<AssembledQuotation,'quote_id'|'document'|'assembly'>,round:number|null){
  if(round===null)return [];
  const {rows:reviews}=await db.query<LineReview>(`SELECT review_id,row_id,field,reason,return_field_version,resubmit_field_version
    FROM digital_quotation_line_reviews WHERE quote_id=$1 AND round_number=$2 AND resolve_at IS NULL
    ORDER BY return_at,review_id`,[quote.quote_id,round]);
  const ids=new Set(quote.document.rows.map(row=>row.rowId));
  return reviews.filter(review=>ids.has(review.row_id)&&!isDevelopmentMaterialPrice(quote,review.row_id,review.field));
}

export async function readWorkbenchQuotation(db:ReadDatabase,quote:AssembledQuotation,resource:QuotationResource,actorId:string,customerCode?:string|null){
  const round=roundFor(quote);
  const reviews=await currentQuotationReviews(db,quote,round);
  const {rows:[draft]}=await db.query<{quote_version:number;pricing:{input:unknown;cost?:string|null;record?:{confirmedAt:string;evidenceNote:string}}}>(
    'SELECT quote_version,pricing FROM digital_quotation_pricing_drafts WHERE quote_id=$1 AND actor_id=$2',[quote.quote_id,actorId]);
  const audited=costRows(quote);
  const visibleReviews=reviews.map(review=>({
    reviewId:review.review_id,rowId:review.row_id,field:review.field,reason:review.reason,
    status:review.resubmit_field_version!==null&&fieldSource(quote,review.row_id,review.field)?.version===review.resubmit_field_version
      ?'resubmitted' as const:'returned' as const,
  }));
  const reviewsByRow=new Map<string,Array<'returned'|'resubmitted'>>();
  for(const review of visibleReviews){
    const group=reviewsByRow.get(review.rowId)??[];
    group.push(review.status);
    reviewsByRow.set(review.rowId,group);
  }
  const ready=await secondaryCraftReady(db),approved=ready?(await approvedSecondaryCraftRows(db,quote,false)).confirmed:new Map();
  const states=audited.map(({row,complete,requiresCraftReview})=>({
    complete,reviews:reviewsByRow.get(row.rowId)??[],
    craftApproval:requiresCraftReview?approved.has(row.rowId)?'approved' as const:'pending' as const:'not_applicable' as const,
  }));
  // A review of a retired row is retained for history. It cannot be resolved against another row.
  const result=quotationDraftReviewSummary(states);
  const releaseReady=ready&&await secondaryCraftDecisionAuthorityReady(db);
  const unmapped=await hasUnmappedSecondaryCraft(db,quote);
  const {blocks:technical,unresolvedRows}=await currentTechnicalUse(db,quote);
  const unitCost=technical.length?null:workbenchCost(quote);
  const reasons=[...technical];
  if(!quote.document.rows.length||audited.some(row=>!row.hasIdentity))reasons.push('待核对实际报价明细及单位');
  if(audited.some(row=>row.kind==='ie'&&!row.hasPrice))reasons.push('待IE加工价');
  if(audited.some(row=>row.kind==='material'&&!row.hasPrice))reasons.push(quote.assembly?'请核对开发资料中的材料单价和计价单位':'请核对原材料单价');
  if(quote.assembly)for(const {row,kind,hasPrice} of audited){
    if(kind!=='craft'||hasPrice)continue;
    const owner=quote.assignments.find(item=>item.rowId===row.rowId);
    const role=owner?.priceRole==='embroidery_washing_merchandiser'?'洗水跟单':'工艺师傅';
    reasons.push(row.name+'待'+role+'报价');
  }
  if(audited.some(row=>row.kind==='processing'&&!row.hasPrice))reasons.push('待原岗位报工序单价');
  if(!technical.length&&audited.some(row=>!row.hasUsage))reasons.push('请在原资料中补齐单件用量');
  if(result.counts.returned)reasons.push('待修改已退回的报价字段');
  if(result.counts.resubmitted)reasons.push('待复核已重新提交的报价字段');
  if(unmapped||result.counts.pendingCraftApproval)reasons.push('待工艺审批');
  if(customerCode===null)reasons.push('待明确客户');
  if(!releaseReady)reasons.push('待联合报价流程接通');
  const canMeasure=unitCost!==null&&quote.document.rows.length>0;
  const readiness:QuotationReadiness={canMeasure,
    canConfirm:canMeasure&&quotationComplete(quote)&&result.status==='awaiting_customer_confirmation'&&!reasons.length,
    reasons:reasons.length||canMeasure?reasons:['待核对单件用量和报价依据']};
  const rows:DesignerQuotationStatus['rows']=audited.map(({row,hasIdentity,hasUsage,hasPrice},i)=>{
    const state=states[i]!;
    return {rowId:row.rowId,state:state.reviews.includes('returned')?'returned':!hasIdentity||!hasUsage||unresolvedRows.has(row.rowId)?'needs_information':
      !hasPrice?'awaiting_price':state.reviews.includes('resubmitted')?'awaiting_review':state.craftApproval==='pending'?'awaiting_craft_approval':'complete'};
  });
  const designerStatus:DesignerQuotationStatus={resource,quoteId:quote.quote_id,version:quote.version,sourceVersion:quote.assembly?.sourceVersion??null,roundNumber:round,
    confirmedVersion:quote.confirmed_version??null,applicable:rows.length,completed:rows.filter(row=>row.state==='complete').length,rows,reasons:readiness.reasons,
    state:result.counts.returned?'returned':technical.length||!rows.length||!customerCode||rows.some(row=>row.state==='needs_information')?'needs_information':
      rows.some(row=>row.state==='awaiting_price')?'awaiting_price':
      result.counts.resubmitted?'awaiting_review':unmapped||result.counts.pendingCraftApproval?'awaiting_craft_approval':
      readiness.canConfirm?'awaiting_customer_confirmation':'unverified'};
  const saved=draft&&QuotationPricingInputSchema.safeParse(draft.pricing.input);
  return {resource,quoteId:quote.quote_id,version:quote.version,unitCost,...result,readiness,designerStatus,
    ...await readPricingProposal(db,quote,unitCost,draft),
    ...(unmapped&&result.status==='awaiting_customer_confirmation'?{status:'awaiting_craft_approval' as const}:{}),
    saved:draft&&saved?.success?{...(draft.pricing.record?{record:draft.pricing.record}:{}),input:saved.data,version:draft.quote_version}:null,reviews:visibleReviews,
    confirmation:releaseReady?'joint_release_ready' as const:'awaiting_joint_release' as const};
}

export async function assertNoOpenQuotationReviews(db:PoolClient,quote:AssembledQuotation){
 if((await currentQuotationReviews(db,quote,roundFor(quote))).length)conflict('请完成本报价当前项目的退回处理后再确认');
}

export async function persistWorkbenchPricing(db:PoolClient,quote:AssembledQuotation,actorId:string,input:QuotationPricingInput,record?:{confirmedAt:string;evidenceNote:string}){
  const cost=(await currentTechnicalUse(db,quote)).blocks.length?null:workbenchCost(quote),pricing=calculateQuotationPricing(cost,input);
  if(pricing.status==='price_out_of_range')conflict('按此倍率计算的客户单价超出金额范围');
  await db.query(`INSERT INTO digital_quotation_pricing_drafts(quote_id,actor_id,quote_version,pricing,updated_at)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(quote_id,actor_id) DO UPDATE SET
    quote_version=EXCLUDED.quote_version,pricing=EXCLUDED.pricing,updated_at=EXCLUDED.updated_at`,
  [quote.quote_id,actorId,quote.version,JSON.stringify({input,cost,record,...pricing}),businessNow().toISOString()]);
}

async function lockResponsibleRole(db:PoolClient,userId:string,role:string){
  if(!await new DigitalProductionAccessPolicy(db).lockActiveRole(userId,role))digitalForbidden();
}

function fieldTarget(quote:AssembledQuotation,rowId:string,field:QuotationReviewField){
  const row=quote.document.rows.find(value=>value.rowId===rowId)??digitalNotFound();
  const assignment=quote.assignments.find(value=>value.rowId===rowId)??digitalNotFound();
  const kind=rowKind(quote,row,assignment)??conflict('报价行的业务来源待核');
  if(quote.assembly?.rows[rowId]?.sourceRef==='ie:finishing')conflict('尾部与车缝由 IE 一并报价，请从加工单价行退回');
  if(field==='consumption'&&quote.assembly&&kind!=='material')conflict('按件计价的 IE 或工艺行没有独立用量办理');
  if(isDevelopmentMaterialPrice(quote,rowId,field))conflict('材料单价取自开发资料，无需退回报价');
  // The receipt records the prior author. A new price is owned by its actual author.
  const recipient=field==='consumption'?assignment.technicalAssigneeId:fieldSource(quote,rowId,field)?.actorId;
  if(!recipient)return conflict('请在原入口核对本字段的有效责任人');
  return {row,recipient,role:field==='consumption'?'pattern_room_worker':assignment.priceRole,
    version:fieldSource(quote,rowId,field)?.version??null,craft:kind==='craft'};
}

/** Called only by the already scoped, idempotent quotation transaction. */
export async function applyWorkbenchLineReview(db:PoolClient,quote:AssembledQuotation,actorId:string,designer:boolean,command:QuotationLineReviewCommand){
  const round=roundFor(quote)??conflict('没有可以核对的当前报价轮次');
  const at=businessNow().toISOString();
  if(command.action==='return'){
    if(!designer)digitalForbidden();
    const target=fieldTarget(quote,command.rowId,command.field);
    if(round!==command.expectedRound||target.version!==command.expectedFieldVersion)conflict('报价项或轮次已更新，请核对后再退回。');
    if(command.field==='consumption')await lockResponsibleRole(db,target.recipient,target.role);
    const inserted=await db.query(`INSERT INTO digital_quotation_line_reviews(review_id,quote_id,round_number,row_id,
      field,return_quote_version,return_field_version,reason,return_actor,return_at,recipient_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
    [randomUUID(),quote.quote_id,round,command.rowId,command.field,quote.version,target.version,command.reason,actorId,at,target.recipient]);
    if(inserted.rowCount!==1)conflict('这项已退回，正在等处理。');
    return;
  }
  const {rows:[review]}=await db.query<LineReview>(`SELECT review_id,row_id,field,reason,return_field_version,resubmit_field_version
    FROM digital_quotation_line_reviews WHERE quote_id=$1 AND round_number=$2 AND review_id=$3 AND resolve_at IS NULL FOR UPDATE`,
  [quote.quote_id,round,command.reviewId]);
  if(!review)return digitalNotFound();
  const target=fieldTarget(quote,review.row_id,review.field);
  if(command.action==='resubmit'){
    if(actorId!==target.recipient||fieldSource(quote,review.row_id,review.field)?.actorId!==actorId)digitalForbidden();
    await lockResponsibleRole(db,actorId,target.role);
    if(target.version!==command.expectedFieldVersion||target.version<=(review.return_field_version??0)
      ||review.resubmit_field_version!==null&&target.version<=review.resubmit_field_version||target.row[review.field]==='')conflict('请先在自己的工作区保存修改，再提交重报。');
    await db.query(`UPDATE digital_quotation_line_reviews SET resubmit_field_version=$2,resubmit_actor=$3,resubmit_at=$4
      WHERE review_id=$1`,[review.review_id,target.version,actorId,at]);
    return;
  }
  if(!designer)digitalForbidden();
  if(target.version!==command.expectedFieldVersion||review.resubmit_field_version!==target.version)conflict('本字段没有可复核的当前重报版本');
  if(target.craft&&(!await secondaryCraftReady(db)||!(await approvedSecondaryCraftRows(db,quote,true)).confirmed.has(review.row_id)))
    conflict('工艺报价须先核对本项当前版本的有效审批');
  await db.query('UPDATE digital_quotation_line_reviews SET resolve_actor=$2,resolve_at=$3 WHERE review_id=$1',[review.review_id,actorId,at]);
}

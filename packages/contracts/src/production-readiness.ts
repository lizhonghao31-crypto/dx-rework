import {z} from 'zod';

export const PREPARATION_RULE_VERSION='production-readiness-20261101';
export const PREPARATION_MATERIAL_KINDS=['design_handover','material_investment','fabric_receipt','color_confirmation','accessories_ready'] as const;
export type PreparationMaterialKind=typeof PREPARATION_MATERIAL_KINDS[number]|'style_label_ready'; // prior versions are read-only
export const preparationMaterialLabels:Record<PreparationMaterialKind,string>={design_handover:'设计交资料',material_investment:'投面辅料',fabric_receipt:'面料实际到仓',color_confirmation:'对色完成',accessories_ready:'辅料实物备齐',style_label_ready:'款号唛（历史记录）'};
const quantity=z.object({lineId:z.uuid().nullable(),materialId:z.uuid().nullable(),name:z.string().trim().min(1).max(200),quantity:z.number().positive().max(10000000),unit:z.string().trim().min(1).max(20)}).strict();
export const PreparationMaterialSubmissionSchema=z.object({
 kind:z.enum(PREPARATION_MATERIAL_KINDS),scopeRef:z.string().trim().min(1).max(150).default('whole'),
 expectedVersion:z.number().int().nonnegative(),state:z.enum(['ready','partial','unknown','withdrawn']),
 occurredAt:z.iso.datetime({offset:true}).nullable().optional(),note:z.string().trim().min(1).max(1000),
 quantities:z.array(quantity).max(400).default([]),evidenceIds:z.array(z.uuid()).max(40).default([]),
 sourceDocumentVersion:z.number().int().positive().nullable().default(null),
 orderInstructionVersion:z.number().int().positive().optional(),
 recipientId:z.uuid().nullable().default(null),
 investmentMaterialId:z.uuid().optional(),
 purchaseBasis:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 investmentAddition:z.object({recordId:z.uuid(),version:z.number().int().positive()}).strict().optional(),
 investmentQuantityCorrection:z.object({index:z.number().int().nonnegative(),previous:quantity}).strict().optional(),
}).strict().superRefine((x,c)=>{
 if(x.orderInstructionVersion!==undefined&&(x.kind!=='design_handover'||x.sourceDocumentVersion!==null))
  c.addIssue({code:'custom',path:['orderInstructionVersion'],message:'正式制单版本仅用于制单交接，不能同时引用开发资料版本'});
 if(x.investmentAddition&&(x.kind!=='material_investment'||!['ready','partial'].includes(x.state)||x.investmentQuantityCorrection||!x.quantities.length))
  c.addIssue({code:'custom',path:['investmentAddition'],message:'本次新投数量与原记录订正请分开办理'});
 if(x.investmentQuantityCorrection&&(x.kind!=='material_investment'||!['ready','partial'].includes(x.state)||x.quantities.length!==1))
  c.addIssue({code:'custom',path:['investmentQuantityCorrection'],message:'投面辅料订正必须明确原明细，且只提交一条替换明细'});
 if(x.investmentMaterialId&&(x.kind!=='material_investment'||!x.quantities.some(row=>row.materialId===x.investmentMaterialId)))
  c.addIssue({code:'custom',path:['investmentMaterialId'],message:'须选择本次实际登记的投面辅料'});
 if(['ready','partial'].includes(x.state)&&x.occurredAt===null)c.addIssue({code:'custom',path:['occurredAt'],message:'实际办理须填写真实发生时间'});
 if(['unknown','withdrawn'].includes(x.state)&&x.occurredAt)c.addIssue({code:'custom',path:['occurredAt'],message:'未知或撤回不填写完成时间'});
 if(x.state==='ready'&&['material_investment','accessories_ready'].includes(x.kind)&&!x.quantities.length)c.addIssue({code:'custom',path:['quantities'],message:'请记录本次物料及实际数量'});
 if(new Set(x.quantities.map(q=>JSON.stringify([q.lineId,q.materialId,q.name,q.unit]))).size!==x.quantities.length)c.addIssue({code:'custom',path:['quantities'],message:'同一款色物料及单位不能重复，请合并实际数量'});
 if(new Set(x.evidenceIds).size!==x.evidenceIds.length)c.addIssue({code:'custom',path:['evidenceIds'],message:'凭证不可重复'});
});
export type PreparationMaterialSubmission=z.infer<typeof PreparationMaterialSubmissionSchema>;
export const PreparationMaterialRecordSchema=PreparationMaterialSubmissionSchema.safeExtend({
 occurredAt:z.iso.datetime({offset:true}).nullable()
});
const WarehouseReceiptRefSchema=z.object({recordId:z.uuid(),version:z.number().int().positive()}).strict();
export const ConfirmPreorderMaterialApplicabilitySchema=z.object({sourceVersion:z.number().int().positive(),roundNumber:z.number().int().positive(),
 materialId:z.uuid(),handover:WarehouseReceiptRefSchema,investment:WarehouseReceiptRefSchema,
 evidenceIds:z.array(z.uuid()).min(1).max(40).refine(ids=>new Set(ids).size===ids.length,'凭证不可重复'),
 note:z.string().trim().min(1).max(1000),
}).strict();
export type ConfirmPreorderMaterialApplicability=z.infer<typeof ConfirmPreorderMaterialApplicabilitySchema>;
export type PreorderMaterialApplicabilityConfirmation={confirmedAt:string;evidenceIds:string[]};
export type PreorderMaterialApplicabilityCandidate=Pick<ConfirmPreorderMaterialApplicability,'sourceVersion'|'roundNumber'|'materialId'|'handover'|'investment'> &
 {name:string;fields:string[];state:'needs_same_material_proof'|'descriptive_fill'|'quantity_amendment';reason:string};
export const WarehouseReceiptSubmissionSchema=z.object({
 kind:z.enum(['fabric_receipt','accessories_ready']),
 scopeRef:z.string().trim().min(1).max(150).default('whole'),
 materialId:z.uuid(),lineId:z.uuid().nullable(),supplierId:z.uuid().nullable(),unit:z.string().trim().min(1).max(20),
 investment:WarehouseReceiptRefSchema,materialFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
 expectedReceiptVersion:z.number().int().nonnegative(),
 replaces:WarehouseReceiptRefSchema.optional(),
 receiptEvidenceLine:z.object({attachmentId:z.uuid(),documentNumber:z.string().trim().min(1).max(120),line:z.string().trim().min(1).max(120)}).strict().optional(),
 continuesReceipt:z.object({resource:z.object({kind:z.enum(['source','order']),id:z.uuid()}).strict(),
  key:z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),rowIndex:z.number().int().min(0).max(399).optional()}).strict().optional(),
 quantity:z.string().regex(/^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,6})?$/).refine(value=>Number(value)<=10000000,'实收数量超出允许范围'),
 occurredAt:z.iso.datetime({offset:true}).optional(),note:z.string().trim().max(1000).default(''),
 evidenceIds:z.array(z.uuid()).max(40).refine(ids=>new Set(ids).size===ids.length,'凭证不可重复').default([]),
}).strict().refine(value=>Number(value.quantity)>0||Boolean(value.replaces),'只有订正已登记的原收料才能记录零')
 .refine(value=>!value.replaces||Boolean(value.note),'订正请填写原因');
export const WarehouseReceiptBatchSchema=WarehouseReceiptSubmissionSchema.safeExtend({
 occurredAt:z.iso.datetime({offset:true})
});
const LegacyReceiptQuantityRefSchema=z.object({
 ref:WarehouseReceiptRefSchema,quantityRowKey:z.string().min(1).max(750),
}).strict();
const WarehouseReconciliationDocumentLineSchema=z.object({
 attachmentId:z.uuid(),documentNumber:z.string().trim().min(1).max(120),line:z.string().trim().min(1).max(120),
}).strict();
export const WarehouseReceiptReconciliationScopeSchema=z.object({
 scopeRef:z.string().trim().min(1).max(150),materialId:z.uuid(),lineId:z.uuid().nullable(),
 supplierId:z.uuid().nullable(),unit:z.string().trim().min(1).max(20),
 investment:WarehouseReceiptRefSchema,materialFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
 legacy:LegacyReceiptQuantityRefSchema,
}).strict();
const WarehouseReconciliationProofSchema=z.discriminatedUnion('mode',[
 z.object({mode:z.literal('document'),legacy:WarehouseReconciliationDocumentLineSchema,batch:WarehouseReconciliationDocumentLineSchema}).strict(),
 z.object({mode:z.literal('acceptance_attestation'),legacy:z.uuid(),batch:z.uuid()}).strict(),
]);
export const WarehouseReceiptReconciliationSchema=z.discriminatedUnion('action',[
 WarehouseReceiptReconciliationScopeSchema.extend({action:z.literal('confirm'),batch:WarehouseReceiptRefSchema,
  relation:z.enum(['independent','same_batch']),expectedGeneration:z.number().int().nonnegative(),
  proof:WarehouseReconciliationProofSchema,note:z.string().trim().min(1).max(1000)}),
 z.object({action:z.literal('revoke'),legacy:LegacyReceiptQuantityRefSchema,expectedGeneration:z.number().int().positive(),
  note:z.string().trim().min(1).max(1000)}).strict(),
]);
export const WarehouseReceiptAttestationSchema=WarehouseReceiptReconciliationScopeSchema.extend({
 batch:WarehouseReceiptRefSchema,side:z.enum(['legacy','batch']),relation:z.enum(['independent','same_batch']),
 note:z.string().trim().min(1).max(1000),
}).strict();
export type WarehouseReceiptReconciliation=z.infer<typeof WarehouseReceiptReconciliationSchema>;
export type WarehouseReceiptAttestation=z.infer<typeof WarehouseReceiptAttestationSchema>;
export const WarehouseNativeTaskQuerySchema=z.object({
 kind:z.enum(['preshrink','dispatch','craft']),status:z.enum(['open','completed']).default('open'),
 page:z.coerce.number().int().min(1).max(100000).default(1),search:z.string().trim().max(100).default(''),
}).strict();
export const WarehouseReceiptPageQuerySchema=z.object({
 status:z.enum(['open','completed']).default('open'),
 page:z.coerce.number().int().min(1).max(100000).default(1),search:z.string().trim().max(100).default(''),
}).strict();
export type WarehouseReceiptPageQuery=z.infer<typeof WarehouseReceiptPageQuerySchema>;
export type WarehouseNativeTaskQuery=z.infer<typeof WarehouseNativeTaskQuerySchema>;
export type WarehouseReceiptBatch=z.infer<typeof WarehouseReceiptBatchSchema>;
export type WarehouseReceiptBatchEvidence=Pick<WarehouseReceiptBatch,'kind'|'scopeRef'|'materialId'|'lineId'|'supplierId'|'unit'|'investment'|
 'materialFingerprint'|'replaces'|'quantity'|'receiptEvidenceLine'>;
type WarehouseQuantity={quantity:string;unit:string};
type WarehouseReceiptRef=z.infer<typeof WarehouseReceiptRefSchema>;
type ReconciledWarehouseBatch={ref:WarehouseReceiptRef;quantityRowKey?:string;quantity:WarehouseQuantity;occurredAt:string};
export type WarehouseReceiptReconciliationProjection={
 allowOperatorAttestation?:boolean;
 asOf:string;basisRevision:string;verified:WarehouseQuantity|null;received:WarehouseQuantity|null;
 pending:{ref:WarehouseReceiptRef;quantityRowKey:string;quantity:WarehouseQuantity;occurredAt:string|null;reason:string;evidenceIds:string[];generation:number;bindingState?:'confirmed'|'revoked'|'other_scope'}[];
 confirmed:{ref:WarehouseReceiptRef;quantityRowKey:string;generation:number;batch:WarehouseReceiptRef;
  relation:'independent'|'same_batch';quantity:WarehouseQuantity;attachmentIds:string[]}[];
 nativeNeedsReview:boolean;activeBatches:ReconciledWarehouseBatch[];firstArrival:ReconciledWarehouseBatch|null;
 procurementRemaining:string|null;eligibleForInspection:boolean;
};
export type WarehouseReceiptContinuation={resource:PreparationResource;key:string;rowIndex:number;quantityCount:number;
 row:PreparationMaterialRecord['quantities'][number]|null;
 occurredAt:PreparationMaterialRecord['occurredAt'];note:string;evidenceIds:string[]};
export const WarehouseReceiptContinuationQuerySchema=z.object({
 materialId:z.uuid(),scopeRef:z.string().trim().min(1).max(150),lineId:z.union([z.uuid(),z.literal('shared')]),
 cursor:z.string().regex(/^[A-Za-z0-9_-]+$/).max(1200).optional(),
}).strict();
export type WarehouseReceiptContinuationQuery=z.infer<typeof WarehouseReceiptContinuationQuerySchema>;
export type WarehouseReceiptContinuationPage={items:WarehouseReceiptContinuation[];nextCursor:string|null};
export type WarehouseReceiptMode={generation:number;mode:'active'|'safe_read'};
export type WarehouseReceiptWorkItem={
 // An empty, fully attributable stream is distinct from a missing quantity.
 noReceiptYet?:true;
 poNumber?:string|null;poColor?:string;
 cutover?:WarehouseReceiptMode;
 kind:WarehouseReceiptBatch['kind'];materialId:string;name:string;scopeRef:string;lineId:string|null;supplier:string|null;
 basis:{resource:PreparationResource;kind:WarehouseReceiptBatch['kind'];scopeRef:string;materialId:string;lineId:string|null;adoptedRef:string;supplierId:string|null;unit:string};
 purchase:{invested:WarehouseQuantity;investedAt:string;original:WarehouseReceiptRef;handover:WarehouseReceiptRef};
 received:WarehouseQuantity|null;
 productionRequired:WarehouseQuantity|null;
 productionReceiptGap?:string|null;
 balance:{unit:string|null;procurementRemaining:string|null;excessReceived:string|null;productionShortage:string|null;dispatchRemaining:string|null};
 reconciliation?:WarehouseReceiptReconciliationProjection;
 receiptVersion:number;
 activeBatches:{ref:WarehouseReceiptRef;quantity:WarehouseQuantity;occurredAt:string;evidenceIds?:string[]}[];
};
/** The rows are the current receipt work of one order. A PO split does
 * not restart receipt numbering for the same material and supplier. */
export function needsFirstDeliveryNote(rows:readonly WarehouseReceiptWorkItem[],item:WarehouseReceiptWorkItem):boolean{
 return !rows.some(row=>row.kind===item.kind&&row.materialId===item.materialId&&
  row.basis.supplierId===item.basis.supplierId&&row.basis.unit===item.basis.unit&&row.basis.adoptedRef===item.basis.adoptedRef&&
  row.activeBatches.some(batch=>Number(batch.quantity.quantity)>0));
}
export type WarehouseReceiptOrderView={
 items:WarehouseReceiptWorkItem[];
 history:Array<{ref:WarehouseReceiptRef;name:string;scope:string;quantity:WarehouseQuantity;occurredAt:string;evidenceIds:string[]}>;
};
export type WarehouseReceiptListItem=Pick<WarehouseReceiptWorkItem,'noReceiptYet'|'cutover'|'kind'|'materialId'|'name'|'lineId'|'scopeRef'|'supplier'|'received'|'productionRequired'|'balance'> & {
 reconciliation?:Pick<WarehouseReceiptReconciliationProjection,'basisRevision'|'verified'|'received'|'procurementRemaining'|'nativeNeedsReview'> & {pendingCount:number};
 id:string;resource:PreparationResource;orderNumber:string|null;issuedOrderNumber?:string|null;customerCode:string|null;orderRush?:true;
 poNumber:string|null; assigneeName:string|null; invested:WarehouseQuantity; investedAt:string;
};
export type WarehouseOrderItem={
 resource:PreparationResource;number:string;po:string[];orderRush?:true;
 colors?:Array<{color:string;quantity:number}>;
 recentReceipts?:Array<{name:string;quantity:WarehouseQuantity;occurredAt:string}>;
 receiptComplete:boolean|null;receipts:number;hasReceiptHistory?:true;held:string[];hasMaterials:boolean;
 preshrink?:{taskId:string;done:boolean};dispatch?:{taskId:string;done:boolean};
};
export type WarehouseOrderPage={items:WarehouseOrderItem[];page:number;total:number};
export type WarehouseFabricStock={order:string;material:string;po:string|null;supplier:string|null;remaining:string;unit:string};
// Display only. Never introduce a synthetic receipt into stock, inspection or readiness.
export function receiptDisplay(item:Pick<WarehouseReceiptWorkItem,'noReceiptYet'|'received'>,invested:WarehouseQuantity,pending:string|null){
 return item.noReceiptYet&&!item.received?{received:'0',pending:invested.quantity}:{received:item.received?.quantity??null,pending};
}
export type WarehouseReceiptPage={items:WarehouseReceiptListItem[];page:number;total:number};
export type PreparationMaterialRecord=z.infer<typeof PreparationMaterialRecordSchema>;
export const preparationInvestmentRowKey=(row:PreparationMaterialRecord['quantities'][number])=>
 JSON.stringify([row.materialId,row.lineId,row.unit,row.materialId?null:row.name]);
export type PreparationResource={kind:'source'|'order';id:string};
export type MaterialInvestmentScopeBasis={
  materialIds:string[];materialFingerprints:Record<string,string>;sourceDocumentVersion?:number;orderInstructionVersion?:number;fingerprint:string;
  handoverRecordId:string;handoverVersion:number;preorder?:true;purchasePlan?:true;
  approvedPoLineIds?:Record<string,string[]>;
 };
 type InvestmentOccurrence={fingerprint:string;occurredAt:string;firstInvestedAt?:string};
 export type PreorderInvestmentApplicability={sourceVersion:number;roundNumber:number;full:boolean;
   originalFingerprints:Record<string,string>;basisRevisions:string[];
   quantityDemand?:Record<string,{requested:string;originallyRecorded:string;remaining:string;unit:string}>};
 export type StyleLabelRecordRef={recordId:string;version:number;resource:PreparationResource;scopeRef:string;occurredAt:string|null};
 export type StyleLabelOccurrence={ruleVersion:number;orderId:string;lineId:string;requiredQuantity:number;requirementFingerprint:string;quantityFingerprint:string;
   record:StyleLabelRecordRef;completedAt:string|null;precision:'instant'|'unknown';source:StyleLabelRecordRef|null;reason:string|null};
 export type PreparationMaterialFact=Omit<PreparationMaterialRecord,'investmentQuantityCorrection'|'kind'>&{kind:PreparationMaterialKind;stockMaterialIds?:string[];retiredStockIds?:string[];warehouseReceipt?:WarehouseReceiptBatchEvidence;styleLabelOccurrences?:Record<string,StyleLabelOccurrence>;styleLabelRequirementsBasis?:{orderId:string;fingerprint:string};investmentScopeBasis?:MaterialInvestmentScopeBasis;investmentMaterialOccurrences?:Record<string,InvestmentOccurrence>;investmentQuantityOccurrences?:Record<string,InvestmentOccurrence>;preorderApplicability?:PreorderInvestmentApplicability;preorderApplicabilityAnchorVersion?:number;preorderApplicabilityConfirmation?:PreorderMaterialApplicabilityConfirmation;handoverMaterials?:Array<{name:string;quantity:string;color:string;specification:string;materialId?:string;category?:'主布'|'配布'|'辅料';supplier?:string;supplierId?:string;width?:string;weight?:string;composition?:string;quantityUnit?:string;garmentColor?:string;productionLineIds?:string[]}>;recordId:string;version:number;resource:PreparationResource;recordedAt:string;recordedBy:string;operatorName:string;valid:boolean;invalidReasons:string[]};
export const PreparationResponsibilitySchema=z.object({expectedVersion:z.number().int().nonnegative(),warehouseWorkerId:z.uuid().nullable().optional(),colorConfirmationWorkerId:z.uuid().nullable(),colorConfirmationRole:z.string().trim().min(1).max(100).nullable(),reason:z.string().trim().min(1).max(1000)}).strict().refine(x=>Boolean(x.colorConfirmationWorkerId)===Boolean(x.colorConfirmationRole),'对色确认人和现有岗位须同时选择');
export type PreparationResponsibility=z.infer<typeof PreparationResponsibilitySchema>;
export const PreparationAdoptionSchema=z.object({previewRevision:z.string().min(1),reason:z.string().trim().min(1).max(1000)}).strict();
export const InstructionDeliverySchema=z.object({instructionVersion:z.number().int().positive(),recipient:z.string().trim().min(1).max(200),occurredAt:z.iso.datetime({offset:true}),note:z.string().trim().min(1).max(1000),evidenceIds:z.array(z.uuid()).max(40).default([])}).strict();
export type InstructionDelivery=z.infer<typeof InstructionDeliverySchema>;
export type PreparationWindow={startedAt:string|null;dueAt:string|null;completedAt:string|null;minutes:number|null;reason:string|null;status:'waiting'|'running'|'overdue'|'completed_on_time'|'completed_late'|'unknown'};
export const CloseMaterialInvestmentReminderSchema=z.object({fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1).max(1000)}).strict();
export type MaterialInvestmentReminder={
 fingerprint:string;handoverId:string;handoverVersion:number|null;adoptedPlanId:string;
 startedAt:string|null;dueAt:string;warningAt:string|null;exclusive:boolean;
 calendar:'continuous'|'natural_days'|'beijing_sunday_excluded';percent:number;enabled:boolean;status:'waiting'|'warning'|'overdue';
 closed:{actorId:string;at:string;reason:string}|null;termination:{at:string|null;kind:'cancelled'|'special_closure'}|null;
};
export type PriorPurchase={recordId:string;version:number;materialId:string;name:string;lineId:string|null;unit:string;
 invested:string;received:string|null;issued:string|null;pending:string|null;unissued:string|null};
export const AdvanceApplicationSchema=z.object({
 basis:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1,'请填写提前投料原因').max(500),
 rows:z.array(z.object({materialId:z.uuid(),quantity:z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/)
  .refine(v=>Number(v)>0&&Number(v)<=10000000,'请填写有效申请数量')}).strict()).min(1).max(100),
}).strict();
export type AdvanceApplication=z.infer<typeof AdvanceApplicationSchema>;
export const AdvanceDecisionSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('approve')}).strict(),
 z.object({action:z.literal('return'),reason:z.string().trim().min(1,'请填写退回原因').max(500)}).strict(),
]);
export type AdvanceDecision=z.infer<typeof AdvanceDecisionSchema>;
export type PurchaseItem={materialId:string;name:string;specification:string;color:string;unit:string;price:string;supplier:string;
 supplierId:string;identity:string;issue?:string};
export type AdvanceRequest={id:string;sourceId:string;revision:number;style:string;number:string;applicant:string;submittedAt:string;
 status:'pending'|'approved'|'returned';reason:string;returnReason:string|null;total:string;
 rows:(PurchaseItem&{quantity:string;amount:string})[]};
export type StockCoverage={originalReceived?:string;unit:string;free:string;held:string;issued:string;transit:string;need:string;gap:string;over:string;cost:string;
 lines:{lineId:string;gap:string;held:string;issued:string;need:string}[]};
export const StockUseSchema=z.object({basis:z.string().min(1).max(100),rows:z.array(z.object({
 materialId:z.uuid(),lineId:z.uuid(),quantity:z.string().regex(/^[0-9]{1,12}(?:\.[0-9]{1,6})?$/).refine(q=>Number(q)>0)
}).strict()).min(1).max(400)}).strict();
export type StockUse=z.infer<typeof StockUseSchema>;
export const StockReturnSchema=z.object({issueId:z.uuid(),expectedRemaining:z.string().min(1).max(50),quantity:z.string().regex(/^[0-9]{1,12}(?:\.[0-9]{1,6})?$/).refine(q=>Number(q)>0)}).strict();
export type StockReturn=z.infer<typeof StockReturnSchema>;
export type StockBalance={id:string;sku:string;name:string;color:string;specification:string;unit:string;onHand:string;free:string;held:string;
 supplier:string;batch:string;receivedAt:string;issued:string;returned:string};
export type PurchaseLine=PurchaseItem&{
 // Advance approvals have one balance per material. These IDs restrict where it can be used.
 advanceLineIds?:string[];
 fabricReceipts?:{lineId:string|null;quantity:string}[];stock?:StockCoverage;purchaseScope?:'shared'|'po';invested:string;requested:string;remaining:string;amount:string;
 lines:{lineId:string;quantity:string;remaining:string}[]};
export type PurchasePlan={basis:string;priorStock?:{materialId:string;name:string;unit:string;held:string;issued:string;cost:string}[];mode:'advance'|'formal'|'blocked';warning?:string;review:number|null;
 rows:PurchaseLine[];total:string;remainingCost:string;requests:AdvanceRequest[]};
export type ProductionReadinessState={
 requiresColorMatching?:boolean|null;
 purchasePlan?:PurchasePlan;
 purchaseProgress?:Array<Pick<WarehouseReceiptWorkItem,'noReceiptYet'|'kind'|'materialId'|'lineId'|'name'|'received'>&
  {invested:WarehouseQuantity;pending:string|null}>;
 priorPurchases?:PriorPurchase[];
 warehouseReceiptCutover?:WarehouseReceiptMode;
 warehouseReceiptFacts?:WarehouseReceiptWorkItem[];
 warehouseReceiptPending?:{resource:PreparationResource;key:string};
 materialInvestmentReminder?:MaterialInvestmentReminder&{canClose:boolean};
 preorderApplicabilityCandidates?:PreorderMaterialApplicabilityCandidate[];
 sampleReceipt?:{round:number;documentVersion:number;occurredAt:string;confirmedByName:string|null};
 sourceIsPreorderDraft:boolean;sourceDocumentVersion:number|null;orderInstructionVersion?:number|null;lines:Array<{lineId:string;color:string;orderQuantity:number;poNumber?:string|null}>;resource:PreparationResource;orderId:string|null;sourceId:string|null;enrolled:boolean;ruleVersion:string|null;revision:string;
 facts:PreparationMaterialFact[];history:PreparationMaterialFact[];canRecord:PreparationMaterialKind[];
 responsibility:{version:number;warehouseWorkerId:string|null;colorConfirmationWorkerId:string|null;colorConfirmationRole:string|null};canAssign:boolean;
 canDeliverInstruction:boolean;canAcknowledgeAdoption:boolean;canAdopt:boolean;adoptionAcknowledged:boolean;adoptionReason:string|null;
 finalReasons:string[];technicalRevision:string|null;draftWindow:PreparationWindow;finalWindow:PreparationWindow;
 instructionDeliveries:Array<{eventId:string;instructionVersion:number;recipient:string;occurredAt:string;note:string;evidenceIds:string[]}>;
 ranges:Array<{rangeId:string;preparationId:string;kind:string;version:number;lineIds:string[];complete:boolean;pendingMaterialIds:string[];note:string;recordedAt:string;evidenceIds:string[];basis:Record<string,unknown>}>;
};
export const QualityNativeTaskQuerySchema=z.object({
  kind:z.enum(['craft','factory']),status:z.enum(['open','completed']).default('open'),
  page:z.coerce.number().int().min(1).max(100000).default(1),search:z.string().trim().max(100).default(''),
}).strict();
export type QualityNativeTaskQuery=z.infer<typeof QualityNativeTaskQuerySchema>;
export const QualityDirectoryQuerySchema=QualityNativeTaskQuerySchema.omit({kind:true});
export type QualityDirectoryQuery=z.infer<typeof QualityDirectoryQuerySchema>;
export type ReceiptWorkStage='configure'|'quantity_review'|'finishing'|'reworking'|'done';
export type QualityDirectoryItem={
 styleImageUrl?:string|null;work?:FinishingReceipt['work'];receiptNumber?:number|null;
 canInitiate?:boolean;canRecord?:boolean;eventId?:string|null;merchandiserName?:string|null;styleNo?:string;
 workStage?:ReceiptWorkStage|null;
 color?:string|null;receivedAt?:string|null;receivedDate?:string|null;hasWork?:boolean;
 id:string;orderId:string;designStyleNo:string|null;customerCode:string|null;
 poNumber:string|null;supplierName:string|null;quantity:number;qualifiedQuantity:number|null;dueAt:string|null;inspected:boolean;
 result:'passed'|'problem'|null;
 source:{kind:'factory';factoryDecisionId:string|null;productionId:string;lineId:string}|{kind:'garment';receiptId:string;quantityVersion:string}
 |{kind:'craft';stepRef:string|null;returnFactId:string;lineId:string;taskId:string};
};

export const ReceiptDirectoryQuerySchema=QualityDirectoryQuerySchema.extend({status:z.enum(['open','completed','all']).default('all')});
export type ReceiptDirectoryQuery=z.infer<typeof ReceiptDirectoryQuerySchema>;
export type FinishingReceipt={
 sourceImageAttachmentId?:string|null;merchandiserName?:string|null;
 receiptId:string;batchId:string;styleNo:string;poNumber:string|null;color:string|null;
 factoryName:string|null;quantity:number;receivedAt:string|null;receivedDate:string|null;
 work:{stage?:ReceiptWorkStage|null;orderId:string;number:string|null;kind:'inhouse_finishing'|'qc_rework';canResume:boolean;wholeBatch:boolean}|null;
};

export const GarmentInspectionSchema=z.object({
 quantityVersion:z.uuid(),expectedEventId:z.uuid().nullable(),result:z.enum(['qualified','unqualified']),
 attachmentIds:z.array(z.uuid()).min(1,'请上传检查报告').max(10).refine(ids=>new Set(ids).size===ids.length,'检查图片不可重复'),
}).strict();
export type GarmentInspectionInput=z.infer<typeof GarmentInspectionSchema>;
export type GarmentInspection={
 eventId:string;quantityVersion:string;result:GarmentInspectionInput['result'];attachmentIds:string[];
 operator:string|null;completedAt:string|null;qualifiedQuantity:number|null;problem:string;
};
export type GarmentReceiptDetail=Omit<FinishingReceipt,'work'> & {
 orderId:string|null;quantityVersion:string;receiptNumber:number|null;styleImageUrl:string|null;merchandiserName:string|null;
 precision:'date'|'instant';inspection:GarmentInspection|null;history:GarmentInspection[];previousEventId:string|null;
 work:FinishingReceipt['work'];canRecord:boolean;canInitiate:boolean;canResume:boolean;
};

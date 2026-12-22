import {quotationHistory} from './quotation-history.js';
import {developmentCraftOptions} from '@dx-rework/contracts/digital-development';
import {craftStepIdentity,craftStepLabel,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {approveFixtureCraftPrice} from './secondary-craft-approval-fixture.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {QuotationConfirmationSchema} from '@dx-rework/contracts/digital-quotation';
import {developmentDocumentRow} from '../../apps/api/src/production-platform/development-round-repository.js';
/** Synthetic customer confirmation through native commands. Never called by
 * application code and never disables a money/state/database business guard. */
export async function customerQuotationFixture(db:Pool,root:TrustedActorContext,orderId:string,total='100000',designer?:TrustedActorContext,
 originalIe?:{actor:TrustedActorContext;unitPrice:string},craft?:{maker:TrustedActorContext;approver:TrustedActorContext}){
 if(!root.actorRoles.includes('root_superuser'))throw new Error('Fixture requires its isolated Root actor');
 const name=(await db.query('SELECT current_schema() AS name')).rows[0].name;
 if(!/_[a-f0-9]{32}$/.test(name))throw new Error('Quotation fixture requires an owned disposable test schema');
 const order=(await db.query(`SELECT coalesce(s.created_by,o.created_by) AS created_by,o.customer_code,o.source_id FROM digital_production_orders o
  LEFT JOIN digital_production_sources s ON s.source_id=o.source_id WHERE o.production_order_id=$1`,[orderId])).rows[0];
 const confirming=designer?.actorId===order.created_by?designer:root;
 if(confirming===root&&order.created_by!==root.actorId)throw Error('Fixture requires the actual quotation author');
 const service=new DigitalQuotationService(db,true),resource={kind:'order' as const,id:orderId},rowId=randomUUID();
 const row=originalIe?{rowId,section:'外发工序' as const,category:'加工',name:'IE加工报价',specification:'单件加工',unit:'件',supplier:'',
  consumption:'1',unitPrice:''}:{rowId,section:'主料' as const,category:'TEST',name:'TEST 报价物料',specification:'TEST',unit:'件',supplier:'TEST',consumption:'',unitPrice:'1'};
 const assignment=originalIe?{rowId,technicalAssigneeId:null,priceAssigneeId:originalIe.actor.actorId,priceRole:'ie_reviewer' as const}:
  {rowId,technicalAssigneeId:root.actorId,priceAssigneeId:order.created_by,priceRole:'sample_designer' as const};
 const basis=craft&&order.source_id?await developmentDocumentRow(db,order.source_id):null;
 const steps:CraftStepChoice[]=basis?.document?.craftSteps??[];
 const procedure=basis?[
  ...developmentCraftOptions(basis.document).filter(c=>!c.key.startsWith('special:')).map(c=>({sourceRef:'craft:'+c.key,stage:'development',name:c.label})),
  ...steps.flatMap(step=>step.specialCraft?[{sourceRef:'craft:bulk:'+craftStepIdentity(step),stage:'bulk',name:craftStepLabel(step),
    craftRef:{libraryId:step.specialCraft.id,libraryVersion:step.specialCraft.version}}]:[]),
 ].map(({name,...ref})=>({rowId:randomUUID(),name,ref:{...ref,kind:'craft' as const}})):[];
 if(craft&&!procedure.length)throw Error('TEST original craft scope missing');
 const extra=procedure.map(({rowId,name})=>({rowId,section:'外发工序' as const,category:'工艺',name,specification:'',unit:'件',supplier:'',consumption:'1',unitPrice:''}));
 if(craft&&!originalIe)throw Error('TEST expected IE for the craft approval fixture');
 let quote=await quotationHistory(db).seed(root,resource,{expectedVersion:0,document:{fabricType:'TEST',productCategory:'TEST',monthSeries:'',date:'2026-01-01',
  currency:'人民币',rows:[row,...extra],freight:'0',cm:'0',salePrice:'',outsourcingScope:'TEST',outsourcingUnitPrice:originalIe?'':'1',imageAttachmentIds:[]},
  assignments:[assignment,...procedure.map(({rowId})=>({rowId,technicalAssigneeId:null,priceAssigneeId:craft!.maker.actorId,priceRole:'pattern_room_worker' as const}))]});
 if(originalIe){
  quote=await service.saveIePrice(originalIe.actor,resource,rowId,{expectedVersion:quote.version,unitPrice:originalIe.unitPrice},randomUUID());
  const source=basis??(order.source_id?await developmentDocumentRow(db,order.source_id):null);
  if(!source||!quote.quoteId)throw Error('Fixture requires the actual numbered development and IE record');
  // The shared downstream fixture isolates warehouse behavior and seeds only
  // the assembly identity. The actual IE input, stamp, customer confirmation
  // and adoption still come from native role commands. R6 separately tests
  // that the production automatic assembler generates this identity itself.
  await db.query('UPDATE digital_quotation_documents SET assembly=$2 WHERE quote_id=$1 AND version=$3',[quote.quoteId,
   JSON.stringify({schemaVersion:1,sourceVersion:source.version,roundNumber:source.round_number,
    fingerprint:'TEST already assembled role bindings',rows:{[rowId]:{kind:'ie',stage:'development',sourceRef:'ie:processing'},...Object.fromEntries(procedure.map(v=>[v.rowId,v.ref]))}}),quote.version]);
 }else quote=await quotationHistory(db).prior(root,resource,rowId,{expectedVersion:quote.version,consumption:'1'});
 if(craft){
  for(const item of procedure)await approveFixtureCraftPrice(service,craft.maker,craft.approver,resource,item.rowId,'1');
  quote=await service.read(confirming,resource);
 }
 const authority=(await db.query(`SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('digital_secondary_craft_quote_decisions')
  AND attname='approval_authority' AND NOT attisdropped) ready`)).rows[0]?.ready;
 await service.confirm(confirming,resource,QuotationConfirmationSchema.parse({expectedVersion:quote.version,customerCode:order.customer_code,customerConfirmedTotal:total,amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST disposable fixture customer confirmation, unrelated to real customer data',confirmedAt:businessNow().toISOString(),
  ...(authority&&confirming!==root?{workbenchPricing:{field:'customerUnitPrice',value:total}}:{})}),randomUUID());
 return {quoteVersion:quote.version,budgetVersion:1};
}

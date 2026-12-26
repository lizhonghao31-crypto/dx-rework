import {quotationCostRows} from '../../apps/web/src/digital-quotation-panel.js';
import {quotationHistory} from '../helpers/quotation-history.js';
import {taskResult} from '../helpers/development-task-result-fixture.js';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {calculateBudget} from '@dx-rework/contracts/digital-budget';
import {adoptBulkWashingWithClient} from '../../apps/api/src/production-platform/bulk-washing-repository.js';
import {assertAdoptedBudgetCurrent} from '../../apps/api/src/production-platform/budget-sourcing-adapter.js';
import {effectiveMaterialPriceBasis,quotationMaterialPriceBasis} from '../../apps/api/src/production-platform/quotation-material-unit.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import type {BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {DevelopmentRevisionSchema} from '@dx-rework/contracts/digital-development-rounds';
import {beijingCalendarDate,DigitalOrderCreateSchema,minimumInitialCustomerDate} from '@dx-rework/contracts/digital-production';
import type {Page} from 'playwright-core';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {readBudgetIeAdoption} from '../../apps/api/src/production-platform/quotation-budget-basis.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {CorrectSourcingCaseSchema,CreateSourcingCaseSchema} from '@dx-rework/contracts';
import {readIntegratedIeDirectory} from '../../apps/api/src/production-platform/ie-directory-reader.js';
import {ManagementReportingService} from '../../apps/api/src/reporting/management-reporting-service.js';
import {renderAuthorizedQuotationImages} from '../helpers/render-authorized-quotation-images.js';
import {SourcingService} from '../../apps/api/src/sourcing/sourcing-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {decideSeenSourcingOwner,readSeenSourcingOwnerReview} from '../helpers/sourcing-owner-approval-fixture.js';
import {createIndependentDevelopmentRevision} from '../../apps/api/src/production-platform/development-revision-source.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {acceptNativeCraftSample,exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {approveFixtureCraftPrice,bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import type {BudgetSourcingPreparation} from '@dx-rework/contracts/digital-budget';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
const quotationBrowserOptions={fullApp:true,orderTimeFlow:true,unifiedIeDirectory:true,sourcingFullDetail:true,sourcingTodos:true} as const;
(url?describe:describe.skip)('PR03 automatic quotation through original authenticated App and real PG',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'automatic-quotation-ui-'+randomUUID()),quotationBrowserOptions);});
 afterAll(async()=>{await h?.writeEvidence();await h?.dispose();});
 async function createBasisSample(){
  const designer=h.f.people['sample-designer']!,ie=h.f.people.ie!,forms=new DigitalDevelopmentService(h.db,true),quotes=new DigitalQuotationService(h.db,true);
  const number='TEST-QUOTE-BASIS-'+randomUUID(),source=await new DigitalProductionIdentityService(h.db,true).createSource(designer,
   {developmentType:'头版',designStyleNo:number,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),
   quotationMode:'automatic_v1',template:'上衣',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await h.f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 原品名',brand:'TEST 品牌',referenceNote:'TEST 原说明',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]}});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  const published=await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.readSnapshot(designer,resource),row=initial.rows.find(line=>line.assignment.priceRole==='ie_reviewer')!;
  const stored=async()=>(await h.db.query('SELECT quote_id,version,document,assignments,price_sources,assembly FROM digital_quotation_documents WHERE quote_id=$1',[initial.quoteId])).rows[0];
  const pagePath='/',api=h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation';
  const correction=async()=>forms.correctDesignerDocument(designer,source.sourceId,{roundNumber:1,expectedDocumentVersion:published.version,
   styleName:'TEST 修订品名',referenceNote:'TEST 修订说明',reason:'TEST 仅订正品名和参考说明'},randomUUID());
  return {designer,ie,forms,quotes,number,source,published,resource,initial,row,stored,pagePath,api,correction};
 }
 it('prices the original IE row after a historical cosmetic correction without a phantom quotation version',async()=>{
  const x=await createBasisSample(),before=await x.stored(),corrected=await x.correction(),after=await x.stored();
  // Keep the genuine old, missed pointer as a fixture without changing any quotation input or version.
  await h.db.query("UPDATE digital_quotation_documents SET assembly=jsonb_set(assembly,'{sourceVersion}',to_jsonb($2::int)) WHERE quote_id=$1",
   [x.initial.quoteId,x.published.version]);
  const ie=await h.open(x.ie.actorId,1165,{},'/ui/ie-processing?search='+encodeURIComponent(x.number));
  try{
   expect(after).toMatchObject({...before,assembly:{...before.assembly,sourceVersion:corrected.version}});
   const queue=h.base+'/api/digital-production/quotations/ie-processing?'+new URLSearchParams({state:'awaiting_price',search:x.number});
   expect(await (await ie.page.request.get(queue)).json()).toMatchObject({total:1,items:[{quoteId:x.initial.quoteId,rowId:x.row.rowId}]});
   await ie.page.reload();
   const link=ie.page.getByRole('link',{name:x.number,exact:true});await link.waitFor();await link.click();
   await ie.page.getByRole('textbox',{name:'加工单价',exact:true}).fill('15.8');
   const [saved]=await Promise.all([ie.page.waitForResponse(r=>r.url().endsWith('/ie-price/'+x.row.rowId)&&r.request().method()==='POST'),
    ie.page.getByRole('button',{name:'保存加工单价',exact:true}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   const receipt=await saved.json();
   const replay=await ie.page.request.post(saved.url(),{data:saved.request().postDataJSON(),headers:{'idempotency-key':saved.request().headers()['idempotency-key']!}});
   expect(await replay.json()).toMatchObject({version:before.version+1,commandReceipt:receipt.commandReceipt});
   await ie.page.getByText(`本行报价已保存 · v${before.version+1}`,{exact:true}).waitFor();
   expect(await (await ie.page.request.get(queue)).json()).toMatchObject({total:0,items:[]});
   const priced=await x.stored();
   expect(priced).toMatchObject({quote_id:x.initial.quoteId,version:before.version+1,
    assembly:{sourceVersion:corrected.version},document:{rows:[expect.objectContaining({rowId:x.row.rowId,unitPrice:'15.8'})]}});
   const relabel=await x.forms.correctDesignerDocument(x.designer,x.source.sourceId,{roundNumber:1,expectedDocumentVersion:corrected.version,
    styleName:'TEST 核价后订正品名',reason:'TEST 保留 IE 已报的单价'},randomUUID());
   expect(await x.stored()).toEqual({...priced,assembly:{...priced.assembly,sourceVersion:relabel.version}});
  }finally{await ie.close();}
 });
 async function adoptSource(x:Awaited<ReturnType<typeof createBasisSample>>,document:ReturnType<typeof DevelopmentDocumentSchema.parse>,materialId:string,previousVersion:number){
  const fixture=await h.db.connect(),event=randomUUID(),version=previousVersion+1;
  const reason='TEST historical unsynchronized commercial basis',changes=[{field:'materials',materialId,before:'',after:'TEST 新报价依据'}];
  try{
   await fixture.query('BEGIN');
   await fixture.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
    VALUES($1,'TEST-quote-basis-fixture',$2,'development_designer_correction','digital_development',$3,$4,$5)`,
    [event,x.designer.actorId,x.source.sourceId,JSON.stringify({version:previousVersion}),JSON.stringify({version,round:1,reason,changes})]);
   await fixture.query(`INSERT INTO digital_development_amendments(amendment_id,source_id,round_number,document_version,base_document_version,
    amendment_kind,correction_event_id,document,reason,changes,published_by)
    VALUES($1,$2,1,$3,$4,'designer_correction',$5,$6,$7,$8,$9)`,
    [randomUUID(),x.source.sourceId,version,previousVersion,event,JSON.stringify(document),reason,JSON.stringify(changes),x.designer.actorId]);
   await fixture.query('COMMIT');
  }catch(error){await fixture.query('ROLLBACK');throw error;}finally{fixture.release();}
  return version;
 }
 it('S02 enumerates only adopted steps, and never lets a stale IE price replace the new version',async()=>{
  const x=await createBasisSample(),source=await x.forms.read(x.designer,x.source.sourceId);
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const special=await new SpecialCraftLibraryService(h.db).save(h.f.root,{id:null,expectedVersion:0,
   definition:{name:'TEST S02 烫钻',enabled:true,development:standard,bulk:standard}},randomUUID());
  expect(x.initial.rows.filter(row=>row.assignment.priceRole==='pattern_room_worker')).toHaveLength(0);
  const document=DevelopmentDocumentSchema.parse({...source.document,craft:'特殊工艺',craftSteps:[
   {craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2},{craftKind:'special',sequence:3,specialCraft:special}]});
  const adopted=await adoptSource(x,document,randomUUID(),x.published.version);
  const draft=await x.quotes.refreshBasis(x.designer,x.resource,x.initial.quoteId,randomUUID());
  const roles=draft.rows.filter(row=>row.assignment.priceRole==='pattern_room_worker');
  expect(roles.map(row=>row.name).sort()).toEqual(['印花','绣花',special.definition.name].sort());
  expect(roles.every(row=>row.unitPrice==='')).toBe(true);
  expect(draft.workbenchReadiness?.canConfirm).toBe(false);
  for(const row of roles)expect(draft.workbenchReadiness?.reasons).toContain(row.name+'待工艺师傅报价');
  expect((await x.quotes.read(x.ie,x.resource)).rows.map(row=>row.rowId)).toEqual([x.row.rowId]);
  const marked=await x.quotes.saveIePrice(x.ie,x.resource,x.row.rowId,{expectedVersion:draft.version,unitPrice:'10'},randomUUID());
  expect(marked.rows.find(row=>row.rowId===x.row.rowId)?.assignment.priceAssigneeId).toBeNull();
  await expect(x.quotes.saveIePrice(x.ie,x.resource,x.row.rowId,{expectedVersion:draft.version,unitPrice:'20'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await adoptSource(x,source.document!,randomUUID(),adopted);
  const stopped=await x.quotes.refreshBasis(x.designer,x.resource,x.initial.quoteId,randomUUID());
  expect(stopped.rows.some(row=>row.assignment.priceRole==='pattern_room_worker')).toBe(false);
  expect(stopped.rows.find(row=>row.rowId===x.row.rowId)?.unitPrice).toBe('10');
 });
 it('S02 retains an authorized old-basis price correction submitted with its unchanged unit',async()=>{
  const x=await createBasisSample(),source=await x.forms.read(x.designer,x.source.sourceId);
  const id=randomUUID(),material={materialId:id,category:'主布',fabricType:'梭织' as const,label:'主布',name:'TEST棉',supplier:'TEST原供应商',
   width:'150',weight:'200',composition:'棉',consumption:'',color:'黑',specification:'40支',quantity:'1',
   requiredThisRound:true,available:true,expectedDate:null,pricingUnit:'米',unitPrice:'20'};
  await adoptSource(x,DevelopmentDocumentSchema.parse({...source.document,materials:[material]}),id,x.published.version);
  await x.quotes.refreshBasis(x.designer,x.resource,x.initial.quoteId,randomUUID());
  // Simulate an original, pre-upgrade assembly with the v1 price identity.
  const legacy=createHash('sha256').update(JSON.stringify(['20','米',id,material.name,material.specification,material.supplier])).digest('hex');
  await h.db.query("UPDATE digital_quotation_documents SET assembly=jsonb_set(assembly,ARRAY['rows',$2,'priceBasis'],to_jsonb($3::text)) WHERE quote_id=$1",
   [x.initial.quoteId,id,legacy]);
  await x.quotes.refreshBasis(x.designer,x.resource,x.initial.quoteId,randomUUID());
  const before=await x.stored();
  expect(before.assembly.rows[id].priceBasis).toBe(legacy);
  const original=DevelopmentDocumentSchema.parse({...source.document,materials:[material]}).materials[0]!;
  const prior={material:original,unit:'米',priceBasis:before.assembly.rows[id].priceBasis};
  expect(effectiveMaterialPriceBasis(original,'米',prior)).toBe(legacy);
  expect(effectiveMaterialPriceBasis(original,'码',prior)).toBe(quotationMaterialPriceBasis(original,'码'));
  const tab=await h.open(h.f.root.actorId,1165,{},x.pagePath);
  try{
   const posted=await tab.page.request.post(x.api+'/rows/'+id,{headers:{'idempotency-key':randomUUID()},
    data:{expectedVersion:before.version,unitPrice:'22',pricingUnit:'米'}});
   expect(posted.status()).toBe(404);
   await quotationHistory(h.db).prior(h.f.root,x.resource,id,{expectedVersion:before.version,unitPrice:'22'});
   await x.quotes.correctPricingUnit(x.designer,x.resource,id,{expectedVersion:before.version+1,pricingUnit:'米'},randomUUID());
   const read=await x.quotes.read(x.designer,x.resource);
   expect(read.rows.find(row=>row.rowId===id)).toMatchObject({unit:'米',unitPrice:'22'});
   const saved=await x.stored();
   expect(saved.price_sources[id]).toMatchObject({actorId:h.f.root.actorId,role:'root_superuser',documentPriceHash:saved.assembly.rows[id].priceBasis});
  }finally{await tab.close();}
 });
 it('S02 never carries an old role price across supplier or catalog replacements with identical labels',async()=>{
  const x=await createBasisSample(),source=await x.forms.read(x.designer,x.source.sourceId);
  const materialId=randomUUID(),button=randomUUID(),catalog=randomUUID(),supplierId=randomUUID();
  const cotton={materialId,category:'主布',fabricType:'梭织' as const,label:'主布',name:'TEST棉',supplier:'TEST同名商',width:'150',weight:'200',composition:'棉',
   consumption:'',color:'黑',specification:'TEST40支',quantity:'1',requiredThisRound:true,available:true,expectedDate:null,pricingUnit:'米',unitPrice:'40'};
  const accessory={...cotton,materialId:button,category:'辅料',label:'辅料',name:'TEST扣',pricingUnit:'粒',unitPrice:'0.20',
   supplierReference:{supplierId,version:1},auxiliaryCatalog:{id:catalog,version:1}};
  const apply=async(materials:unknown[],version:number)=>{
   const selected=await adoptSource(x,DevelopmentDocumentSchema.parse({...source.document,materials}),materialId,version);
   await x.quotes.refreshBasis(x.designer,x.resource,x.initial.quoteId,randomUUID());
   return selected;
  };
  let version=await apply([cotton,accessory],x.published.version);
  for(const replacement of [{...accessory,supplierReference:{supplierId:randomUUID(),version:1}},
   {...accessory,auxiliaryCatalog:{id:catalog,version:2}}]){
   const current=await x.stored();
   const old=await quotationHistory(h.db).prior(h.f.root,x.resource,button,{expectedVersion:current.version,unitPrice:'0.35'});
   const nextFabric={...cotton,materialId:randomUUID(),name:'TEST配布',category:'配布',unitPrice:''};
   const tag={...accessory,materialId:randomUUID(),name:'TEST吊牌',auxiliaryCatalog:undefined,unitPrice:''};
   version=await apply([nextFabric,replacement,tag],version);
   const live=await x.quotes.read(x.designer,x.resource);
   expect(live.rows.find(row=>row.rowId===materialId)).toBeUndefined();
   expect(live.rows.find(row=>row.rowId===button)?.unitPrice).toBe('0.20');
   expect((await x.stored()).price_sources[button]).toMatchObject({role:'development_document',version});
   for(const row of [nextFabric,tag])expect(live.rows.find(item=>item.rowId===row.materialId)?.unitPrice).toBe('');
   expect(live.workbenchReadiness?.canConfirm).toBe(false);
   expect(old.rows.find(row=>row.rowId===button)?.unitPrice).toBe("0.35");
   expect(live.version).toBeGreaterThan(old.version);
   expect((await h.db.query("SELECT 1 FROM audit_events WHERE entity_type='customer_quotation' AND entity_id=$1 AND after_state->'commandReceipt'->>'appliedVersion'=$2",[x.source.sourceId,String(live.version)])).rowCount).toBeGreaterThan(0);
   version=await apply([cotton,accessory],version);
  }
 });
 it('recovers a genuinely unsynchronized commercial basis only through the authorized refresh and keeps the old submit uncommitted',async()=>{
  const x=await createBasisSample(),before=await x.stored(),corrected=await x.correction();
  // Legacy fixture: a valid newer effective document with a real pricing input, but still the old quote.
  const effective=await x.forms.read(x.designer,x.source.sourceId);
  const materialId=randomUUID(),document=DevelopmentDocumentSchema.parse({...effective.document,materials:[{materialId,category:'主布',
   fabricType:'梭织' as const,label:'主布',name:'TEST 新报价依据',supplier:'TEST',width:'150',weight:'200',composition:'棉',consumption:'',color:'黑',
   specification:'TEST40支',quantity:'1',requiredThisRound:true,available:true,expectedDate:null,pricingUnit:'米',unitPrice:'19'}]});
  await adoptSource(x,document,materialId,corrected.version);
  const designer=await h.open(x.designer.actorId,1165,{},'/'),second=await h.open(x.designer.actorId,1366,{},'/');
  const outsider=await h.open(x.ie.actorId,1165,{},'/');
  try{
   const original=await x.stored();
   expect(original.version).toBe(before.version);
   expect(await (await designer.page.request.get(x.api)).json()).toMatchObject({quoteId:x.initial.quoteId,version:before.version});
   const send=(version:number,key=randomUUID())=>outsider.page.request.post(x.api+'/ie-price/'+x.row.rowId,{data:{expectedVersion:version,unitPrice:'12'},headers:{'idempotency-key':key}});
   const staleKey=randomUUID(),stale=await send(before.version,staleKey);
   expect(stale.status()).toBe(409);
   expect(await stale.json()).toMatchObject({error:{code:'QUOTATION_BASIS_SYNC_REQUIRED'}});
   expect((await h.db.query('SELECT 1 FROM digital_production_commands WHERE actor_id=$1 AND key=$2',[x.ie.actorId,staleKey])).rowCount).toBe(0);
   expect(await x.stored()).toEqual(original);
   const refresh=x.api+'/refresh-basis',body={quoteId:x.initial.quoteId};
   expect([403,404]).toContain((await outsider.page.request.post(refresh,{data:body,headers:{'idempotency-key':randomUUID()}})).status());
   expect(await (await send(before.version+1)).json()).toMatchObject({error:{code:'QUOTATION_BASIS_SYNC_REQUIRED'}});
   const key=randomUUID(),sync=(page:Page,k:string)=>page.request.post(refresh,{data:body,headers:{'idempotency-key':k}});
   const [result,other]=await Promise.all([sync(designer.page,key),sync(second.page,randomUUID())]);
   const replay=await sync(designer.page,key);
   for(const response of [result,other,replay])expect(await response.json()).toMatchObject({quoteId:x.initial.quoteId,version:before.version+1});
   expect((await x.stored()).document.rows.some((r:{rowId:string})=>r.rowId===materialId)).toBe(true);
   expect(await (await send(before.version)).json()).toMatchObject({error:{code:'QUOTATION_CONFLICT'}});
   expect((await send(before.version+1)).status()).toBe(200);
   expect((await x.stored()).version).toBe(before.version+2);
  }finally{await Promise.all([designer.close(),second.close(),outsider.close()]);}
 });
 it.each(['none','direct','multiplier'])('S02 updates both estimates without changing the original customer confirmation (%s)',async mode=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true);
  const style='TEST-S02-'+randomUUID(),source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId};
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'40'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:mode==='multiplier'?'multiplier':'customerUnitPrice',value:mode==='multiplier'?'125':'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  if(mode!=='none')await quotes.saveWorkbenchPricingDraft(designer,resource,{expectedVersion:priced.version,
   input:sale.workbenchPricing},randomUUID());
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());

  const today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate(),alternate=style+'-ALT';
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:5}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:8}]}]}),randomUUID(),source.sourceId);
  expect(order.productionOrderId).toBeTruthy();
  const stale=mode==='none'?await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId):null;
  if(stale){
   await stale.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
   await stale.page.getByRole('button',{name:'修改报价',exact:true}).click({timeout:8000});
   await stale.page.getByLabel('不含税价（元/件）',{exact:true}).fill('51');
  }
  const updated=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:confirmed.version,unitPrice:'45'},randomUUID());
  if(stale)try{
   const reply=stale.page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/workbench-pricing'),{timeout:8000});
   await stale.page.locator('.qp-form').getByRole('button',{name:'保存草稿',exact:true}).click({timeout:6000});
   expect((await reply).status()).toBe(409);
   expect((await quotes.read(designer,resource)).version).toBe(updated.version);
  }finally{await stale.close();}
  const current=await quotes.workbenchPreview(designer,resource);
  const original=await quotes.read(designer,resource,db,confirmed.version);
  expect(Number(current.unitCost)).toBe(45);
  expect(original.confirmation).toMatchObject({customerConfirmedTotal:'56.50',netUnitPrice:'50'});
  const expected={field:mode==='multiplier'?'multiplier':'customerUnitPrice',value:mode==='multiplier'?'125':'56.25',
   tax:{rate:'13',basis:'includes_tax'}};
  expect(current.recalculation).toMatchObject({input:expected});
  await expect(quotes.confirm(merch,resource,{...sale,expectedVersion:updated.version},randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(quotes.saveWorkbenchPricingDraft(merch,resource,{expectedVersion:updated.version,input:sale.workbenchPricing},randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(quotes.saveWorkbenchPricingDraft(designer,resource,{expectedVersion:confirmed.version,input:sale.workbenchPricing},randomUUID())).rejects.toMatchObject({statusCode:409});
  if(mode==='none'){
   const tab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId);
   try{
    await tab.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
    const price=tab.page.getByLabel('不含税价（元/件）',{exact:true}),gross=tab.page.getByLabel('含税价（元/件）',{exact:true});
    await price.waitFor({timeout:12000});
    expect(await price.inputValue()).toBe('56.25');
    expect(await gross.inputValue()).toBe('63.56');
    expect(await tab.page.getByLabel('确认依据',{exact:true}).inputValue()).toBe('');
    await tab.page.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
    await tab.page.getByLabel('确认依据',{exact:true}).fill('TEST S02 客户确认新价');
    await tab.page.getByRole('button',{name:'客户确认报价',exact:true}).click();
    await expect.poll(async()=>(await quotes.read(designer,resource)).confirmation?.customerConfirmedTotal,{timeout:12000}).toBe('63.56');
    expect((await quotes.read(designer,resource,db,confirmed.version)).confirmation?.customerConfirmedTotal).toBe('56.50');
   }finally{await tab.close();}
  }
 });
 it('S09 M21 recalculates the two native prices and current budget only on adoption, preserving the original confirmed sale',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true);
  const style='TEST-S09-M21-'+randomUUID(),source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId};
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'40'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:'multiplier',value:'125',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await quotes.saveWorkbenchPricingDraft(designer,resource,{expectedVersion:priced.version,
   input:sale.workbenchPricing},randomUUID());
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());

  const today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate(),alternate=style+'-ALT';
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  expect(order.productionOrderId).toBeTruthy();
  const worker=f.people['pattern-room-worker']!,approver=await bindFixtureCraftApprover(f),execution=new DevelopmentExecutionService(db,true);
  const budgets=new DigitalBudgetService(db,true),id=order.productionOrderId;
  const originalBudget=await budgets.read(merch,id);
  const prior=await budgets.save(designer,id,{expectedVersion:originalBudget.version,document:{...originalBudget.document!,
    fabricType:'针织',productCategory:'上衣',date:today,freight:'0',cm:'0',outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]}},randomUUID());
  expect(prior.totals?.cost).toBe('40');
  const sheet=await forms.readDocument(designer,source.sourceId,undefined,true);
  const header={expectedDocumentVersion:sheet.version,roundNumber:1,lines:sheet.productionChange!.lines,preview:sheet.productionChange!.preview};
  const start=await forms.changeProductionCraft(designer,source.sourceId,{...header,action:'发起试做',
   workerId:worker.actorId,execution:'内部',step:{craftKind:'printing',sequence:1},instructions:'TEST M21 全单印花'},randomUUID());
  if(!('taskId' in start))throw Error('no trial');
  await approveFixtureCraftPrice(quotes,worker,approver,resource,start.taskId,'5');
  const picture=await taskResult(db,execution,worker,source.sourceId,start.taskId,'工艺回样照片');
  await execution.route(worker,source.sourceId,{taskId:start.taskId,attachmentIds:[picture],note:'TEST',result:'通过',craftExecution:null,
    nextAssigneeId:null,sentDate:null,trackingNo:null},randomUUID());
  const beforeAdoption=await quotes.read(designer,resource);
  expect(beforeAdoption.version).toBe(confirmed.version);
  expect(calculateBudget(beforeAdoption.document!).cost).toBe('40');
  await forms.changeProductionCraft(designer,source.sourceId,{...header,taskId:start.taskId,action:'采纳'},randomUUID());
  const current=await quotes.workbenchPreview(designer,resource);
  expect(Number(current.unitCost)).toBe(45);
  expect(current.recalculation?.input).toMatchObject({field:'multiplier',value:'125',tax:{rate:'13'}});
  const preview=await budgets.read(merch,id);
  expect(preview.pendingCost).toBe('45');
  expect(preview.totals?.cost).toBe('40');
  expect(preview.comparison.confirmation?.netUnitPrice).toBe('50');
  const page=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId);
  try{
   await page.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
   const net=page.page.getByLabel('不含税价（元/件）',{exact:true});
   await net.waitFor({timeout:10000});
   expect(await net.inputValue()).toBe('56.25');
   expect(await page.page.getByLabel('含税价（元/件）',{exact:true}).inputValue()).toBe('63.56');
   expect((await quotes.read(designer,resource,db,confirmed.version)).confirmation?.customerConfirmedTotal).toBe('56.50');
  }finally{await page.close();}
 },90000);
 it('S09 prices a real sample independently, preserves IE and the frozen sale, and replaces only after adoption',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-S09-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'10'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,prepared=await budgets.read(merch,id);
  expect(prepared.comparison).toMatchObject({confirmedQuoteTotal:'56.50',netUnitLimit:'50',confirmation:{customerConfirmedTotal:'56.50',netUnitPrice:'50'}});
  expect(prepared.document!.salePrice).toBe('50');
  await expect(budgets.save(merch,id,{expectedVersion:prepared.version,document:{...prepared.document!,salePrice:'56.50'}},randomUUID()))
   .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const filled={...prepared.document!,fabricType:'针织',productCategory:'上衣',date:today,freight:'37',cm:'0',
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};

  const original=filled.rows.find(r=>r.rowId===ieRow.rowId)!;
  for(const change of [{rows:[...filled.rows,{...original,rowId:randomUUID()}]},{cm:'10'}]){
   await expect(budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,...change}},randomUUID()))
    .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }
  const extra={...original,rowId:randomUUID(),category:'其他',name:'独立包装费'};
  const saved=await budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,freight:'27',rows:[...filled.rows,extra]}},randomUUID());
  expect(saved.totals?.cost).toBe('47');
  const version=await forms.read(designer,source.sourceId),sales=await quotes.read(designer,resource);
  const scope=await forms.readDocument(designer,source.sourceId,undefined,true);
  const lines=scope.productionChange!.lines;
  expect(lines.map(l=>l.quantity)).toEqual([40,60]);
  const worker=f.people['pattern-room-worker']!,approver=await bindFixtureCraftApprover(f),execution=new DevelopmentExecutionService(db,true);
  const start={expectedDocumentVersion:version.version,roundNumber:1,lines,preview:scope.productionChange!.preview,action:'发起试做' as const,
   workerId:worker.actorId,execution:'内部' as const,step:{craftKind:'printing' as const,sequence:1},instructions:'TEST 试印黑色袖口'};
  const fresh=async()=>{
   const s=await forms.readDocument(designer,source.sourceId,undefined,true);
   return {expectedDocumentVersion:s.version,roundNumber:1,lines,preview:s.productionChange!.preview};
  };
  const returned=async(taskId:string)=>{
   const picture=await taskResult(db,execution,worker,source.sourceId,taskId,'工艺回样照片');
   return execution.route(worker,source.sourceId,{taskId,attachmentIds:[picture],note:'TEST',result:'通过',craftExecution:null,
    nextAssigneeId:null,sentDate:null,trackingNo:null},randomUUID());
  };
  const getCost=async()=>calculateBudget((await quotes.read(designer,resource)).document!).cost;
  const first=await forms.changeProductionCraft(designer,source.sourceId,start,randomUUID());
  if(!('taskId' in first))throw Error('no trial');
  const timing=async(task:string)=>(await db.query(`SELECT t.entered_at AS ready,d.entered_at,d.due_at,d.warning_at FROM digital_production_tasks t
   JOIN digital_production_deadline_revisions d USING(task_id) WHERE t.task_id=$1 ORDER BY d.revision_id DESC LIMIT 1`,[task])).rows[0];
  const window=await timing(first.taskId);
  expect(window.entered_at).toEqual(window.ready);
  expect(+window.due_at).toBeGreaterThan(+window.ready);
  const adopt={...await fresh(),action:'采纳' as const,taskId:first.taskId};
  await expect(forms.changeProductionCraft(merch,source.sourceId,adopt,randomUUID())).rejects.toThrow();
  await expect(forms.changeProductionCraft(designer,source.sourceId,adopt,randomUUID())).rejects.toThrow('实际回样');
  expect((await quotes.read(designer,resource)).version).toBe(sales.version);
  await returned(first.taskId);
  const key=randomUUID();
  await forms.changeProductionCraft(designer,source.sourceId,adopt,key);
  await forms.changeProductionCraft(designer,source.sourceId,adopt,key);
  const pending=await quotes.read(designer,resource);
  expect(pending.document!.rows.find(r=>r.rowId===first.taskId)?.unitPrice).toBe('');
  expect((await budgets.read(merch,id)).canPublish).toBe(false);
  await approveFixtureCraftPrice(quotes,worker,approver,resource,first.taskId,'2');
  expect(await getCost()).toBe('12');
  const current=await budgets.read(merch,id);
  expect(current.pendingCost).toBe('49');
  expect(current.totals?.cost).toBe('47');
  expect(current.comparison.confirmation?.customerConfirmedTotal).toBe('56.50');
  const second=await forms.changeProductionCraft(designer,source.sourceId,{...start,...await fresh(),replace:'printing'},randomUUID());
  if(!('taskId' in second))throw Error('no replacement');
  await approveFixtureCraftPrice(quotes,worker,approver,resource,second.taskId,'3');
  expect(await getCost()).toBe('12');
  await returned(second.taskId);
  expect(await getCost()).toBe('12');
  await forms.changeProductionCraft(designer,source.sourceId,{...await fresh(),taskId:second.taskId,action:'采纳'},randomUUID());
  expect(await getCost()).toBe('13');
  const changed=await quotes.read(designer,resource);
  expect(changed.document!.rows.filter(r=>r.category==='工艺')).toHaveLength(1);
  const adopted=await quotes.confirm(designer,resource,{...sale,expectedVersion:changed.version},randomUUID());
  expect(adopted.version).toBeGreaterThan(confirmed.version);
  expect((await budgets.read(merch,id)).totals?.cost).toBe('50');
  await forms.changeProductionCraft(designer,source.sourceId,{...await fresh(),stepKey:'printing',action:'取消工艺'},randomUUID());
  expect(await getCost()).toBe('10');
  const third=await forms.changeProductionCraft(designer,source.sourceId,{...start,...await fresh()},randomUUID());
  if(!('taskId' in third))throw Error('no third trial');
  await forms.changeProductionCraft(designer,source.sourceId,{...await fresh(),taskId:third.taskId,action:'停止试做'},randomUUID());
  expect((await db.query('SELECT state FROM digital_production_tasks WHERE task_id=$1',[third.taskId])).rows[0].state).toBe('cancelled');
  expect(await getCost()).toBe('10');
  const fourth=await forms.changeProductionCraft(designer,source.sourceId,{...start,...await fresh()},randomUUID());
  if(!('taskId' in fourth))throw Error('no trial');
  await returned(fourth.taskId);
  await expect(quotes.read(worker,resource)).rejects.toMatchObject({statusCode:404});
  await expect(quotes.readSecondaryCraft(worker,resource,third.taskId)).rejects.toThrow();
  await approveFixtureCraftPrice(quotes,worker,approver,resource,fourth.taskId,'5');
  const actual=await forms.readDocument(designer,source.sourceId,undefined,true);
  expect(actual.productionChange?.trials?.find(t=>t.taskId===fourth.taskId)?.approvedPrice).toBe('5');
  const adoptPo={...await fresh(),action:'采纳' as const,taskId:fourth.taskId};
  await expect(forms.changeProductionCraft(designer,source.sourceId,{...adoptPo,lineIds:[randomUUID()]},randomUUID())).rejects.toThrow('适用');
  await forms.changeProductionCraft(designer,source.sourceId,{...adoptPo,lineIds:[lines[0]!.lineId]},randomUUID());
  expect(await getCost()).toBe('12');
  const applied=await budgets.read(merch,id);
  expect(applied.pendingCost).toBe('49');
  expect(applied.totals?.cost).toBe('50');
  const external=await forms.changeProductionCraft(designer,source.sourceId,{...start,...await fresh(),step:{craftKind:'embroidery',sequence:1},execution:'外发'},randomUUID());
  if(!('taskId' in external))throw Error('missing external sample');
  await forms.changeProductionCraft(designer,source.sourceId,{...await fresh(),taskId:external.taskId,action:'停止试做'},randomUUID());
  expect(await timing(external.taskId)).toMatchObject({due_at:null,warning_at:null});
  await returned(external.taskId);
  await expect(forms.changeProductionCraft(designer,source.sourceId,{...await fresh(),taskId:external.taskId,action:'采纳'},randomUUID())).rejects.toThrow();
  expect(await getCost()).toBe('12');
  expect(applied.comparison.confirmation?.customerConfirmedTotal).toBe('56.50');
 },120000);
 it('S08 only applies changed usage to the selected PO and protects frozen customer confirmation, IE, extras and old budget',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-S08-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'10'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,prepared=await budgets.read(merch,id);
  expect(prepared.comparison).toMatchObject({confirmedQuoteTotal:'56.50',netUnitLimit:'50',confirmation:{customerConfirmedTotal:'56.50',netUnitPrice:'50'}});
  expect(prepared.document!.salePrice).toBe('50');
  await expect(budgets.save(merch,id,{expectedVersion:prepared.version,document:{...prepared.document!,salePrice:'56.50'}},randomUUID()))
   .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const filled={...prepared.document!,fabricType:'针织',productCategory:'上衣',date:today,freight:'37',cm:'0',
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};

  const original=filled.rows.find(r=>r.rowId===ieRow.rowId)!;
  for(const change of [{rows:[...filled.rows,{...original,rowId:randomUUID()}]},{cm:'10'}]){
   await expect(budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,...change}},randomUUID()))
    .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }
  const extra={...original,rowId:randomUUID(),category:'其他',name:'独立包装费'};
  const saved=await budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,freight:'27',rows:[...filled.rows,extra]}},randomUUID());
  expect(saved.totals?.cost).toBe('47');
  const version=await forms.read(designer,source.sourceId),sales=await quotes.read(designer,resource);
  const scope=await forms.readDocument(designer,source.sourceId,undefined,true);
  const lines=scope.productionChange!.lines;
  expect(lines.map(l=>l.quantity)).toEqual([40,60]);
  const vendor=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-S8-M',supplierName:'TEST-S8-M',supplierType:'fabric',changeReason:'TEST 原选商'}));
  const item={materialId:randomUUID(),name:'TEST 黑纽扣',supplier:'TEST-S8-M',category:'辅料' as const,label:'纽扣',specification:'12 mm',
   color:'黑',consumption:'',quantity:'160',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerUsage:'4',supplierReference:vendor,
   width:'',weight:'',composition:'',expectedDate:null,available:false,designerHasMaterial:true,requiredThisRound:true,samplePurpose:'车缝' as const};
  const input={preview:scope.productionChange!.preview,expectedDocumentVersion:version.version,roundNumber:1,lines,lineIds:[lines[0]!.lineId],action:'增加' as const,material:item};
  expect(input.preview).toMatch(/^[0-9a-f]{64}$/);
  await expect(forms.changeProductionMaterial(designer,source.sourceId,{...input,preview:'0'.repeat(64)},randomUUID())).rejects.toThrow('收发');
  await expect(forms.changeProductionMaterial(merch,source.sourceId,input,randomUUID())).rejects.toThrow();
  await expect(forms.changeProductionMaterial(designer,source.sourceId,{...input,lineIds:[randomUUID()]},randomUUID())).rejects.toThrow('PO');
  const key=randomUUID(),result=await forms.changeProductionMaterial(designer,source.sourceId,input,key);
  expect(await forms.changeProductionMaterial(designer,source.sourceId,input,key)).toEqual(result);
  const adjusted=await quotes.read(designer,resource);
  expect(adjusted.version).toBeGreaterThan(sales.version);
  const charges=adjusted.document!.rows;
  expect(charges.find(r=>r.rowId===ieRow.rowId)).toEqual(sales.document!.rows.find(r=>r.rowId===ieRow.rowId));
  const buttons=charges.filter(r=>r.name===item.name);
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toMatchObject({unitPrice:'0.35',consumption:'4',productionScope:{total:100,lines:[lines[0]]}});
  expect(calculateBudget(adjusted.document!)).toMatchObject({cost:'10.56',orderCost:'1056',accessories:'0.56'});
  const now=await budgets.read(merch,id);
  expect(now.comparison.confirmation?.customerConfirmedTotal).toBe('56.50');
  expect(now.pendingCost).toBe('47.56');
  expect(now.totals?.cost).toBe('47');
  expect(now.comparison.pendingProductionChange).toBe(true);
  expect(now.canPublish).toBe(false);
  await expect(budgets.publish(merch,id,saved.version,randomUUID(),confirmed.version)).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const confirmedNew=await quotes.confirm(designer,resource,{...sale,expectedVersion:adjusted.version},randomUUID());
  const refreshed=await budgets.read(merch,id);
  expect(refreshed.comparison.currentConfirmedVersion).toBe(confirmedNew.version);
  expect(refreshed.totals).toMatchObject({cost:'47.56',orderCost:'4756'});
  expect(refreshed.document!.rows).toContainEqual(extra);
  expect(refreshed.document!.rows).toContainEqual(buttons[0]);
  expect(refreshed.document!.freight).toBe('27');
  const forged=refreshed.document!.rows.map(row=>row.productionScope?{...row,productionScope:{total:100,lines}}:row);
  await expect(budgets.save(merch,id,{expectedVersion:refreshed.version,document:{...refreshed.document!,rows:forged}},randomUUID())).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
 },60000);
 it('S04 protects the complete cost basis and refreshes changes without rewriting a published budget',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-09D-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'10'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:50}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:50}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,prepared=await budgets.read(merch,id);
  expect(prepared.comparison).toMatchObject({confirmedQuoteTotal:'56.50',netUnitLimit:'50',confirmation:{customerConfirmedTotal:'56.50',netUnitPrice:'50'}});
  expect(prepared.document!.salePrice).toBe('50');
  await expect(budgets.save(merch,id,{expectedVersion:prepared.version,document:{...prepared.document!,salePrice:'56.50'}},randomUUID()))
   .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const filled={...prepared.document!,fabricType:'针织',productCategory:'上衣',date:today,freight:'37',cm:'0',
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};

  const original=filled.rows.find(r=>r.rowId===ieRow.rowId)!;
  for(const change of [{rows:[...filled.rows,{...original,rowId:randomUUID()}]},{cm:'10'}]){
   await expect(budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,...change}},randomUUID()))
    .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }
  const extra={...original,rowId:randomUUID(),category:'其他',name:'独立包装费'};
  const saved=await budgets.save(designer,id,{expectedVersion:prepared.version,document:{...filled,freight:'27',rows:[...filled.rows,extra]}},randomUUID());
  expect(saved.totals?.cost).toBe('47');
  for(const change of [{supplier:'另填供应商'},{unit:'米'},{unitPrice:'9.90'},{consumption:'0'}]){
   await expect(budgets.save(merch,id,{expectedVersion:saved.version,document:{...saved.document!,rows:[{...original,...change},extra]}},randomUUID()))
    .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }
  const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   await tab.page.getByRole('navigation',{name:'单据章节'}).getByRole('button',{name:'外发工序',exact:true}).click();
   await tab.page.locator('[data-doc-row="'+original.rowId+'"]').waitFor();
   expect(await tab.page.locator('[data-doc-row="'+original.rowId+'"] input:enabled:not([readonly])').count()).toBe(0);
   expect(await tab.page.locator('input#budget-'+extra.rowId+'-unitPrice').isEditable()).toBe(true);
  }finally{await tab.close();}
  for(const rows of [[extra],[{...original,unit:''},extra],[{...original,consumption:'0'},extra]]){
   await db.query('UPDATE digital_budget_documents SET document=$2 WHERE production_order_id=$1',[id,{...saved.document!,rows}]);
   const corrupt=await budgets.read(merch,id);
   expect(corrupt.costSourceIssue).toContain(original.name);
   await expect(budgets.publish(merch,id,saved.version,randomUUID(),confirmed.version)).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }
  await db.query('UPDATE digital_budget_documents SET document=$2 WHERE production_order_id=$1',[id,saved.document]);
  const publishKey=randomUUID();
  await db.query(`CREATE FUNCTION s04_fail_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'S04 handoff interrupted'; END; $$;
    CREATE TRIGGER s04_interrupt BEFORE INSERT ON digital_budget_preparations FOR EACH ROW EXECUTE FUNCTION s04_fail_handoff()`);
  try{
   await expect(budgets.publish(merch,id,saved.version,publishKey,confirmed.version)).rejects.toThrow('S04 handoff interrupted');
   expect((await budgets.read(merch,id)).versions).toEqual([]);
  }finally{await db.query('DROP TRIGGER s04_interrupt ON digital_budget_preparations; DROP FUNCTION s04_fail_handoff()');}
  const oldEditor=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   await oldEditor.page.getByRole('navigation',{name:'单据章节'}).getByRole('button',{name:'外发工序',exact:true}).click();
   await oldEditor.page.locator('input#budget-'+extra.rowId+'-unitPrice').fill('11');
  const published=await budgets.publish(merch,id,saved.version,publishKey,confirmed.version);
  expect((await budgets.publish(merch,id,saved.version,publishKey,confirmed.version)).version).toBe(published.version);
  const latest=await quotes.read(designer,resource);
  const changed=await quotes.saveIePrice(ie,resource,original.rowId,{expectedVersion:latest.version,unitPrice:'21'},randomUUID());
  expect((await budgets.read(merch,id))).toMatchObject({pendingCost:'58',canSubmitSourcing:false});
  const updateKey=randomUUID(),payload={...sale,expectedVersion:changed.version};
  const revised=await quotes.confirm(designer,resource,payload,updateKey);
  await quotes.confirm(designer,resource,payload,updateKey);
  const live=await budgets.read(merch,id);
  expect(live).toMatchObject({status:'draft',version:published.version+1,totals:{cost:'58'},comparison:{netUnitLimit:'50',state:'exceeds'}});
  expect(live.document?.rows).toContainEqual(extra);
  expect((await budgets.originalVersion(merch,id,published.version)).sheet.totals?.cost).toBe('47');
  expect((await db.query('SELECT budget_version FROM digital_budget_preparations WHERE production_order_id=$1',[id])).rows).toEqual([{budget_version:published.version}]);
  await expect(budgets.save(merch,id,{expectedVersion:published.version,document:filled},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(budgets.publish(merch,id,live.version,randomUUID(),revised.version)).rejects.toMatchObject({code:'BUDGET_TOTAL_EXCEEDS_QUOTE'});
  const stale=oldEditor.page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/budget'),{timeout:8000});
  await oldEditor.page.getByRole('button',{name:'保存预算',exact:true}).click({timeout:6000});
  expect((await stale).status()).toBe(409);
  expect((await budgets.read(merch,id)).document).toEqual(live.document);
  expect(live.canSubmitSourcing).toBe(false);
  }finally{await oldEditor.close();}
 });
 it('09-D uses net cents for both POs and requires deliberate re-adoption after price correction',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-09D-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'15.80'},randomUUID());
  const sale={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-D',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()} as const;
  await expect(quotes.confirm(designer,resource,{...sale,customerConfirmedTotal:'56.51'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const confirmed=await quotes.confirm(designer,resource,sale,randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:5}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:8}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,prepared=await budgets.read(merch,id);
  expect(prepared.comparison).toMatchObject({confirmedQuoteTotal:'56.50',netUnitLimit:'50',confirmation:{customerConfirmedTotal:'56.50',netUnitPrice:'50'}});
  expect(prepared.document!.salePrice).toBe('50');
  await expect(budgets.save(merch,id,{expectedVersion:prepared.version,document:{...prepared.document!,salePrice:'56.50'}},randomUUID()))
   .rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const filled={...prepared.document!,fabricType:'针织',productCategory:'上衣',date:today,freight:'34.21',cm:'0',
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};
  const over=await budgets.save(designer,id,{expectedVersion:prepared.version,document:filled},randomUUID());
  expect(over.comparison).toMatchObject({state:'exceeds',budgetComparableTotal:'50.01'});
  await expect(budgets.publish(merch,id,over.version,randomUUID(),confirmed.version)).rejects.toMatchObject({code:'BUDGET_TOTAL_EXCEEDS_QUOTE'});
  const exact=await budgets.save(merch,id,{expectedVersion:over.version,document:{...filled,freight:'34.20'}},randomUUID());
  expect(exact.totals).toMatchObject({cost:'50',profit:'0'});
  const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   await tab.page.getByRole('region',{name:'客户报价对照'}).getByText(/客户含税确认 56.5 元.*不含税预算上限：50 元/).waitFor();
  }finally{await tab.close();}
  const published=await budgets.publish(merch,id,exact.version,randomUUID(),confirmed.version);
  expect(published.status).toBe('published');
  expect((await db.query('SELECT document,totals FROM digital_budget_versions WHERE production_order_id=$1 AND version=$2',
   [id,published.version])).rows[0]).toMatchObject({document:{salePrice:'50'},totals:{profit:'0'}});
  const revise={...sale,reviseConfirmed:true as const,customerConfirmedTotal:'58.76',workbenchPricing:{...sale.workbenchPricing,value:'52'}};
  await expect(quotes.confirm(merch,resource,revise,randomUUID())).rejects.toMatchObject({statusCode:403});
  const key=randomUUID(),corrected=await quotes.confirm(designer,resource,revise,key);
  expect((await quotes.confirm(designer,resource,revise,key)).versions).toEqual([confirmed.version+1,confirmed.version]);
  await expect(quotes.confirm(designer,resource,revise,randomUUID())).rejects.toMatchObject({statusCode:409});
  const original=await budgets.originalVersion(merch,id,published.version);
  expect(original.sheet.comparison).toMatchObject({quoteVersion:confirmed.version,confirmedQuoteTotal:'56.50',netUnitLimit:'50'});
  const pending=await budgets.read(merch,id);
  expect(pending.comparison?.state).toBe('review_required');
  const adopted=await budgets.adoptQuotation(merch,id,{expectedVersion:pending.version,sourceQuoteVersion:corrected.version},randomUUID());
  expect(adopted.comparison).toMatchObject({quoteVersion:corrected.version,confirmedQuoteTotal:'58.76',netUnitLimit:'52'});
  expect(adopted.document).toMatchObject({freight:'34.20',outsourcingUnitPrice:'15.8'});
  expect((await db.query('SELECT quote_version FROM digital_budget_quote_conversions WHERE production_order_id=$1 ORDER BY quote_version',[id])).rows).toEqual([{quote_version:confirmed.version},{quote_version:corrected.version}]);
 });
 it('R05C reads recorded and source prices in the original designer area, without a second editing route',async()=>{
  const {db,f}=h,designer=f.people['sample-designer']!,ie=f.people.ie!;
  const forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const {sourceId}=await new DigitalProductionIdentityService(db,true).createSource(designer,
   {developmentType:'头版',designStyleNo:'TEST-09E-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:sourceId},doc=initialDevelopmentDocument(),button=randomUUID();
  const main={...doc.materials[0]!,materialId:randomUUID(),category:'主布' as const,fabricType:'梭织' as const,label:'主布',name:'TEST主布',
   specification:'40支',supplier:'TEST',width:'150',weight:'200',composition:'棉',color:'黑',requiredThisRound:true,
   available:true,pricingUnit:'米',unitPrice:'20'};
  doc.quantity=1;
  doc.materials=[main,{...main,materialId:randomUUID(),category:'配布',fabricType:'梭织' as const,label:'配布',name:'TEST配布',unitPrice:'9.8'},
   {...main,materialId:button,category:'辅料',label:'辅料',name:'TEST纽扣',pricingUnit:'粒',unitPrice:'0.20'}];
  doc.files=[{attachmentId:await f.image(designer),kind:'款图'}];
  const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse(doc)},randomUUID());
  await forms.publish(designer,sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource);
  const assigned=initial;
  const path='/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+sourceId;
  const tab=await h.open(designer.actorId,1165,{},path);
  try{
   const {page}=tab;
   const panel=page.getByRole('region',{name:'对客户报价表',exact:true});
   await panel.locator(':scope > summary').click();
   for(const name of ['TEST主布','TEST配布','TEST纽扣']){
    const row=panel.locator('#quote-rows tbody tr').filter({hasText:name});
    await row.getByText('查看依据').click();
    expect(await row.innerText()).toContain('开发资料');
   }
   const recorded=await quotationHistory(h.db).prior(f.root,resource,button,{expectedVersion:assigned.version,unitPrice:'0.35'});
   const ieRow=assigned.assignments.find(a=>a.priceRole==='ie_reviewer')!;
   const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:recorded.version,unitPrice:'15.8'},randomUUID());
   const label='负责岗位记录 v'+recorded.version;
   await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+sourceId);
   const area=page.getByRole('region',{name:'对客户报价表',exact:true});
   await area.locator(':scope > summary').click();
   const archive=area.locator('#quote-rows tbody tr').filter({hasText:'TEST纽扣'});
   await archive.getByText('查看依据').click();
   expect(await archive.innerText()).toContain(label);
   expect(await archive.innerText()).toContain('0.35');
   for(const width of [1440,1024,390]){
    await page.setViewportSize({width,height:940});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),String(width)).toBe(true);
    await archive.scrollIntoViewIfNeeded();
    expect(await archive.innerText()).toContain('0.35');
    expect(await page.locator('a[href*="digital-quotation"],#quote-own-fields').count()).toBe(0);
   }
   expect(await page.locator('a[href*="digital-quotation"]').count()).toBe(0);
   expect(await page.getByLabel('IE加工单价价格负责人').count()).toBe(0);
   expect(await page.locator('#quote-rows').innerText()).not.toContain('物料价格由设计填写');
   expect((await forms.read(designer,sourceId)).document!.materials.find(m=>m.materialId===button)?.unitPrice).toBe('0.20');
   expect((await quotes.read(designer,resource)).version).toBe(priced.version);
  }finally{await tab.close();}
 });
 it('09-E retains a retired material return through budget publication and two-PO sourcing without another IE task',async()=>{
  const {db,f}=h,designer=f.people['sample-designer']!,merch=f.people.merchandiser!,ie=f.people.ie!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true);
  const quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-09E-'+randomUUID(),source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},materialId=randomUUID(),base=initialDevelopmentDocument();
  const document=DevelopmentDocumentSchema.parse({...base,quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 09E',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[{...base.materials[0],materialId,category:'主布',fabricType:'梭织' as const,label:'主布',name:'TEST 主布',supplier:'TEST',specification:'40支',
    width:'150',weight:'200',composition:'棉',color:'黑',requiredThisRound:true,available:true,pricingUnit:'米',unitPrice:'20'}],
   files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const form=await forms.read(designer,source.sourceId);
  await publishedTechnicalFixture(db,f.root,source.sourceId,form.document!,form.version,f.people['pattern-room-worker']!.actorId);
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'15.80'},randomUUID());
  // Only the legacy return is synthesized. Current workbench no longer accepts this command.
  const review=randomUUID();
  await db.query(`INSERT INTO digital_quotation_line_reviews
    (review_id,quote_id,round_number,row_id,field,return_quote_version,reason,return_actor,return_at,recipient_id)
    VALUES ($1,$2,1,$3,'unitPrice',$4,'TEST historical material price',$5,CURRENT_TIMESTAMP,$5)`,
   [review,initial.quoteId,materialId,priced.version,designer.actorId]);
  const audit=async()=>(await db.query('SELECT * FROM digital_quotation_line_reviews WHERE review_id=$1',[review])).rows;
  const before=await audit();
  expect(before).toMatchObject([{row_id:materialId,resolve_at:null,resubmit_at:null}]);
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 09-E',workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const {productionOrderId:id}=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:5}]},
    {formalPoNo:style+'-2',color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:8}]}]}),randomUUID(),source.sourceId);
  const draftBudget=await budgets.read(merch,id);
  expect(draftBudget.outsourcingIeBasis).toMatchObject({unitPrice:'15.8',reason:null});
  // A retired price review must never mask a separate blocker. Probe legacy states in
  // rolled-back transactions, without changing the confirmed order used by the browser.
  const check=await db.connect();
  try{
   for(const [rowId,field,recipient] of [[materialId,'consumption',f.people['pattern-room-worker']!.actorId],[ieRow.rowId,'unitPrice',ie.actorId]] as const){
    await check.query('BEGIN');
    try{
     await check.query(`INSERT INTO digital_quotation_line_reviews
      (review_id,quote_id,round_number,row_id,field,return_quote_version,reason,return_actor,return_at,recipient_id)
      VALUES ($1,$2,1,$3,$4,$5,'TEST active review',$6,CURRENT_TIMESTAMP,$7)`,
      [randomUUID(),initial.quoteId,rowId,field,priced.version,designer.actorId,recipient]);
     const adoption=await readBudgetIeAdoption(check,id,{quote_id:initial.quoteId,quote_version:confirmed.version});
     expect(adoption.basis).toBeNull();
     expect(adoption.reason).toContain('待处理的退回');
    }finally{await check.query('ROLLBACK');}
   }
  }finally{check.release();}
  expect(draftBudget.document!.rows.find(r=>r.rowId===materialId)).toMatchObject({unitPrice:'20',consumption:'1'});
  const saved=await budgets.save(merch,id,{expectedVersion:draftBudget.version,document:{...draftBudget.document!,
   fabricType:'针织',productCategory:'上衣',date:today,outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(merch)]}},randomUUID());
  const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  let caseId:string;
  try{
   const {page}=tab;
   const [published]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/orders/'+id+'/budget/publish')),
    page.getByRole('button',{name:'最终发布',exact:true}).click()]);
   expect(published.status(),await published.text()).toBe(200);
   expect(await published.json()).toMatchObject({status:'published',version:saved.version,comparison:{quoteVersion:confirmed.version}});
   const [prepared]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/budget/prepare-sourcing')),
    page.getByRole('link',{name:'核实预算并进入外发申请'}).click()]);
   expect(prepared.status(),await prepared.text()).toBe(200);
   const data=await prepared.json() as BudgetSourcingPreparation;
   expect(data.lineItems.map(line=>line.quantity)).toEqual([5,8]);
   await page.getByLabel(/预计裁片发出日期/).fill(today);
   await page.getByLabel(/默认加工厂交货日/).fill(delivery);
   await page.getByRole('button',{name:'应用到全部 PO'}).click();
   const [created]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/sourcing/cases')&&r.request().method()==='POST'),
    page.getByRole('button',{name:'提交并进入审批'}).click()]);
   expect(created.ok(),await created.text()).toBe(true);
   const item=await created.json();
   expect(item).toMatchObject({status:'pending_management_decision',ieQuote:{adoptedFromBudget:{
    orderId:id,budgetVersion:saved.version,quotationRowId:ieRow.rowId}}});
   caseId=item.sourcingCaseId;
  }finally{await tab.close();}
  expect((await db.query('SELECT category FROM rework_todos WHERE entity_id=$1',[caseId])).rows)
   .toEqual([{category:'sourcing_management_decision'}]);
  expect((await db.query('SELECT quoted_by,total_amount::text FROM sourcing_ie_quotes WHERE sourcing_case_id=$1',[caseId])).rows)
   .toEqual([{quoted_by:ie.actorId,total_amount:'205.40'}]);
  const manager=await h.open(f.people['production-management']!.actorId,1165,{},'/ui/sourcing/orders/'+caseId+'?node=management');
  try{
   const prices=manager.page.getByRole('table',{name:'供应链总监逐款价格'}).locator('input');
   await prices.first().waitFor();
   expect(await prices.evaluateAll(nodes=>nodes.map(node=>Number((node as HTMLInputElement).value)))).toEqual([15.8,15.8]);
  }finally{await manager.close();}
  expect(await audit()).toEqual(before);
 });
 it('R05B returns IE to the role, accepts a different signed reviewer and sources one contract with the actual price',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const sourcing=new SourcingService(db,undefined,undefined,new TodoProjectionService(new TodoService(db)),f.contracts);
  const style='TEST-025-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  expect(ieRow.assignment.priceAssigneeId).toBeNull();
  const first=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:initial.version,unitPrice:'15'},randomUUID());
  // Reconstruct the pre-role-only commercial stamp, including its original
  // IE id. Reassembly must not clear the price or require a different quote.
  const {technicalDocumentFingerprint}=await import('../../apps/api/src/production-platform/development-technical-repository.js');
  const {planQuotationBasis}=await import('../../apps/api/src/production-platform/quotation-assembly.js');
  const stamp=createHash('sha256').update(JSON.stringify(['ie:processing',
    technicalDocumentFingerprint({...document,craft:'无',washing:'免洗'}),ie.actorId])).digest('hex');
  const client=await db.connect();
  try{
   const before=(await client.query('SELECT assignments,price_sources FROM digital_quotation_documents WHERE source_id=$1',[source.sourceId])).rows[0];
   const assignments=before.assignments.map((a:{rowId:string})=>a.rowId===ieRow.rowId?{...a,priceAssigneeId:ie.actorId}:a);
   await client.query(`UPDATE digital_quotation_documents SET assignments=$2,
     assembly=jsonb_set(assembly,ARRAY['rows',$3,'basis'],to_jsonb($4::text)) WHERE source_id=$1`,
    [source.sourceId,JSON.stringify(assignments),ieRow.rowId,stamp]);
   const projected=await planQuotationBasis(client,source.sourceId);
   expect(projected?.quote.document.rows.find(row=>row.rowId===ieRow.rowId)?.unitPrice).toBe('15');
   expect(projected?.quote.price_sources).toEqual(before.price_sources);
   expect(projected?.quote.assembly?.rows[ieRow.rowId]?.basis).toBe(stamp);
   await client.query("UPDATE digital_quotation_documents SET assembly=jsonb_set(assembly,'{fingerprint}',to_jsonb($2::text)) WHERE source_id=$1",
    [source.sourceId,projected!.quote.assembly!.fingerprint]);
   expect(await planQuotationBasis(client,source.sourceId)).toMatchObject({kind:'unchanged',quote:{version:first.version}});
  }finally{client.release();}
  await quotes.reviewWorkbenchLine(designer,resource,{action:'return',rowId:ieRow.rowId,field:'unitPrice',expectedRound:1,
   expectedFieldVersion:first.version,reason:'TEST 复核 IE 加工价'},randomUUID());
  // Migration 0036 permits one active IE. Exercise a genuine handover without
  // weakening that constraint or using the first actor's credentials.
  const original=(await db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='ie_reviewer' AND revoked_at IS NULL",[ie.actorId])).rows[0];
  await f.access.revokeRole(h.admin,original.assignment_id,'TEST IE 甲离岗');
  const alternateIe=await h.dedicated('ie_reviewer','TEST R05B IE 乙');
  try{
  await expect(quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:first.version,unitPrice:'25'},randomUUID())).rejects.toMatchObject({statusCode:404});
  const tabIe=await h.open(alternateIe.id,1165,{},'/ui/ie-processing?page=1&state=all&kind=source&id='+source.sourceId+'&quoteId='+initial.quoteId+'&rowId='+ieRow.rowId);
  try{
   const page=tabIe.page;page.setDefaultTimeout(12000);
   const pricing=page.getByRole('region',{name:'外发加工报价'});
   await pricing.getByText('请先保存本行的新单价，再重报。',{exact:true}).waitFor();
   await pricing.getByRole('textbox',{name:'加工单价',exact:true}).fill('15.10');
   const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/ie-price/'+ieRow.rowId)),
    pricing.getByRole('button',{name:'保存加工单价',exact:true}).click()]);
   expect(response.status(),await response.text()).toBe(200);
   await pricing.getByRole('button',{name:'重报本行核价',exact:true}).click();
   await pricing.getByText('本行核价已重报，等待复核。',{exact:true}).waitFor();
  }finally{await tabIe.close();}
  const priced=await quotes.read(designer,resource);
  const review=(await db.query('SELECT * FROM digital_quotation_line_reviews WHERE quote_id=$1',[initial.quoteId])).rows[0];
  expect(review).toMatchObject({recipient_id:ie.actorId,resubmit_actor:alternateIe.id,resubmit_field_version:priced.version});
  await expect(quotes.saveIePrice({...ie,actorId:alternateIe.id},resource,ieRow.rowId,{expectedVersion:first.version,unitPrice:'25'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await quotes.reviewWorkbenchLine(designer,resource,{action:'resolve',reviewId:review.review_id,expectedFieldVersion:priced.version},randomUUID());
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'40',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 原客户确认与IE价格独立',workbenchPricing:{field:'customerUnitPrice',value:'40'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,preparedBudget=await budgets.read(merch,id);
  expect(preparedBudget).toMatchObject({status:'draft',document:{outsourcingUnitPrice:'15.1'},outsourcingIeBasis:{unitPrice:'15.1'}});
  const filled={...preparedBudget.document!,fabricType:'针织',productCategory:'上衣',date:today,
   freight:'2',outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};
  const saved=await budgets.save(designer,id,{expectedVersion:preparedBudget.version,document:filled},randomUUID());
  const budget=await budgets.publish(merch,id,saved.version,randomUUID(),confirmed.version);
  const prepared=await budgets.prepareSourcing(merch,id,budget.version,f.attachments);
  const payload=CreateSourcingCaseSchema.parse({gender:prepared.gender,styleName:prepared.styleName,deliveryDate:delivery,
   estimatedCutPieceSendDate:today,daxingUnitPrice:prepared.daxingUnitPrice,attachmentIds:prepared.images.map(image=>image.attachmentId),
   lineItems:prepared.lineItems.map(({lineId,styleNo,alternateStyleNo,color,quantity})=>({lineId,...(styleNo?{styleNo}:{}),alternateStyleNo,color,quantity,factoryDeliveryDate:delivery})),
   digitalBudget:{productionOrderId:id,budgetVersion:prepared.budgetVersion,orderVersion:prepared.orderVersion}});
  const key=randomUUID(),created=(await sourcing.createCase(merch,payload,key)).value;
  const owner=f.people.owner??f.root;
  const craft=(await db.query("SELECT craft_id FROM current_craft_catalog WHERE craft_name='TEST车缝'")).rows[0]!;
  const manager=f.people['production-management']!;
  const select=async()=>sourcing.recordManagementDecision(manager,created.sourcingCaseId,{supplierId:f.supplierId,craftIds:[craft.craft_id],
   linePrices:prepared.lineItems.map((_,index)=>({position:index+1,unitPrice:'15.1'})),cuttingProcess:'in_house'},randomUUID());
  await select();const seen=await readSeenSourcingOwnerReview(sourcing,owner,created.sourcingCaseId);
  const ieSource=async()=>(await db.query('SELECT price_sources -> ($2::text) AS source FROM digital_quotation_documents WHERE production_order_id=$1',[id,ieRow.rowId])).rows[0].source;
  const ieBefore=await ieSource();expect(ieBefore).toMatchObject({version:priced.version,actorId:alternateIe.id});
  const newQuote=await quotes.confirm(designer,resource,{...confirmed.confirmation!,expectedVersion:confirmed.version,
   reviseConfirmed:true,customerConfirmedTotal:'41',workbenchPricing:{field:'customerUnitPrice',value:'41',tax:{basis:'excludes_tax',rate:'13'}}},randomUUID());
  expect(await ieSource()).toEqual(ieBefore);
  await expect(sourcing.decideOwner(owner,created.sourcingCaseId,{...seen.basis,decision:'approved'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const secondReturn=(await sourcing.returnToMerchandiser(owner,created.sourcingCaseId,{
   ...(await readSeenSourcingOwnerReview(sourcing,owner,created.sourcingCaseId)).basis,reason:'TEST 客户确认变化，原IE价格有效'},randomUUID())).value;
  const correctedBudgetUi=await h.open(merch.actorId,1165,{},'/ui/sourcing/orders/'+created.sourcingCaseId);
  try{
   const {page}=correctedBudgetUi;
   await page.getByRole('link',{name:'修改订单资料',exact:true}).click({timeout:8000});
   await page.getByRole('link',{name:'打开本单预算核对前置 IE 报价'}).click({timeout:8000});
   await page.getByRole('button',{name:'明确采用最新报价并复核预算'}).click({timeout:8000});
   await page.getByRole('dialog').getByRole('button',{name:/确定|确认/}).click({timeout:5000});
   const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/budget/publish'));
   await page.getByRole('button',{name:'最终发布',exact:true}).click({timeout:8000});
   const published=await result;expect(published.status(),await published.text()).toBe(200);
   const publishedNew=await budgets.read(merch,id);
   expect(publishedNew.document).toMatchObject({salePrice:'41',freight:'2',outsourcingUnitPrice:'15.1'});
   expect(publishedNew.comparison).toMatchObject({quoteVersion:newQuote.version,currentConfirmedVersion:newQuote.version,state:'within_limit'});
   expect(publishedNew.linkedIeCorrection).toMatchObject({sourcingCaseId:created.sourcingCaseId,budgetVersion:publishedNew.version});
   await correctedBudgetUi.page.getByRole('link',{name:'回原外发单明确采用本次新预算',exact:true}).click({timeout:8000});
   await correctedBudgetUi.page.getByRole('checkbox',{name:`明确采用本单新确认报价与已发布预算 v${publishedNew.version}`,exact:true}).check({timeout:8000});
   expect(new URL(correctedBudgetUi.page.url()).pathname).toContain(created.sourcingCaseId);
   await correctedBudgetUi.page.getByLabel('修改说明（必填）',{exact:true}).fill('TEST 在原外发单明确采用新发布预算');
   const actual=correctedBudgetUi.page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith(`/sourcing/cases/${created.sourcingCaseId}/corrections`),{timeout:8000});
   await correctedBudgetUi.page.getByRole('button',{name:'提交并进入审批',exact:true}).click({timeout:8000});
   const response=await actual;
   expect(response.status(),response.ok()?undefined:await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({expectedVersion:secondReturn.version,
    adoptedBudget:{budgetVersion:publishedNew.version,orderVersion:publishedNew.linkedIeCorrection!.orderVersion}});
   const readopt=await sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},created.sourcingCaseId);
   expect(readopt.ieQuote?.adoptedFromBudget?.budgetVersion).toBe(publishedNew.version);
   expect(Number(readopt.daxingUnitPrice)).toBe(15.1);
  }finally{await correctedBudgetUi.close();}
  await select();
  const approval=await decideSeenSourcingOwner(sourcing,owner,created.sourcingCaseId,{decision:'approved'},randomUUID());
  expect(approval.value.status).toBe('pending_finance_reconciliation');
  const contract=async()=>(await db.query('SELECT sourcing_contract_document_id,sourcing_approval_snapshot_id FROM sourcing_contract_documents WHERE sourcing_case_id=$1',[created.sourcingCaseId])).rows;
  const original=await contract();expect(original).toHaveLength(1);
  expect(await ieSource()).toEqual(ieBefore);
  expect((await db.query('SELECT total_amount::text,adopted_quotation_row_id FROM sourcing_ie_quotes WHERE sourcing_case_id=$1 ORDER BY quote_version',
   [created.sourcingCaseId])).rows).toEqual([1,2].map(()=>({total_amount:'1510.00',adopted_quotation_row_id:ieRow.rowId})));
  }finally{
   await f.access.revokeRole(h.admin,alternateIe.assignmentId,'TEST 结束本轮代班');
   await f.access.assignRole(h.admin,{userId:ie.actorId,roleCode:'ie_reviewer',reason:'TEST 继续原隔离测试岗位'});
  }
 },60000);
 it.each(['excludes_tax','includes_tax'] as const)('R05B rejects a one-cent overrun for 100 pieces with %s and independent costs',async taxBasis=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const style='TEST-025-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:initial.version,unitPrice:'15'},randomUUID());
  const gross=taxBasis==='includes_tax';
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:gross?'56.50':'50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis,
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 单独运费及未税限额',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:taxBasis,rate:'13'}},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,preparedBudget=await budgets.read(merch,id);
  const filled={...preparedBudget.document!,fabricType:'针织',productCategory:'上衣',date:today,cm:'0',
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(merch)]};
  let version=preparedBudget.version;
  for(const [freight,cost,expected] of [['34.9999','49.9999','within_limit'],['35.0001','50.0001','exceeds'],['35','50','within_limit']] as const){
   const seen=await budgets.save(merch,id,{expectedVersion:version,document:{...filled,freight}},randomUUID());
   expect(seen.comparison).toMatchObject({state:expected,budgetComparableTotal:cost});
   version=seen.version;
   if(expected==='exceeds'){
    await expect(budgets.publish(merch,id,version,randomUUID(),confirmed.version)).rejects.toMatchObject({code:'BUDGET_TOTAL_EXCEEDS_QUOTE'});
    expect((await budgets.read(merch,id)).status).toBe('draft');
   }
  }
  expect((await budgets.publish(merch,id,version,randomUUID(),confirmed.version)).status).toBe('published');
 });
 it('025 re-adopts a revised customer confirmation after return without repricing IE',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const sourcing=new SourcingService(db,undefined,undefined,new TodoProjectionService(new TodoService(db)),f.contracts);
  const style='TEST-025-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'15'},randomUUID());
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'40',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 原客户确认与IE价格独立',workbenchPricing:{field:'customerUnitPrice',value:'40'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,preparedBudget=await budgets.read(merch,id);
  expect(preparedBudget).toMatchObject({status:'draft',document:{outsourcingUnitPrice:'15'},outsourcingIeBasis:{unitPrice:'15'}});
  const filled={...preparedBudget.document!,fabricType:'针织',productCategory:'上衣',date:today,
   freight:'2',outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)]};
  const saved=await budgets.save(designer,id,{expectedVersion:preparedBudget.version,document:filled},randomUUID());
  const budget=await budgets.publish(merch,id,saved.version,randomUUID(),confirmed.version);
  const prepared=await budgets.prepareSourcing(merch,id,budget.version,f.attachments);
  const payload=CreateSourcingCaseSchema.parse({gender:prepared.gender,styleName:prepared.styleName,deliveryDate:delivery,
   estimatedCutPieceSendDate:today,daxingUnitPrice:prepared.daxingUnitPrice,attachmentIds:prepared.images.map(image=>image.attachmentId),
   lineItems:prepared.lineItems.map(({lineId,styleNo,alternateStyleNo,color,quantity})=>({lineId,...(styleNo?{styleNo}:{}),alternateStyleNo,color,quantity,factoryDeliveryDate:delivery})),
   digitalBudget:{productionOrderId:id,budgetVersion:prepared.budgetVersion,orderVersion:prepared.orderVersion}});
  const key=randomUUID(),created=(await sourcing.createCase(merch,payload,key)).value;
  const owner=f.people.owner??f.root;
  const craft=(await db.query("SELECT craft_id FROM current_craft_catalog WHERE craft_name='TEST车缝'")).rows[0]!;
  const manager=f.people['production-management']!;
  const select=async()=>sourcing.recordManagementDecision(manager,created.sourcingCaseId,{supplierId:f.supplierId,craftIds:[craft.craft_id],
   linePrices:prepared.lineItems.map((_,index)=>({position:index+1,unitPrice:'15'})),cuttingProcess:'in_house'},randomUUID());
  await select();const seen=await readSeenSourcingOwnerReview(sourcing,owner,created.sourcingCaseId);
  const ieSource=async()=>(await db.query('SELECT price_sources -> ($2::text) AS source FROM digital_quotation_documents WHERE production_order_id=$1',[id,ieRow.rowId])).rows[0].source;
  const ieBefore=await ieSource();expect(ieBefore.version).toBe(priced.version);
  const newQuote=await quotes.confirm(designer,resource,{...confirmed.confirmation!,expectedVersion:confirmed.version,
   reviseConfirmed:true,customerConfirmedTotal:'41',workbenchPricing:{field:'customerUnitPrice',value:'41',tax:{basis:'excludes_tax',rate:'13'}}},randomUUID());
  expect(await ieSource()).toEqual(ieBefore);
  await expect(sourcing.decideOwner(owner,created.sourcingCaseId,{...seen.basis,decision:'approved'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const secondReturn=(await sourcing.returnToMerchandiser(owner,created.sourcingCaseId,{
   ...(await readSeenSourcingOwnerReview(sourcing,owner,created.sourcingCaseId)).basis,reason:'TEST 客户确认变化，原IE价格有效'},randomUUID())).value;
  const correctedBudgetUi=await h.open(merch.actorId,1165,{},'/ui/sourcing/orders/'+created.sourcingCaseId);
  try{
   const {page}=correctedBudgetUi;
   await page.getByRole('link',{name:'修改订单资料',exact:true}).click({timeout:8000});
   await page.getByRole('link',{name:'打开本单预算核对前置 IE 报价'}).click({timeout:8000});
   await page.getByRole('button',{name:'明确采用最新报价并复核预算'}).click({timeout:8000});
   await page.getByRole('dialog').getByRole('button',{name:/确定|确认/}).click({timeout:5000});
   const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/budget/publish'));
   await page.getByRole('button',{name:'最终发布',exact:true}).click({timeout:8000});
   const published=await result;expect(published.status(),await published.text()).toBe(200);
   const publishedNew=await budgets.read(merch,id);
   expect(publishedNew.document).toMatchObject({salePrice:'41',freight:'2',outsourcingUnitPrice:'15'});
   expect(publishedNew.comparison).toMatchObject({quoteVersion:newQuote.version,currentConfirmedVersion:newQuote.version,state:'within_limit'});
   expect(publishedNew.linkedIeCorrection).toMatchObject({sourcingCaseId:created.sourcingCaseId,budgetVersion:publishedNew.version});
   await correctedBudgetUi.page.getByRole('link',{name:'回原外发单明确采用本次新预算',exact:true}).click({timeout:8000});
   await correctedBudgetUi.page.getByRole('checkbox',{name:`明确采用本单新确认报价与已发布预算 v${publishedNew.version}`,exact:true}).check({timeout:8000});
   expect(new URL(correctedBudgetUi.page.url()).pathname).toContain(created.sourcingCaseId);
   await correctedBudgetUi.page.getByLabel('修改说明（必填）',{exact:true}).fill('TEST 在原外发单明确采用新发布预算');
   const actual=correctedBudgetUi.page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith(`/sourcing/cases/${created.sourcingCaseId}/corrections`),{timeout:8000});
   await correctedBudgetUi.page.getByRole('button',{name:'提交并进入审批',exact:true}).click({timeout:8000});
   const response=await actual;
   expect(response.status(),response.ok()?undefined:await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({expectedVersion:secondReturn.version,
    adoptedBudget:{budgetVersion:publishedNew.version,orderVersion:publishedNew.linkedIeCorrection!.orderVersion}});
   const readopt=await sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},created.sourcingCaseId);
   expect(readopt.ieQuote?.adoptedFromBudget?.budgetVersion).toBe(publishedNew.version);
   expect(Number(readopt.daxingUnitPrice)).toBe(15);
  }finally{await correctedBudgetUi.close();}
  await select();
  const approval=await decideSeenSourcingOwner(sourcing,owner,created.sourcingCaseId,{decision:'approved'},randomUUID());
  expect(approval.value.status).toBe('pending_finance_reconciliation');
  const contract=async()=>(await db.query('SELECT sourcing_contract_document_id,sourcing_approval_snapshot_id FROM sourcing_contract_documents WHERE sourcing_case_id=$1',[created.sourcingCaseId])).rows;
  const original=await contract();expect(original).toHaveLength(1);
  expect(await ieSource()).toEqual(ieBefore);
  expect((await db.query('SELECT total_amount::text,adopted_quotation_row_id FROM sourcing_ie_quotes WHERE sourcing_case_id=$1 ORDER BY quote_version',
   [created.sourcingCaseId])).rows).toEqual([1,2].map(()=>({total_amount:'1500.00',adopted_quotation_row_id:ieRow.rowId})));
 },60000);
 it('025 rejects stale washing linkage then binds the existing charge once without changing the contract',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,merch=f.people.merchandiser!;
  const quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const wash={rowId:randomUUID(),section:'外发工序' as const,category:'洗水',name:'TEST 已核洗水费',
   specification:'',unit:'件',supplier:'TEST',consumption:'1',unitPrice:'2'};
  const ready=await f.bulkReady('印花',undefined,1,f.sourcing,{budgetRows:[wash]});
  const {id}=ready,resource={kind:'order' as const,id};
  const contract=async()=>(await db.query('SELECT sourcing_contract_document_id,sourcing_approval_snapshot_id FROM sourcing_contract_documents WHERE sourcing_case_id=$1',[ready.caseId])).rows;
  const original=await contract();expect(original).toHaveLength(1);
  const newQuote=await quotes.read(designer,resource);
  const linked=await budgets.read(merch,id);
  expect(linked.document!.rows).toContainEqual(wash);
  const duration={minutes:60,calendar:'continuous' as const,reminder:{enabled:true,percent:70}},client=await db.connect();
  try{
   await client.query('BEGIN');
   await adoptBulkWashingWithClient(client,f.root,id,ready.input.lineItems[0]!.lineId!,0,{
    arrangement:{mode:'after_receipt',accounting:'additional',reference:'TEST 025',revision:1,washing:duration,inspection:duration},
    staff:{logisticsId:f.people['embroidery-washing-merchandiser']!.actorId,inspectorId:f.people.qc!.actorId},
    fee:{kind:'pending'},sourceRef:'TEST 025'},randomUUID());
   await client.query('COMMIT');
  }finally{client.release();}
  const fees=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id+'&documentChapter=budget-washing-fees');
  try{
   const {page}=fees,form=page.locator('#budget-washing-fees');
   const choose=async()=>{
    await form.getByLabel('已发布费用行',{exact:true}).selectOption(wash.rowId,{timeout:7000});
    await form.getByLabel('费用依据与原因',{exact:true}).fill('TEST 原洗水费用');
   };
   const submit=async()=>{
    const reply=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/budget/washing-fees'),{timeout:8000});
    await form.getByRole('button',{name:'关联已发布费用行'}).click({timeout:6000});
    return reply;
   };
   await choose();
   await quotes.saveWorkbenchPricingDraft(designer,resource,{expectedVersion:newQuote.version,reviseConfirmed:true,
    input:{field:'customerUnitPrice',value:'43',tax:{basis:'excludes_tax',rate:'13'}}},randomUUID());
   const old=await submit();expect(old.status()).toBe(409);expect(await old.text()).toContain('报价已变化');
   await page.reload();await choose();
   const fresh=await submit();expect(fresh.status(),await fresh.text()).toBe(200);
   const after=await budgets.read(merch,id);
   expect(after.version).toBe(linked.version);
   expect(after.document).toEqual(linked.document);
   expect(after.comparison?.quoteVersion).toBe(newQuote.version);
   expect((await db.query("SELECT count(*)::int n FROM audit_events WHERE entity_id=$1 AND action='budget_washing_fee'",[id])).rows[0].n).toBe(1);
   expect(await contract()).toEqual(original);
  }finally{await fees.close();}
 },60000);
 it('Acceptance R6 carries the one confirmed IE processing price through the real budget and original factory selection',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),
   quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const sourcing=new SourcingService(db,undefined,undefined,new TodoProjectionService(new TodoService(db)),f.contracts);
  const style='TEST-R6-IE-'+randomUUID(),alternate=style+'-ALT',source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST 同源外发核价品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const initial=await quotes.read(designer,resource),ieRow=initial.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=initial;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'15.80'},randomUUID());
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'32.4',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 原客户确认与IE价格独立',workbenchPricing:{field:'customerUnitPrice',value:'32.4'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:5}]},
    {temporaryStyleNo:alternate,color:'白',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:8}]}]}),randomUUID(),source.sourceId);
  const id=order.productionOrderId,preparedBudget=await budgets.read(merch,id);
  expect(preparedBudget).toMatchObject({status:'draft',document:{outsourcingUnitPrice:'15.8'},outsourcingIeBasis:{unitPrice:'15.8'}});
  const filled={...preparedBudget.document!,fabricType:'针织',productCategory:'上衣',date:today,
   outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(designer)],rows:[
    ...preparedBudget.document!.rows,
    ...(['主料','辅料'] as const).map((section,index)=>({rowId:randomUUID(),section,category:'测试',name:`TEST ${section} 加长品名分两行用于核对预算字段展示`,
      specification:'TEST规格-一二三四五六七八九十-abcdefghijklmno',unit:'米',supplier:'TEST 真实本地夹具供应方',consumption:'1',unitPrice:index?'3.8500':'3.0000'}))
   ]};
  await expect(budgets.save(designer,id,{expectedVersion:preparedBudget.version,document:{...filled,outsourcingUnitPrice:'32.4'}},randomUUID()))
   .rejects.toMatchObject({statusCode:409});
  let saved=await budgets.save(designer,id,{expectedVersion:preparedBudget.version,document:filled},randomUUID());
  const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   await tab.page.getByRole('button',{name:'保存预算',exact:true}).waitFor();
   for(const [width,height] of [[1165,747],[1366,768]] as const){
    await tab.page.setViewportSize({width,height});
    for(const index of [0,1,2]){
     await tab.page.getByRole('navigation',{name:'单据章节'}).getByRole('button',{name:['主料','辅料','外发工序'][index]!,exact:true}).click();
     const table=tab.page.locator(`#budget-section-${index} .budget-detail-table`);
     await table.scrollIntoViewIfNeeded();
     const geometry=await table.evaluate(node=>{
      const wrap=node.parentElement!.getBoundingClientRect();
      const cells=Array.from(node.querySelectorAll('thead th')).slice(6,9).map(cell=>{
       const r=cell.getBoundingClientRect();return {left:r.left,right:r.right};
      });
      return {viewport:window.innerWidth,left:wrap.left,right:wrap.right,scroll:node.parentElement!.scrollLeft,cells};
     });
     expect(geometry.cells).toHaveLength(3);
     expect(geometry.scroll).toBe(0);
     for(const cell of geometry.cells){
      expect(cell.left).toBeGreaterThanOrEqual(Math.max(0,geometry.left)-1);
      expect(cell.right).toBeLessThanOrEqual(Math.min(geometry.viewport,geometry.right)+1);
     }
     await tab.page.screenshot({path:join(h.evidence,`r6-budget-edit-${width}-${index}.png`)});
    }
   }
   await tab.page.getByRole('navigation',{name:'单据章节'}).getByRole('button',{name:'辅料',exact:true}).click();
   const accessory=filled.rows.find(row=>row.name.startsWith('TEST 辅料 加长品名'))!;
   const editable=tab.page.locator(`input#budget-${accessory.rowId}-unitPrice`);
   expect(await editable.inputValue()).toBe('3.85');
   await editable.focus();
   expect(await editable.inputValue()).toBe('3.8500');
   await editable.fill('3.8512');
   await editable.blur();
   expect(await editable.inputValue()).toBe('3.85');
   const reply=tab.page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith(`/orders/${id}/budget`));
   await tab.page.getByRole('button',{name:'保存预算',exact:true}).click();
   const response=await reply;
   expect(response.status(),await response.text()).toBe(200);
   saved=await response.json();
   expect(saved.document?.rows.find(row=>row.rowId===accessory.rowId)).toMatchObject({unitPrice:'3.8512'});
   expect((await budgets.read(merch,id)).document?.rows.find(row=>row.rowId===accessory.rowId)).toMatchObject({unitPrice:'3.8512'});
  }finally{await tab.close();}
  const budget=await budgets.publish(merch,id,saved.version,randomUUID(),confirmed.version);
  const prepared=await budgets.prepareSourcing(merch,id,budget.version,f.attachments);
  const payload=CreateSourcingCaseSchema.parse({gender:prepared.gender,styleName:prepared.styleName,deliveryDate:delivery,
   estimatedCutPieceSendDate:today,daxingUnitPrice:prepared.daxingUnitPrice,attachmentIds:prepared.images.map(image=>image.attachmentId),
   lineItems:prepared.lineItems.map(({lineId,styleNo,alternateStyleNo,color,quantity})=>({lineId,...(styleNo?{styleNo}:{}),alternateStyleNo,color,quantity,factoryDeliveryDate:delivery})),
   digitalBudget:{productionOrderId:id,budgetVersion:prepared.budgetVersion,orderVersion:prepared.orderVersion}});
  await expect(sourcing.createCase(merch,{...payload,daxingUnitPrice:'32.4'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(sourcing.createCase(merch,{...payload,digitalBudget:{...payload.digitalBudget!,budgetVersion:prepared.budgetVersion+1}},randomUUID()))
   .rejects.toMatchObject({statusCode:409});
  const key=randomUUID(),created=(await sourcing.createCase(merch,payload,key)).value;
  expect(created).toMatchObject({status:'pending_management_decision',ieQuote:{quoteVersion:1,
   adoptedFromBudget:{orderId:id,budgetVersion:budget.version,quotationRowId:ieRow.rowId}}});
  const history=await sourcing.nodeHistory({...merch,authorizationCapability:'sourcing:view'},created.sourcingCaseId,'ie_quote');
  expect(history).toMatchObject({item:{ieQuote:{quotedBy:ie.actorId,adoptedFromBudget:{orderId:id,budgetVersion:budget.version}}}});
  await expect(sourcing.quoteIePrice(ie,created.sourcingCaseId,{linePrices:[{position:1,unitPrice:'16'},{position:2,unitPrice:'16'}]},randomUUID()))
   .rejects.toMatchObject({statusCode:409});
  expect((await sourcing.createCase(merch,payload,key)).value.sourcingCaseId).toBe(created.sourcingCaseId);
  const projection=await db.query(`SELECT quote.quoted_by,quote.adopted_budget_version,quote.adopted_quotation_row_id,quote.unit_price::text,
   quote.total_amount::text,event.action,event.actor_id
   FROM sourcing_ie_quotes quote JOIN operation_events event ON event.event_id=quote.operation_event_id
   WHERE sourcing_case_id=$1`,[created.sourcingCaseId]);
  expect(projection.rows).toEqual([{quoted_by:ie.actorId,adopted_budget_version:budget.version,adopted_quotation_row_id:ieRow.rowId,
   unit_price:'15.8000',total_amount:'205.40',action:'sourcing.ie_basis.adopt',actor_id:merch.actorId}]);
  expect((await db.query('SELECT DISTINCT category FROM rework_todos WHERE entity_id=$1 ORDER BY category',[created.sourcingCaseId])).rows)
   .toEqual([{category:'sourcing_management_decision'}]);
  const owner=f.people.owner??f.root;
  const returned=(await sourcing.returnToMerchandiser(owner,created.sourcingCaseId,{
   expectedVersion:created.version,reason:'TEST 仅更正交付日期说明'},randomUUID())).value;
  expect(returned.status).toBe('pending_merchandiser_correction');
  expect(returned.lineItems[1]).toMatchObject({formalStyleNo:null,alternateStyleNo:alternate});
  const correction=CorrectSourcingCaseSchema.parse({gender:payload.gender,styleName:payload.styleName,deliveryDate:payload.deliveryDate,
   estimatedCutPieceSendDate:payload.estimatedCutPieceSendDate,attachmentIds:payload.attachmentIds,lineItems:payload.lineItems,
   expectedVersion:returned.version,reason:'TEST 继续采用原前置IE价'});
  await expect(sourcing.correctCase(merch,created.sourcingCaseId,{...correction,lineItems:correction.lineItems.map((row,index)=>
   index===1?{...row,alternateStyleNo:alternate+'-DIFFERENT'}:row)},randomUUID())).rejects.toMatchObject({statusCode:409});
  const earlierFactoryDate=beijingCalendarDate(new Date(Date.parse(delivery+'T12:00:00+08:00')-86_400_000));
  const afterReturn=await h.open(merch.actorId,1165,{},`/ui/sourcing/orders/${created.sourcingCaseId}`);
  let corrected:Awaited<ReturnType<typeof sourcing.correctCase>>['value'];
  try{
   await afterReturn.page.getByRole('link',{name:'修改订单资料',exact:true}).click();
   await afterReturn.page.getByLabel('本 PO 加工厂交货日（必填）').nth(1).fill(earlierFactoryDate);
   await afterReturn.page.getByLabel('修改说明（必填）',{exact:true}).fill('TEST 只改代用款号 PO 的加工厂交货日');
   const actual=afterReturn.page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith(`/sourcing/cases/${created.sourcingCaseId}/corrections`),{timeout:8000});
   await afterReturn.page.getByRole('button',{name:'提交并进入审批',exact:true}).click();
   const response=await actual;
   expect(response.request().postDataJSON().lineItems[1]).toMatchObject({alternateStyleNo:alternate,factoryDeliveryDate:earlierFactoryDate});
   expect(response.request().postDataJSON().lineItems[1]).not.toHaveProperty('styleNo');
   expect(response.status(),response.ok()?undefined:await response.text()).toBe(200);
   corrected=await sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},created.sourcingCaseId);
  }finally{await afterReturn.close();}
  expect(corrected).toMatchObject({status:'pending_management_decision',ieQuote:{quoteVersion:1,quotedBy:ie.actorId,quotedAt:created.ieQuote!.quotedAt}});
  expect(corrected.lineItems[1]).toMatchObject({formalStyleNo:null,alternateStyleNo:alternate});
  const center=await h.open(ie.actorId,1165,{},'/ui/ie-processing?directory=unified&kind=sourcing_review');
  try{
   const response=await center.page.request.get(h.base+'/api/digital-production/quotations/ie-directory?'+
    new URLSearchParams({kind:'sourcing_review',page:'1',search:alternate}));
   expect(response.status(),await response.text()).toBe(200);
   const name=(await db.query('SELECT display_name FROM app_users WHERE id=$1',[ie.actorId])).rows[0]!.display_name;
   expect(await response.json()).toMatchObject({total:1,items:[{objectId:created.sourcingCaseId,state:'priced',assigneeName:name,styleName:'TEST 同源外发核价品名',
    pricing:{kind:'single',amount:'15.8000',unit:'件'}}]});
  }finally{await center.close();}
  expect((await db.query('SELECT count(*)::int AS count FROM sourcing_ie_quotes WHERE sourcing_case_id=$1',[created.sourcingCaseId])).rows[0]!.count).toBe(1);
  expect((await db.query("SELECT count(*)::int AS count FROM rework_todos WHERE entity_id=$1 AND category='sourcing_ie_quote'",[created.sourcingCaseId])).rows[0]!.count).toBe(0);
  const secondReturn=(await sourcing.returnToMerchandiser(owner,created.sourcingCaseId,{
   expectedVersion:corrected.version,reason:'TEST 回原报价中心核对真实加工范围'},randomUUID())).value;
  const latest=await quotes.read(designer,resource);
  const repriced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:latest.version,unitPrice:'16.2'},randomUUID());
  const frozenBefore=(await db.query('SELECT status,version,quote_id,quote_version FROM digital_budget_documents WHERE production_order_id=$1',[id])).rows[0];
  const office=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId);
  try{
   const summary=office.page.getByRole('region',{name:'对客户报价表',exact:true});
   await summary.locator(':scope > summary').click();
   await summary.getByText(`已确认 v${confirmed.version}`,{exact:true}).waitFor();
   await summary.getByText(`新报价稿 v${repriced.version}`,{exact:true}).waitFor();
   for(const width of [1440,1024,390]){
    await office.page.setViewportSize({width,height:820});
    await summary.getByText('待客户确认',{exact:true}).first().waitFor();
    expect(await office.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    expect(await summary.locator('#quote-own-fields').count()).toBe(0);
    await summary.screenshot({path:join(h.evidence,`designer-quotation-${width}.png`)});
   }
   await summary.getByLabel('查看报价版本').selectOption(String(confirmed.version));
   await expect.poll(()=>summary.innerText()).toContain('32.4');
   expect(await summary.innerText()).toContain('不含税');
  }finally{await office.close();}
  expect((await db.query('SELECT status,version,quote_id,quote_version FROM digital_budget_documents WHERE production_order_id=$1',[id])).rows[0]).toEqual(frozenBefore);
  expect((await quotes.readSnapshot(ie,resource)).confirmation).toBeNull();
  const confirmation={...confirmed.confirmation!,expectedVersion:repriced.version};
  const newQuote=await quotes.confirm(designer,resource,confirmation,randomUUID());
  await expect(sourcing.correctCase(merch,created.sourcingCaseId,{...correction,expectedVersion:secondReturn.version},randomUUID()))
   .rejects.toMatchObject({statusCode:409});
  const oldBudget=await budgets.read(merch,id);
  const newDraft=await budgets.adoptQuotation(merch,id,{expectedVersion:oldBudget.version,sourceQuoteVersion:newQuote.version},randomUUID());
  expect(newDraft.document?.rows.filter(row=>row.rowId===ieRow.rowId)).toEqual([expect.objectContaining({unitPrice:'16.2'})]);
  const publishedNew=await budgets.publish(merch,id,newDraft.version,randomUUID(),newQuote.version);
  expect(publishedNew.linkedIeCorrection).toMatchObject({sourcingCaseId:created.sourcingCaseId,budgetVersion:publishedNew.version});
  expect((await budgets.originalVersion(merch,id,budget.version)).sheet.document?.outsourcingUnitPrice).toBe('15.8');
  const correctedBudgetUi=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  let readopt:Awaited<ReturnType<typeof sourcing.correctCase>>['value'];
  try{
   await correctedBudgetUi.page.getByRole('link',{name:'回原外发单明确采用本次新预算',exact:true}).click({timeout:8000});
   await correctedBudgetUi.page.getByRole('checkbox',{name:`明确采用本单新确认报价与已发布预算 v${publishedNew.version}`,exact:true}).check({timeout:8000});
   expect(new URL(correctedBudgetUi.page.url()).pathname).toContain(created.sourcingCaseId);
   await correctedBudgetUi.page.getByLabel('修改说明（必填）',{exact:true}).fill('TEST 在原外发单明确采用新发布预算');
   const actual=correctedBudgetUi.page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith(`/sourcing/cases/${created.sourcingCaseId}/corrections`),{timeout:8000});
   await correctedBudgetUi.page.getByRole('button',{name:'提交并进入审批',exact:true}).click({timeout:8000});
   const response=await actual;
   expect(response.status(),response.ok()?undefined:await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({expectedVersion:secondReturn.version,
    adoptedBudget:{budgetVersion:publishedNew.version,orderVersion:publishedNew.linkedIeCorrection!.orderVersion}});
   readopt=await sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},created.sourcingCaseId);
  }catch(error){
   const current=new URL(correctedBudgetUi.page.url());
   await writeFile(join(h.evidence,'r6-sourcing-correction.txt'),current.pathname+'?'+current.searchParams.toString()+'\n'+await correctedBudgetUi.page.locator('body').innerText());
   throw error;
  }finally{await correctedBudgetUi.close();}
  expect(readopt.status).toBe('pending_management_decision');
  expect(Number(readopt.daxingUnitPrice)).toBe(16.2);
  expect(readopt.ieQuote?.adoptedFromBudget?.budgetVersion).toBe(publishedNew.version);
  expect((await db.query("SELECT count(*)::int AS count FROM rework_todos WHERE entity_id=$1 AND category='sourcing_ie_quote'",[created.sourcingCaseId])).rows[0]!.count).toBe(0);
  const craft=(await db.query("SELECT craft_id FROM current_craft_catalog WHERE craft_name='TEST车缝'")).rows[0]!;
  const manager=f.people['production-management']!;
  const selection=(await sourcing.recordManagementDecision(manager,created.sourcingCaseId,{supplierId:f.supplierId,craftIds:[craft.craft_id],
   linePrices:prepared.lineItems.map((_,index)=>({position:index+1,unitPrice:'16.2'})),cuttingProcess:'in_house'},randomUUID())).value;
  expect(selection.status).toBe('pending_owner_approval');
  const concurrent=await db.connect();
  try{
   await concurrent.query('BEGIN');
   await concurrent.query('UPDATE digital_quotation_documents SET version=version+1 WHERE production_order_id=$1',[id]);
   await expect(assertAdoptedBudgetCurrent(concurrent,created.sourcingCaseId)).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  }finally{await concurrent.query('ROLLBACK');concurrent.release();}
  const approval=await decideSeenSourcingOwner(sourcing,owner,created.sourcingCaseId,{decision:'approved'},randomUUID());
  expect(approval.value.status).toBe('pending_finance_reconciliation');
 },120_000);
 it('keeps jointly enabled R4 row reviews and prices on the exact stored version and leaves the budget locked before customer confirmation',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,merch=f.people.merchandiser!;
  const identity=new DigitalProductionIdentityService(db,true),quotes=new DigitalQuotationService(db,true);
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:'TEST-R4-STAGED-'+randomUUID(),orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}]}),randomUUID());
  const id=order.productionOrderId,resource={kind:'order' as const,id},rowId=randomUUID();
  const document:BudgetDocument={fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',freight:'2',cm:'4',
   rows:[{rowId,section:'主料',category:'',name:'TEST 面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'30'}],
   salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',imageAttachmentIds:[]};
  const draft=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:0,document,
   assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
  const first=await quotationHistory(h.db).prior(worker,resource,rowId,{expectedVersion:draft.version,consumption:'1'});
  const quoteId=first.quoteId!;
  const tab=await h.open(designer.actorId,1165,{},'/');
  const follow=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  const base=h.base+'/api/digital-production/orders/'+id;
  const read=async()=>{const response=await tab.page.request.get(base+'/quotation/workbench-pricing');expect(response.status()).toBe(200);return response.json();};
  const businessState=async()=>(await db.query(`SELECT
    (SELECT count(*)::int FROM digital_quotation_versions WHERE quote_id=$1) AS confirmations,
    (SELECT count(*)::int FROM digital_budget_documents WHERE production_order_id=$2) AS budgets,
    (SELECT count(*)::int FROM digital_budget_quote_conversions WHERE production_order_id=$2) AS adoptions`,[quoteId,id])).rows[0];
  try{
   expect(await read()).toMatchObject({resource,quoteId,version:first.version,unitCost:'30',confirmation:'joint_release_ready',saved:null});
   expect((await follow.page.request.get(base+'/quotation/workbench-pricing')).status()).toBe(404);
   const preview={field:'customerUnitPrice',value:'49.12'} as const;
   const forbiddenKey=randomUUID();
   const forbiddenSave=()=>follow.page.request.put(base+'/quotation/workbench-pricing',{headers:{'idempotency-key':forbiddenKey},data:{expectedVersion:first.version,input:preview}});
   const denied=await Promise.all([forbiddenSave(),forbiddenSave()]);
   expect(denied.map(response=>response.status())).toEqual([403,403]);
   expect((await db.query('SELECT 1 FROM digital_quotation_pricing_drafts WHERE quote_id=$1',[quoteId])).rowCount).toBe(0);
   expect((await tab.page.request.post(base+'/quotation/line-reviews',{data:{action:'return'}})).status()).toBe(404);
   const newConfirmation={customerCode:'PD',expectedVersion:first.version,customerConfirmedTotal:preview.value,amountScope:'per_piece',
    quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',
    sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST 本次新口径尚未联验',
    confirmedAt:new Date(Date.now()-1000).toISOString(),pricing:preview};
   expect((await tab.page.request.post(base+'/quotation/confirm',{headers:{'idempotency-key':randomUUID()},data:newConfirmation})).status()).toBe(400);
   await follow.page.getByRole('region',{name:'客户报价对照'}).getByText('等待客户确认报价与正式下单，不能发布预算',{exact:false}).waitFor();
   expect(await follow.page.getByRole('button',{name:'保存预算',exact:true}).count()).toBe(0);
   expect(await businessState()).toEqual({confirmations:0,budgets:0,adoptions:0});

   const pricingKey=randomUUID(),pricing={expectedVersion:first.version,input:preview};
   await quotes.saveWorkbenchPricingDraft(designer,resource,pricing,pricingKey);
   await quotes.saveWorkbenchPricingDraft(designer,resource,pricing,pricingKey);
   expect((await db.query('SELECT quote_version,pricing FROM digital_quotation_pricing_drafts WHERE quote_id=$1',[quoteId])).rows).toEqual([
    {quote_version:first.version,pricing:{input:preview,cost:'30',status:'calculated',customerUnitPrice:preview.value,multiplierPercent:'163.7333',
     exactMultiplierPercent:{numerator:'4912000000000000',denominator:'30000000000000'}}},
   ]);
   await expect(quotes.saveWorkbenchPricingDraft(merch,resource,pricing,randomUUID())).rejects.toMatchObject({statusCode:403});
   const reason='TEST 复核单件用量',returned={action:'return',rowId,field:'consumption',expectedRound:1,
    expectedFieldVersion:first.version,reason} as const,returnKey=randomUUID();
   await quotes.reviewWorkbenchLine(designer,resource,returned,returnKey);
   await quotes.reviewWorkbenchLine(designer,resource,returned,returnKey);
   await expect(quotes.reviewWorkbenchLine(designer,resource,returned,randomUUID())).rejects.toMatchObject({statusCode:409});
   await quotes.reviewWorkbenchLine(designer,resource,{...returned,field:'unitPrice',expectedFieldVersion:draft.version,reason:'TEST 复核材料单价'},randomUUID());
   const open=await read();
   expect(open).toMatchObject({status:'awaiting_correction',counts:{returned:2,resubmitted:0},saved:{input:preview,version:first.version}});
   const review=open.reviews.find((item:{field:string})=>item.field==='consumption');
   expect(review).toMatchObject({rowId,field:'consumption',reason,status:'returned'});
   const changed=await quotationHistory(h.db).prior(worker,resource,rowId,{expectedVersion:first.version,consumption:'2'});
   expect((await read()).counts.returned).toBe(2);
   await expect(quotes.saveWorkbenchPricingDraft(designer,resource,pricing,randomUUID())).rejects.toMatchObject({statusCode:409});
   const resubmit={action:'resubmit',reviewId:review.reviewId,expectedFieldVersion:changed.version} as const;
   await expect(quotes.reviewWorkbenchLine(designer,resource,resubmit,randomUUID())).rejects.toMatchObject({statusCode:403});
   await quotes.reviewWorkbenchLine(worker,resource,resubmit,randomUUID());
   expect(await read()).toMatchObject({unitCost:'60',status:'awaiting_correction',counts:{returned:1,resubmitted:1}});
   await quotes.reviewWorkbenchLine(designer,resource,{...resubmit,action:'resolve'},randomUUID());
   expect(await read()).toMatchObject({status:'awaiting_correction',counts:{returned:1,resubmitted:0},reviews:[{field:'unitPrice'}]});
   const events=await db.query('SELECT field,recipient_id,resubmit_actor,resolve_actor FROM digital_quotation_line_reviews WHERE quote_id=$1 ORDER BY field',[quoteId]);
   expect(events.rows).toEqual([{field:'consumption',recipient_id:worker.actorId,resubmit_actor:worker.actorId,resolve_actor:designer.actorId},
    {field:'unitPrice',recipient_id:designer.actorId,resubmit_actor:null,resolve_actor:null}]);
   expect(await businessState()).toEqual({confirmations:0,budgets:0,adoptions:0});
  }finally{await follow.close();await tab.close();}
 });
 it('distinguishes manual IE processing from a craft approval and an unfinished quote',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,ie=f.people.ie!;
  const identity=new DigitalProductionIdentityService(db,true),quotes=new DigitalQuotationService(db,true);
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:'TEST-R4-IE-AND-CRAFT-'+randomUUID(),orderDate:beijingCalendarDate(new Date()),
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}]}),randomUUID());
  const resource={kind:'order' as const,id:order.productionOrderId};
  const ieRow={rowId:randomUUID(),section:'外发工序' as const,category:'',name:'TEST IE 加工',specification:'',unit:'件',supplier:'',consumption:'',unitPrice:''};
  const document:BudgetDocument={fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',freight:'0',cm:'0',
   rows:[ieRow],salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',imageAttachmentIds:[]};
  const ieAssignment={rowId:ieRow.rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:ie.actorId,priceRole:'ie_reviewer' as const};
  const saved=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:0,document,assignments:[ieAssignment]});
  expect(await quotes.workbenchPreview(designer,resource)).toMatchObject({status:'incomplete',counts:{incomplete:1,pendingCraftApproval:0},unitCost:null});
  expect((await quotes.read(designer,resource)).rows[0]).toMatchObject({unitPrice:'',canEditPrice:false});
  const withUsage=await quotationHistory(h.db).prior(worker,resource,ieRow.rowId,{expectedVersion:saved.version,consumption:'1'});
  const withPrice=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:withUsage.version,unitPrice:'9'},randomUUID());
  expect(withPrice.document).toBeNull();
  expect(await quotes.workbenchPreview(designer,resource)).toMatchObject({
   status:'awaiting_customer_confirmation',counts:{incomplete:0,pendingCraftApproval:0},unitCost:'9',confirmation:'joint_release_ready',
  });
  const craftRow={...ieRow,rowId:randomUUID(),name:'TEST 单项工艺'};
  const designerCopy=await quotes.read(designer,resource);
  expect(designerCopy.version).toBe(withPrice.version);
  const withCraft=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:designerCopy.version,
   document:{...designerCopy.document!,rows:[...designerCopy.document!.rows,craftRow]},
   assignments:[ieAssignment,{rowId:craftRow.rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:worker.actorId,priceRole:'pattern_room_worker'}],
  });
  await expect(quotes.saveIePrice(worker,resource,craftRow.rowId,{expectedVersion:withCraft.version,unitPrice:'6'},randomUUID())).rejects.toMatchObject({statusCode:403});
  expect(await quotes.workbenchPreview(designer,resource)).toMatchObject({
   status:'incomplete',counts:{incomplete:1,pendingCraftApproval:1},unitCost:null,confirmation:'joint_release_ready',
  });
  expect((await quotes.read(designer,resource)).craftApprovalState).toBe('waiting');
 });
 it('paginates real role-priced IE processing rows after authorization without changing the original quote readers',async()=>{
  const f=h.f,designer=f.people['sample-designer']!,ie=f.people.ie!,identities=new DigitalProductionIdentityService(h.db,true);
  const forms=new DigitalDevelopmentService(h.db,true),quotes=new DigitalQuotationService(h.db,true);
  const prefix=`TEST-IE-DIR-${randomUUID()}`;
  const create=(suffix:string)=>identities.createSource(designer,{developmentType:'头版',designStyleNo:`${prefix}-${suffix}`,
   temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const source=await create('target');
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   rush:true,
   quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,saved.version,randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},unassigned=await quotes.read(designer,resource);
  const original=unassigned.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=unassigned;
  const fill=(id:string,assignee:string|null)=>h.db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,version,document,assignments,assembly,updated_by,updated_at)
   SELECT $1,$2,1,document,(SELECT jsonb_agg(CASE WHEN node->>'rowId'=$3::text THEN jsonb_set(node,'{priceAssigneeId}',coalesce(to_jsonb($4::text),'null'::jsonb)) ELSE node END)
    FROM jsonb_array_elements(assignments) node), assembly,updated_by,updated_at
   FROM digital_quotation_documents WHERE source_id=$5`,[randomUUID(),id,original.rowId,assignee,source.sourceId]);
  // Native identity and a template generated by the original assembler keep this pagination fixture on the deployed schema.
  for(let i=0;i<15;i++){
   const assignee=i%2?ie.actorId:null;
   const row=await create(`${assignee?'own':'unassigned'}-${i}`);await fill(row.sourceId,assignee);
  }
  const ieTab=await h.open(ie.actorId,1165,{},'/'),rootTab=await h.open(f.root.actorId,1165,{},'/'),designerTab=await h.open(designer.actorId,1165,{},'/');
  const url=(page:number,search=prefix,state='all')=>h.base+'/api/digital-production/quotations/ie-processing?'+new URLSearchParams({page:String(page),search,state});
  try{
   const originalDirectory=await ieTab.page.request.get(h.base+'/api/digital-production/quotations');
   expect(originalDirectory.status()).toBe(404);
   const first=await ieTab.page.request.get(url(1)),second=await ieTab.page.request.get(url(2)),empty=await ieTab.page.request.get(url(3));
   expect(first.ok(),await first.text()).toBe(true);expect(second.ok(),await second.text()).toBe(true);
   const firstPage=await first.json(),secondPage=await second.json();
   expect(firstPage).toMatchObject({page:1,pageSize:15,total:16});expect(firstPage.items).toHaveLength(15);
   expect(secondPage).toMatchObject({page:2,total:16,items:[{resource,quoteId:assigned.quoteId,rowId:original.rowId,styleNo:`${prefix}-target`,customerCode:'PD',
    version:assigned.version,assigneeId:null,canEditPrice:true,state:'awaiting_price',orderRush:true}]});
   expect(firstPage.items.every((item:{orderRush?:true})=>item.orderRush===undefined)).toBe(true);
   expect(new Set([...firstPage.items,...secondPage.items].map(item=>item.quoteId)).size).toBe(16);
   expect(await empty.json()).toMatchObject({page:3,total:16,items:[]});
   expect(await (await ieTab.page.request.get(url(1,prefix+'-target'))).json()).toMatchObject({total:1});
   expect((await ieTab.page.request.get(url(1,prefix,'needs_assignment'))).status()).toBe(400);
   expect(await (await rootTab.page.request.get(url(1,prefix,'awaiting_price'))).json()).toMatchObject({total:16});
   expect((await designerTab.page.request.get(url(1))).status()).toBe(403);
   const center=new URL('/ui/ie-processing',h.base);center.searchParams.set('page','2');center.searchParams.set('search',prefix);
   await ieTab.page.goto(center.href);
   const originalLink=ieTab.page.getByRole('link',{name:`${prefix}-target`,exact:true});
   await originalLink.waitFor();
   await ieTab.page.getByRole('row').filter({has:originalLink}).getByText('急单',{exact:true}).waitFor();
   for(const width of [1165,390]){
    await ieTab.page.setViewportSize({width,height:844});
    expect(await ieTab.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    expect(await ieTab.page.getByRole('navigation',{name:'报价来源'}).getByRole('link').evaluateAll(links=>{
     const bounds=links.map(node=>node.getBoundingClientRect());
     return bounds.length===3&&bounds.slice(1).every((current,index)=>{
      const previous=bounds[index]!;
      return current.top>=previous.bottom+4||current.left>=previous.right+4;
     });
    })).toBe(true);
    await ieTab.page.screenshot({path:join(h.evidence,`r5-ie-directory-${width}.png`)});
   }
   await ieTab.page.setViewportSize({width:1165,height:844});
   await originalLink.click();
   const selected=new URL(ieTab.page.url());expect(selected.searchParams.get('id')).toBe(source.sourceId);
   const directoryDetail=h.base+`/api/digital-production/quotations/ie-processing/${assigned.quoteId}/${original.rowId}`;
   expect(await (await ieTab.page.request.get(directoryDetail)).json()).toMatchObject({resource,canEditPrice:true,orderRush:true});
   expect((await ieTab.page.request.get(directoryDetail.replace(original.rowId,randomUUID()))).status()).toBe(404);
   expect((await designerTab.page.request.get(directoryDetail)).status()).toBe(403);
   const price=ieTab.page.getByRole('textbox',{name:'加工单价',exact:true});await price.fill('8');
   for(const width of [1165,390]){
    await ieTab.page.setViewportSize({width,height:844});
    expect(await ieTab.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    const priceBox=await price.boundingBox();
    const saveBox=await ieTab.page.getByRole('button',{name:'保存加工单价',exact:true}).boundingBox();
    expect(saveBox!.y-priceBox!.y-priceBox!.height).toBeGreaterThanOrEqual(4);
    await ieTab.page.screenshot({path:join(h.evidence,`r5-ie-price-${width}.png`)});
   }
   await ieTab.page.setViewportSize({width:1165,height:844});
   const submit=`**/sources/${source.sourceId}/quotation/ie-price/${original.rowId}`;
   const attempts:{key:string;body:unknown}[]=[];
   await ieTab.page.route(submit,async route=>{
    attempts.push({key:route.request().headers()['idempotency-key']!,body:route.request().postDataJSON()});
    if(attempts.length!==1){await route.continue();return;}
    const real=await route.fetch();expect(real.status()).toBe(200);
    await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'TEST 原回执暂时不可得'}})});
   });
   await ieTab.page.getByRole('button',{name:'保存加工单价',exact:true}).click();
   await ieTab.page.getByRole('button',{name:'知道了',exact:true}).click();
   expect(await price.isDisabled()).toBe(true);
   let readbacks=0;
   await ieTab.page.route(directoryDetail,async route=>{
    readbacks++;
    if(readbacks!==1){await route.continue();return;}
    await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'TEST 暂时无法重新读取报价'}})});
   });
   await ieTab.page.getByRole('button',{name:'核对上次提交结果',exact:true}).click();
   await ieTab.page.getByText(`本行报价已保存 · v${assigned.version+1}`,{exact:true}).waitFor();
   await ieTab.page.getByRole('alert').filter({hasText:'报价已保存，重新读取失败。'}).waitFor();
   await ieTab.page.getByRole('button',{name:'重新读取报价',exact:true}).click();
   await price.waitFor();
   expect(await price.inputValue()).toBe('8');
   expect(readbacks).toBe(2);
   expect(attempts).toHaveLength(2);expect(attempts[0]?.key).toBeTruthy();expect(attempts[1]).toEqual(attempts[0]);
   expect(attempts[0]?.body).toEqual({expectedVersion:assigned.version,unitPrice:'8'});
   const savedPrice=await quotes.read(ie,resource);
   expect(savedPrice.version).toBe(assigned.version+1);
   expect(savedPrice.rows.find(row=>row.rowId===original.rowId)?.unitPrice).toBe('8');
   expect(await (await ieTab.page.request.get(url(1,prefix,'priced'))).json()).toMatchObject({total:1,items:[{resource,state:'priced'}]});
   await ieTab.page.getByRole('link',{name:'返回报价列表',exact:true}).click();await originalLink.waitFor();
   await expect.poll(()=>originalLink.evaluate(node=>node===document.activeElement)).toBe(true);
   expect(new URL(ieTab.page.url()).searchParams.get('page')).toBe('2');
   expect(new URL(ieTab.page.url()).searchParams.get('search')).toBe(prefix);
  }finally{await Promise.all([ieTab.context.close(),rootTab.context.close(),designerTab.context.close()]);}
 });
 it('searches the authorized IE quotation rows by actual formal order ID and PO without widening the directory',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,identity=new DigitalProductionIdentityService(db,true);
  const forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const po=`TEST-IE-PO-${randomUUID()}`,temporary=`TEST-IE-TEMP-${randomUUID()}`;
  const create=async(assigned:boolean)=>{
   const designStyleNo=`TEST-IE-ORDER-${randomUUID()}`;
   const source=await identity.createSource(designer,{developmentType:'头版',designStyleNo,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
    quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
    files:[{attachmentId:await f.image(designer),kind:'款图'}]});
   const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
   await forms.publish(designer,source.sourceId,saved.version,randomUUID());
   const resource={kind:'source' as const,id:source.sourceId},quote=await quotes.read(designer,resource);
   const line=quote.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
   expect(line.assignment.priceAssigneeId).toBeNull();
   const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
    designStyleNo,orderDate:beijingCalendarDate(new Date()),
    lines:(assigned?['白','黑']:['白']).map((color,index)=>({color,formalPoNo:`${po}-${index+1}`,temporaryStyleNo:temporary,
     customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}))}),randomUUID(),source.sourceId);
   return {resource:{kind:'order',id:order.productionOrderId},quoteId:quote.quoteId,rowId:line.rowId,styleNo:designStyleNo};
  };
  const own=await create(true),other=await create(false);
  const ieTab=await h.open(ie.actorId,1165,{},'/ui/ie-processing'),rootTab=await h.open(f.root.actorId,1165,{},'/'),
   designerTab=await h.open(designer.actorId,1165,{},'/');
  const uri=(search:string)=>h.base+'/api/digital-production/quotations/ie-processing?'+new URLSearchParams({page:'1',search,state:'all'});
  const lookup=async(page:Page,search:string)=>{
   const response=await page.request.get(uri(search));expect(response.status(),await response.text()).toBe(200);return response.json();
  };
  try{
   expect(await lookup(ieTab.page,own.resource.id.toUpperCase())).toMatchObject({total:1,items:[own]});
   expect(await lookup(ieTab.page,po.toLowerCase())).toMatchObject({total:2,items:expect.arrayContaining([expect.objectContaining(own),expect.objectContaining(other)])});
   expect(await lookup(ieTab.page,`${po}-2`)).toMatchObject({total:1,items:[own]});
   expect(await lookup(ieTab.page,other.resource.id)).toMatchObject({total:1,items:[other]});
   expect(await lookup(ieTab.page,temporary)).toMatchObject({total:0,items:[]});
   expect(await lookup(rootTab.page,po)).toMatchObject({total:2,items:expect.arrayContaining([expect.objectContaining(own),expect.objectContaining(other)])});
   expect((await designerTab.page.request.get(uri(po))).status()).toBe(403);
   await ieTab.page.getByRole('textbox',{name:'搜索订单ID、款号、PO或客户'}).fill(`${po}-2`);
   await ieTab.page.getByRole('button',{name:'搜索',exact:true}).click();
   await ieTab.page.getByRole('link',{name:own.styleNo,exact:true}).waitFor();
   expect(await ieTab.page.getByRole('link',{name:other.styleNo,exact:true}).count()).toBe(0);
   const page=ieTab.page;
   await page.goto(h.base+'/ui/ie-processing?directory=unified&kind=processing_quote&page=1');
   const directory=page.getByRole('region',{name:'IE 报价与核价目录'});
   await directory.getByRole('textbox',{name:/搜索订单/}).fill(po);
   const original=directory.locator(`[id="ie-center-work-processing_quote:${own.quoteId}:${own.rowId}"]`);
   const second=directory.locator(`[id="ie-center-work-processing_quote:${other.quoteId}:${other.rowId}"]`);
   await page.waitForResponse(r=>r.url().includes('/quotations/ie-directory?')&&new URL(r.url()).searchParams.get('search')===po);
   expect.soft(await original.innerText()).toBe(own.styleNo);
   expect.soft(await second.innerText()).toBe(other.styleNo);
   const [opened]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===`/api/digital-production/quotations/ie-processing/${own.quoteId}/${own.rowId}`),original.click()]);
   expect(opened.status()).toBe(200);
   expect((await opened.json()).resource).toEqual(own.resource);
  }finally{await Promise.all([ieTab.close(),rootTab.close(),designerTab.close()]);}
 });
 it('filters three real IE candidate sets before global pagination and retains the original department scopes',async()=>{
  const {f,db}=h,merch=f.people.merchandiser!,ie=f.people.ie!;
  // The original publish/return generates real notices. Keep this source owner
  // separate so reminders from this case do not cover later draft actions.
  const directoryDesigner=await h.dedicated('sample_designer','TEST C4 目录设计师');
  const designer={...f.people['sample-designer']!,actorId:directoryDesigner.id};
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const prefix=`TEST-IE-MERGED-${randomUUID()}`;
  const ieStyle=`${prefix}-PROCESS`,source=await identity.createSource(designer,{developmentType:'头版',designStyleNo:ieStyle,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const image=await f.image(designer);
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',instructions:'TEST 本轮加工要求',
   rush:true,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   workbenchSheet:{version:1,styleName:'TEST IE 长款式品名用来核对两栏能否正确换行'.repeat(3),brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   files:[{attachmentId:image,kind:'款图'}]});
  const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,source.sourceId,saved.version,randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},quote=await quotes.read(designer,resource);
  const ieRow=quote.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
  const assigned=quote;
  const priced=await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'7.12'},randomUUID());
  await quotes.reviewWorkbenchLine(designer,resource,{action:'return',rowId:ieRow.rowId,field:'unitPrice',expectedRound:1,
   expectedFieldVersion:priced.version,reason:'TEST 原核价需重报，旧价格保留'},randomUUID());
  const makeSourcing=async(suffix:string)=>(await f.sourcing.createCase(merch,CreateSourcingCaseSchema.parse({gender:'男装',
   styleName:'TEST IE 汇合',estimatedCutPieceSendDate:'2026-12-01',deliveryDate:'2027-01-10',daxingUnitPrice:'5',
   attachmentIds:[await f.image(merch)],lineItems:[{styleNo:`${prefix}-${suffix}`,color:'黑',quantity:2}]}),randomUUID())).value;
  const historic=await makeSourcing('HISTORY');
  await f.sourcing.quoteIePrice(ie,historic.sourcingCaseId,{linePrices:[{position:1,unitPrice:'3.25'}]},randomUUID());
  const sourcingActor={...ie,authorizationCapability:'sourcing:view'};
  const reportingActor={...ie,authorizationCapability:'report:view',authorizationCapabilities:['process:review']};
  const actors={processing:ie,sourcing:sourcingActor,rework:reportingActor};
  await f.reworkReady(1,async id=>{
   for(let index=0;index<16;index++)await makeSourcing(`OTHER-${index}`);
   const first=await readIntegratedIeDirectory(db,actors,{kind:'all',page:1,search:''}),
    second=await readIntegratedIeDirectory(db,actors,{kind:'all',page:2,search:''});
   expect(first.total).toBe(second.total);expect(first.items).toHaveLength(15);
   expect(first.items.map(row=>row.objectId)).not.toContain(historic.sourcingCaseId);
   expect(second.items).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:'processing_quote',objectId:quote.quoteId,entryId:ieRow.rowId,state:'returned',orderRush:true,styleName:document.workbenchSheet!.styleName,pricing:{kind:'single',amount:'7.12',unit:'件'}}),
    expect.objectContaining({kind:'sourcing_review',objectId:historic.sourcingCaseId,styleName:null,pricing:{kind:'single',amount:'3.2500',unit:'件'}}),
    expect.objectContaining({kind:'rework_review',objectId:id,nativeStatus:'pending_ie_review',styleName:null}),
   ]));
   const keys=[...first.items,...second.items].map(row=>`${row.kind}:${row.objectId}:${row.entryId}`);
   expect(new Set(keys).size).toBe(keys.length);
   expect(await readIntegratedIeDirectory(db,actors,{kind:'all',page:2,search:prefix})).toMatchObject({total:18,items:expect.arrayContaining([
    expect.objectContaining({kind:'processing_quote',objectId:quote.quoteId}),expect.objectContaining({kind:'sourcing_review',objectId:historic.sourcingCaseId}),
   ])});
   expect(await readIntegratedIeDirectory(db,actors,{kind:'all',page:1,search:`${prefix}-HISTORY`})).toMatchObject({
    total:1,items:[{kind:'sourcing_review',objectId:historic.sourcingCaseId,nativeStatus:'pending_management_decision'}]});
   expect(await readIntegratedIeDirectory(db,actors,{kind:'all',page:100_000,search:''})).toMatchObject({total:first.total,items:[]});
   const originalRework=await new ManagementReportingService(db).listReworkQueue(reportingActor,{page:1,limit:15,
    status:'pending_ie_review',statuses:['pending_ie_review']});
   expect(originalRework.page.items.map(row=>row.reworkOrderId)).toContain(id);
   const originalSourcing=await f.sourcing.listCases(sourcingActor,`${prefix}-HISTORY`,'all',1,{stage:'ie_history'});
   expect(originalSourcing.items.map(row=>row.sourcingCaseId)).toEqual([historic.sourcingCaseId]);
   const follow={...merch,authorizationCapability:'sourcing:view'};
   expect(await readIntegratedIeDirectory(db,{processing:follow,sourcing:follow,rework:null},{kind:'all',page:1,search:`${prefix}-HISTORY`})).toMatchObject({total:0,items:[]});
   await expect(readIntegratedIeDirectory(db,{processing:designer,sourcing:null,rework:designer},
    {kind:'rework_review',page:1,search:id})).rejects.toMatchObject({statusCode:403});
   const tab=await h.open(ie.actorId,1165,{},'/ui/ie-processing?directory=unified&kind=all&page=2');
   await renderAuthorizedQuotationImages(tab.context,f.storage);
   const page=tab.page,list=page.getByRole('region',{name:'IE 报价与核价目录'});
   const link=(kind:string,objectId:string,entryId=objectId)=>page.locator(`[id="ie-center-work-${kind}:${objectId}:${entryId}"]`);
   const search=list.getByRole('textbox',{name:'搜索订单号、原款号、PO 或客户'});
   try{
    const url=h.base+'/api/digital-production/quotations/ie-directory';
    const authorized=await page.request.get(url+'?kind=all&page=2');
    expect(authorized.status()).toBe(200);
    expect(authorized.headers()['cache-control']).toMatch(/(?:^|,\s*)no-store(?:,|$)/);
    expect((await page.request.get(url+'?kind=all&page=0')).status()).toBe(400);
    const needsRevision=await page.request.get(url+'?kind=all&state=returned&page=1');
    expect(needsRevision.status()).toBe(200);
    expect(await needsRevision.json()).toMatchObject({total:1,items:[{objectId:quote.quoteId,entryId:ieRow.rowId,state:'returned'}]});
    await page.getByRole('row').filter({has:link('processing_quote',quote.quoteId!,ieRow.rowId)}).getByText('急单',{exact:true}).waitFor();
    await page.getByRole('columnheader',{name:'款式（品名）',exact:true}).waitFor();
    await page.getByRole('row').filter({has:link('processing_quote',quote.quoteId!,ieRow.rowId)}).getByText(document.workbenchSheet!.styleName,{exact:true}).waitFor();
    await page.getByText('7.12 元 / 件（上次）',{exact:true}).waitFor();
    const forbidden=await h.open(designer.actorId,1165,{},'/ui/home');
    try{expect((await forbidden.page.request.get(url+'?kind=rework_review')).status()).toBe(403);}
    finally{await forbidden.close();}
    for(const [row,api] of [
     [link('processing_quote',quote.quoteId!,ieRow.rowId),`/api/digital-production/quotations/ie-processing/${quote.quoteId}/${ieRow.rowId}`],
     [link('sourcing_review',historic.sourcingCaseId),`/api/sourcing/cases/${historic.sourcingCaseId}`],
     [link('rework_review',id),`/api/rework-orders/${id}/process-configuration`],
    ] as const){
     const [response]=await Promise.all([page.waitForResponse(result=>new URL(result.url()).pathname===api),row.click()]);
     expect(response.status()).toBe(200);
     if(api.includes('/quotations/ie-processing/')){
      const basis=page.getByRole('region',{name:'本行核价依据'});
      await basis.getByText('TEST 本轮加工要求',{exact:true}).waitFor();
      await basis.getByRole('cell',{name:'50',exact:true}).waitFor();
      const input=page.getByRole('region',{name:'填写加工单价'});
      for(const width of [1165,1366,390]){
       await page.setViewportSize({width,height:820});
       const left=(await basis.boundingBox())!,right=(await input.boundingBox())!;
       expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
       if(width===390)expect(right.y).toBeGreaterThanOrEqual(left.y+left.height);
       else expect(right.x).toBeGreaterThanOrEqual(left.x+left.width);
       await page.screenshot({path:join(h.evidence,`quotation-ie-detail-${width}.png`)});
      }
      await page.setViewportSize({width:1165,height:820});
      const img=basis.getByRole('img',{name:'本版款图'});
      await img.scrollIntoViewIfNeeded();
      const imageUrl=(await img.getAttribute('src'))!;
      expect(imageUrl).toContain(image);
      await expect.poll(()=>img.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      expect((await page.request.get(h.base+imageUrl.replace(image,randomUUID()),{maxRedirects:0})).status()).toBe(404);
     }
     await page.getByRole('link',{name:/返回.*(报价列表|IE 报价与核价中心)/}).click();
     await row.waitFor();
     expect(new URL(page.url()).searchParams.get('page')).toBe('2');
     await expect.poll(()=>row.evaluate(node=>node===document.activeElement)).toBe(true);
    }
    const returned=link('processing_quote',quote.quoteId!,ieRow.rowId);
    await returned.click();
    const reprice=page.getByRole('region',{name:'外发加工报价'});
    await reprice.getByText('请先保存本行的新单价，再重报。',{exact:true}).waitFor();
    expect(await reprice.getByRole('button',{name:'重报本行核价',exact:true}).count()).toBe(0);
    await reprice.getByRole('textbox',{name:'加工单价',exact:true}).fill('8.12');
    const [newPrice]=await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/ie-price/'+ieRow.rowId)),
     reprice.getByRole('button',{name:'保存加工单价',exact:true}).click()]);
    expect(newPrice.status()).toBe(200);
    await reprice.getByRole('button',{name:'重报本行核价',exact:true}).waitFor();
    expect(await (await page.request.get(url+'?kind=processing_quote&state=returned')).json()).toMatchObject({total:1,items:[{entryId:ieRow.rowId}]});
    const [resubmission]=await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/quotation/workbench-review')),
     reprice.getByRole('button',{name:'重报本行核价',exact:true}).click()]);
    expect(resubmission.status()).toBe(200);
    expect(await resubmission.json()).toMatchObject({commandReceipt:{action:'workbench-review:resubmit'}});
    await reprice.getByText('本行核价已重报，等待复核。',{exact:true}).waitFor();
    expect(await (await page.request.get(url+'?kind=processing_quote&state=priced&search='+encodeURIComponent(prefix))).json()).toMatchObject({total:1,items:[{entryId:ieRow.rowId,pricing:{kind:'single',amount:'8.12',unit:'件'}}]});
    await page.getByRole('link',{name:'返回报价列表',exact:true}).click();
    await returned.waitFor();
    await expect.poll(()=>returned.evaluate(node=>node===document.activeElement)).toBe(true);
    const [filtered]=await Promise.all([page.waitForResponse(result=>{
     const target=new URL(result.url());return target.pathname.endsWith('/ie-directory')&&target.searchParams.get('search')===`${prefix}-HISTORY`;
    }),search.fill(`${prefix}-HISTORY`)]);
    expect(filtered.status()).toBe(200);
    await link('sourcing_review',historic.sourcingCaseId).waitFor();
    expect(new URL(page.url()).searchParams.get('page')).toBe('1');
    const type=list.getByRole('combobox',{name:'报价类型'});
    await type.click();
    const [sourcingOnly]=await Promise.all([page.waitForResponse(result=>{
     const target=new URL(result.url());return target.pathname.endsWith('/ie-directory')&&target.searchParams.get('kind')==='sourcing_review';
    }),page.getByRole('option',{name:'外发加工核价',exact:true}).click()]);
    expect(sourcingOnly.status()).toBe(200);
    expect(await sourcingOnly.json()).toMatchObject({total:1,items:[{kind:'sourcing_review',objectId:historic.sourcingCaseId}]});
   }finally{await tab.close();}
  });
 });
 it('reads the independent quotation revision creation name, never the parent name',async()=>{
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!;
  const forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const prefix='TEST-IE-STYLE-'+randomUUID(),parent=await new DigitalProductionIdentityService(db,true).createSource(designer,
   {developmentType:'头版',designStyleNo:prefix,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const original=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',
   quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   files:[{attachmentId:await f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 父单建单品名',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]}});
  const draft=await forms.save(designer,parent.sourceId,{expectedVersion:0,document:original},randomUUID());
  const published=await forms.publish(designer,parent.sourceId,draft.version,randomUUID());
  const styleName='TEST 独立复版自己的品名';
  const client=await db.connect();
  let child:Awaited<ReturnType<typeof createIndependentDevelopmentRevision>>;
  try{
   await client.query('BEGIN');
   await client.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   child=await createIndependentDevelopmentRevision(client,designer,parent.sourceId,DevelopmentRevisionSchema.parse({
    basedOnRound:1,origin:'客户新增要求',customerComment:'TEST 改复版品名',internalProblem:'',explanation:'TEST 复版核价',
    categories:['尺寸'],affectedNodes:['纸样'],outputKind:'整件样板',
    document:{...published.document,workbenchSheet:{...original.workbenchSheet,styleName}},
   }));
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  await forms.publish(designer,child.sourceId,1,randomUUID());
  const resource={kind:'source' as const,id:child.sourceId},quote=await quotes.readSnapshot(designer,resource);
  const assigned=quote;
  const tab=await h.open(ie.actorId,1366,{},'/ui/ie-processing?directory=unified&kind=processing_quote&search='+encodeURIComponent(prefix));
  try{
   const directory=h.base+'/api/digital-production/quotations/ie-directory?kind=processing_quote&search=';
   const page=await tab.page.request.get(directory+encodeURIComponent(prefix));
   expect(await page.json()).toMatchObject({total:2,items:expect.arrayContaining([
    expect.objectContaining({objectId:assigned.quoteId,resourceId:child.sourceId,styleName}),
    expect.objectContaining({resourceId:parent.sourceId,styleName:'TEST 父单建单品名'})])});
   expect(await (await tab.page.request.get(directory+encodeURIComponent(styleName))).json()).toMatchObject({total:0});
   await tab.page.getByRole('cell',{name:styleName,exact:true}).waitFor();
   expect(await tab.page.getByRole('row').filter({hasText:styleName}).getByText('TEST 父单建单品名',{exact:true}).count()).toBe(0);
  }finally{await tab.close();}
 });
 const expectFrozenCost=async(page:Page,amount:string)=>{
   const detail=page.getByRole('region',{name:'成本明细',exact:true});
   await detail.waitFor();
   expect(await detail.locator('td[data-name="单件成本"] b').allTextContents()).toEqual([amount]);
   expect(await detail.locator('strong').textContent()).toBe('¥ '+amount);
   expect(await detail.textContent()).toContain('1 / 1 项齐全');
  };
 it('R05C reads the frozen costs of pre-workbench confirmations with no designer progress',async()=>{
  const designer=h.f.people['sample-designer']!,worker=h.f.people['pattern-room-worker']!,quotes=new DigitalQuotationService(h.db,true);
  const resource={kind:'source' as const,id:randomUUID()},rowId=randomUUID();
  // Historical policy is set on creation. No edits to immutable order rules.
  await h.db.query(`INSERT INTO digital_production_sources(source_id,created_by,development_type,design_style_no,customer_code,workbench_commercial_policy)
    VALUES($1,$2,'头版',$3,'PD',NULL)`,[resource.id,designer.actorId,'TEST-ORIGINAL-'+randomUUID()]);
  const quoteVersions:number[]=[];
  for(let index=0;index<2;index++){
   const old=await quotes.read(designer,resource),document:BudgetDocument={fabricType:'针织',productCategory:index?'TEST-QUOTE-NEW':'TEST-QUOTE-OLD',monthSeries:'',date:beijingCalendarDate(new Date()),currency:'人民币',freight:'0',cm:'0',salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',rows:[{rowId,section:'主料',category:'面料',name:index?'TEST-NEW-MATERIAL':'TEST-OLD-MATERIAL',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:index?'12':'10'}],imageAttachmentIds:[]};
   const saved=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:old.version,document,assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
   const filled=await quotationHistory(h.db).prior(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'});
   const confirmed=await quotes.confirm(designer,resource,{expectedVersion:filled.version,customerCode:'PD',customerConfirmedTotal:index?'40':'30',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:index?'TEST CONFIRM NEW':'TEST CONFIRM OLD',confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());quoteVersions.push(confirmed.version);
  }
  const quoteId=(await quotes.read(designer,resource)).quoteId!;
  const tab=await h.open(designer.actorId,1165,{},'/');
  try{
   for(const [v,cost] of [[quoteVersions[0]!, '10.00'],[quoteVersions[1]!, '12.00']] as const){
    const saved=await quotes.originalVersion(designer,resource,quoteId,v);
    expect(saved.designerStatus).toBeUndefined();
    expect(quotationCostRows(saved)).toEqual({frozen:true,complete:new Set([rowId])});
    expect(quotationCostRows({...saved,fullCost:false})).toBeNull();
    expect(quotationCostRows({...saved,status:'draft'})).toEqual({frozen:false,complete:new Set()});
    await tab.page.goto(h.base+'/ui/digital-production?'+new URLSearchParams({quotationSource:resource.id,quoteId,quoteVersion:String(v)}));
    await expectFrozenCost(tab.page,cost);
   }
   expect(h.requests.filter(row=>row.session===tab.session&&!['GET','HEAD','OPTIONS'].includes(row.method)&&row.path.includes('/quotation'))).toEqual([]);
  }finally{await tab.close();}
 },testExecutionConfig.correctnessTimeoutMs);
 it('opens exact saved quotation, budget and instruction originals through the real authorized App without writes or latest substitution',async()=>{
  const f=h.f,designer=f.people['sample-designer']!,merch=f.people.merchandiser!,worker=f.people['pattern-room-worker']!,identity=new DigitalProductionIdentityService(h.db,true),quotes=new DigitalQuotationService(h.db,true),budgets=new DigitalBudgetService(h.db,true),instructions=new ProductionInstructionService(h.db,true);
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:'TEST-ORIGINAL-COMMERCIAL-'+randomUUID(),orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,lines:[{formalPoNo:'TEST-ORIGINAL-PO',color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}]}),randomUUID());
  const id=order.productionOrderId,resource={kind:'order' as const,id},rowId=randomUUID();
  const qImages=[await f.image(designer),await f.image(designer)],iImages=[await f.image(merch),await f.image(merch)],quoteVersions:number[]=[],budgetVersions:number[]=[],instructionVersions:number[]=[];
  for(let index=0;index<2;index++){
   const old=await quotes.read(designer,resource),document:BudgetDocument={fabricType:'针织',productCategory:index?'TEST-QUOTE-NEW':'TEST-QUOTE-OLD',monthSeries:'',date:beijingCalendarDate(new Date()),currency:'人民币',freight:'0',cm:'0',salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',rows:[{rowId,section:'主料',category:'面料',name:index?'TEST-NEW-MATERIAL':'TEST-OLD-MATERIAL',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:index?'12':'10'}],imageAttachmentIds:[]};
   const saved=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:old.version,document,assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
   const filled=await quotationHistory(h.db).prior(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'});
   const confirmed=await quotes.confirm(designer,resource,{expectedVersion:filled.version,customerCode:'PD',customerConfirmedTotal:index?'40':'30',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:index?'TEST CONFIRM NEW':'TEST CONFIRM OLD',workbenchPricing:{field:'customerUnitPrice',value:index?'40':'30'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());quoteVersions.push(confirmed.version);
   let budget=await budgets.read(merch,id);if(index)budget=await budgets.adoptQuotation(merch,id,{expectedVersion:budget.version,sourceQuoteVersion:confirmed.version},randomUUID());
   const budgetDocument={...budget.document!,productCategory:index?'TEST-BUDGET-NEW':'TEST-BUDGET-OLD',date:beijingCalendarDate(new Date()),imageAttachmentIds:[qImages[index]!]};
   budget=await budgets.save(designer,id,{expectedVersion:budget.version,document:budgetDocument},randomUUID());budget=await budgets.publish(merch,id,budget.version,randomUUID(),confirmed.version);budgetVersions.push(budget.version);

  }
  // Real additional confirmations put both chosen originals off page one.
  // The selector must search the complete authorized history, not just 15 rows.
  for(let index=0;index<15;index++){
   const current=await quotes.read(designer,resource),saved=await quotationHistory(h.db).seed(designer,resource,{expectedVersion:current.version,document:{...current.document!,productCategory:'TEST-LATER-'+index},assignments:current.assignments});
   await quotes.confirm(designer,resource,{expectedVersion:saved.version,customerCode:'PD',customerConfirmedTotal:'40',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST LATER '+index,workbenchPricing:{field:'customerUnitPrice',value:'40'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  }
  const instructionOrder=await f.bulkReady('无',undefined,1,f.sourcing,{stopBeforeCompletion:true}),instructionId=instructionOrder.id;
  for(let index=0;index<2;index++){
   const prior=await instructions.read(merch,instructionId),doc={...prior.document,styleName:index?'TEST-INSTRUCTION-NEW':'TEST-INSTRUCTION-OLD',images:[{attachmentId:iImages[index]!,kind:'款图' as const,description:index?'TEST NEW IMAGE':'TEST OLD IMAGE'}]};
   const draft=await instructions.save(merch,instructionId,{expectedVersion:prior.version,orderVersion:prior.currentOrderVersion,sourceRound:prior.sourceRound,document:doc},randomUUID());
   const readiness=await new ProductionReadinessService(h.db).read(merch,{kind:'order',id:instructionId});
   const published=await instructions.publish(merch,instructionId,{expectedVersion:draft.version,orderVersion:draft.currentOrderVersion,expectedReadinessRevision:readiness.revision},randomUUID());instructionVersions.push(published.version);
  }
  const quoteId=(await quotes.read(designer,resource)).quoteId!,before=(await h.db.query(`WITH saved AS (SELECT 'budget' AS kind,to_jsonb(v) AS value FROM digital_budget_versions v WHERE production_order_id=$1 UNION ALL SELECT 'instruction',to_jsonb(v) FROM digital_instruction_versions v WHERE production_order_id=$3 UNION ALL SELECT 'quotation',to_jsonb(v) FROM digital_quotation_versions v WHERE quote_id=$2) SELECT * FROM saved ORDER BY kind,value->>'version'`,[id,quoteId,instructionId])).rows;
  expect(await quotes.originalVersions(designer,resource,1,'')).toMatchObject({total:17,items:expect.any(Array)});
  expect((await quotes.originalVersions(designer,resource,1,'')).items).toHaveLength(15);
  expect(await quotes.originalVersions(designer,resource,2,'')).toMatchObject({total:17,items:[{version:quoteVersions[1]},{version:quoteVersions[0]}]});
  expect(await quotes.originalVersions(designer,resource,1,'已确认版本 '+quoteVersions[0])).toMatchObject({total:1,items:[{version:quoteVersions[0]}]});
  expect(await budgets.originalVersions(merch,id,2,'')).toMatchObject({total:2,items:[]});
  expect(await instructions.originalVersions(merch,instructionId,1,'已发布版本 '+instructionVersions[0])).toMatchObject({total:1,items:[{version:instructionVersions[0]}]});
  const originalOrder=(await instructions.originalVersion(merch,instructionId,instructionVersions[0]!)).order;
  const currentOrder=await identity.read(merch,instructionId);
  await new DigitalProductionIdentityService(h.db,true,f.sourcing).correctNumbers(merch,instructionId,currentOrder.lines[0]!.lineId,{expectedVersion:currentOrder.version,formalPoNo:'TEST-CURRENT-ALIAS'},randomUUID());
  expect((await instructions.read(merch,instructionId,undefined,instructionVersions[0]!)).order.lines[0]!.poNumber).toBe('TEST-CURRENT-ALIAS');
  expect((await instructions.originalVersion(merch,instructionId,instructionVersions[0]!)).order).toEqual(originalOrder);
  const tab=await h.open(merch.actorId,1165,{},'/');
  // Playwright routes redirected requests only at their initial URL. Fetch the
  // real authorized 302, then replace only its external object-storage hop.
  await tab.context.route('**/original-versions/*/attachments/*',async route=>{
   const response=await route.fetch({maxRedirects:0});if(response.status()!==302){await route.fulfill({response});return;}
   const target=new URL(response.headers().location!);expect(target.origin).toBe('https://private.example.test');
   const key=decodeURIComponent(target.pathname.slice(1)),bytes=f.storage.objectBytes.get(key);
   expect(f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===key)).toBe(true);expect(bytes).toBeDefined();
   await route.fulfill({status:200,contentType:f.storage.objects.get(key)!.mimeType,body:Buffer.from(bytes!)});
  });
  const path=(kind:string,version:number)=>'/ui/digital-production?'+new URLSearchParams(kind==='quotation'?{quotationOrder:id,quoteId,quoteVersion:String(version)}:{[kind]:kind==='instruction'?instructionId:id,[kind+'Version']:String(version),originalDocument:kind});
  try{
   for(const [kind,versions,imageIds,field,expected] of [['budget',budgetVersions,qImages,'#budget-productCategory','TEST-BUDGET-OLD'],['instruction',instructionVersions,iImages,'#instruction-styleName','TEST-INSTRUCTION-OLD'],['quotation',quoteVersions,qImages,'#quote-confirmed-basis','TEST CONFIRM OLD']] as const){
    await tab.page.goto(h.base+path(kind,versions[0]!));const reader=tab.page.getByRole('region',{name:'完整原单只读查看',exact:true});await reader.waitFor();await expect.poll(()=>tab.page.locator(field).textContent()).toContain(expected);
    if(kind!=='quotation'){const image=reader.locator(`img[src*="/original-versions/${versions[0]}/attachments/${imageIds[0]}"]`).first();
     // Wait for the original authorized image response before leaving the version.
     // A failed decode must fail the test, as must a zero-width or substituted image.
     await image.evaluate(element=>(element as HTMLImageElement).decode());
     expect(await image.evaluate(element=>(element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
     expect(await reader.locator(`img[src*="${imageIds[1]}"]`).count()).toBe(0);}
    else{await expect.poll(()=>tab.page.locator('#quote-confirmed-basis').textContent()).toContain('30');expect(await tab.page.getByText('TEST-OLD-MATERIAL',{exact:true}).count()).toBeGreaterThan(0);}
    if(kind==='quotation')await expectFrozenCost(tab.page,'10.00');
    expect(await reader.locator('input[type=file]').count()).toBe(0);
    for(const name of ['保存预算','最终发布','保存草稿','发布制单','确认报价'])expect(await reader.getByRole('button',{name,exact:true}).count()).toBe(0);
    const entityId=kind==='instruction'?instructionId:id,suffix=kind==='quotation'?`?quoteId=${quoteId}`:'',api=`${h.base}/api/digital-production/orders/${entityId}/${kind}/original-versions/${versions[0]}`;
    if(kind!=='quotation'){const denied=await tab.page.request.get(`${api}/attachments/${imageIds[1]}${suffix}`);expect([403,404]).toContain(denied.status());}expect((await tab.page.request.get(`${h.base}/api/digital-production/orders/${entityId}/${kind}/original-versions/999999${suffix}`)).status()).toBe(404);
    await tab.page.getByRole('button',{name:'切换单据',exact:true}).click();const chooser=tab.page.getByRole('dialog',{name:'切换单据',exact:true});await chooser.waitFor();
    if(kind==='quotation')await chooser.getByLabel('搜索原单与版本',{exact:true}).fill('已确认版本 '+versions[1]);
    const label={budget:'成本预算表',instruction:'大货制单',quotation:'客户报价'}[kind]+` · ${kind==='quotation'?'已确认':'已发布'}版本 ${versions[1]}`;
    await chooser.getByRole('button',{name:label,exact:true}).click();await chooser.waitFor({state:'hidden'});await expect.poll(()=>tab.page.locator(field).textContent()).toContain(expected.replace('OLD','NEW'));
    if(kind==='quotation')await expectFrozenCost(tab.page,'12.00');
    await tab.page.goBack();await expect.poll(()=>tab.page.locator(field).textContent()).toContain(expected);
   }
   const writes=h.requests.filter(row=>row.session===tab.session&&!['GET','HEAD','OPTIONS'].includes(row.method)&&new RegExp(`/digital-production/orders/(${id}|${instructionId})/(budget|instruction|quotation)`).test(row.path));expect(writes).toEqual([]);
   expect((await h.db.query(`WITH saved AS (SELECT 'budget' AS kind,to_jsonb(v) AS value FROM digital_budget_versions v WHERE production_order_id=$1 UNION ALL SELECT 'instruction',to_jsonb(v) FROM digital_instruction_versions v WHERE production_order_id=$3 UNION ALL SELECT 'quotation',to_jsonb(v) FROM digital_quotation_versions v WHERE quote_id=$2) SELECT * FROM saved ORDER BY kind,value->>'version'`,[id,quoteId,instructionId])).rows).toEqual(before);
   await expect(budgets.originalVersion(f.people['worker-b']!,id,budgetVersions[0]!)).rejects.toMatchObject({statusCode:404});
   await expect(instructions.read(f.people['worker-b']!,instructionId)).rejects.toMatchObject({statusCode:403});
   await expect(instructions.originalVersion(f.people['worker-b']!,instructionId,instructionVersions[0]!)).rejects.toMatchObject({statusCode:403});
   await expect(quotes.originalVersion(f.people['worker-b']!,resource,quoteId,quoteVersions[0]!)).rejects.toMatchObject({statusCode:404});
  }finally{await tab.close();}
 },testExecutionConfig.correctnessTimeoutMs);
 it('explains a current published unit mismatch on only the authorized material row without adopting or rounding its quantity',async()=>{
  const designer=h.f.people['sample-designer']!,worker=h.f.people['pattern-room-worker']!,manager=h.f.people['production-management']!;
  const forms=new DigitalDevelopmentService(h.db,true),quotes=new DigitalQuotationService(h.db,true),technical=new DevelopmentTechnicalService(h.db,true);
  const source=await new DigitalProductionIdentityService(h.db,true).createSource(designer,{developmentType:'头版',designStyleNo:'TEST-UNIT-MISMATCH-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},path='/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId;
  const materialId=randomUUID(),otherId=randomUUID(),draft=initialDevelopmentDocument();
  draft.quantity=1;draft.sizes=['M'];draft.sampleSize='M';draft.sizeQuantities=[1];draft.measurements=[{name:'胸围',values:['50']}];
  const main={...draft.materials[0]!,materialId,category:'主布' as const,fabricType:'梭织' as const,label:'主布',name:'TEST冲突主料',supplier:'TEST',specification:'40支',width:'150',weight:'200',composition:'棉',color:'黑',requiredThisRound:true,available:true,pricingUnit:'米',unitPrice:'20'};
  const trimId=randomUUID(),trim={materialId:trimId,unit:'米',consumption:'1'};
  draft.materials=[main,{...main,materialId:trimId,category:'配布',fabricType:'梭织' as const,label:'配布',name:'TEST匹配配布'},
   {...main,materialId:otherId,category:'辅料',label:'辅料',name:'TEST匹配辅料',unitPrice:'19.75',quantityUnit:'米',designerUsage:'1'}];
  draft.files=[{attachmentId:await h.f.image(designer),kind:'款图'}];
  const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse(draft)},randomUUID());
  await forms.publish(designer,source.sourceId,saved.version,randomUUID());
  const publish=await forms.read(designer,source.sourceId);
  const blank=await quotes.read(designer,resource);expect(blank.rows.find(row=>row.rowId===materialId)?.technicalConsumptionIssue).toBeUndefined();
  expect(blank.workbenchReadiness).toMatchObject({canConfirm:false,reasons:expect.arrayContaining(['待正式纸样技术成果','待IE加工价'])});
  const noPaper=await h.open(designer.actorId,1165,{},path);
  try{
   await noPaper.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
   expect(await noPaper.page.locator('#quote-cost-reference').innerText()).toContain('待正式纸样技术成果');
   expect(await noPaper.page.getByRole('button',{name:'客户确认报价',exact:true}).isDisabled()).toBe(true);
  }finally{await noPaper.close();}
  const initial=await publishedTechnicalFixture(h.db,h.f.root,source.sourceId,publish.document!,publish.version,worker.actorId);
  const artifact=(await technical.read(h.f.root,source.sourceId)).artifacts.find(row=>row.artifactSetId===initial?.artifactSetId&&row.version===initial?.version)!;
  const write=(version:number,consumptionRows:typeof artifact.body.consumptionRows)=>technical.saveArtifact(h.f.root,source.sourceId,{taskId:artifact.taskId,expectedDocumentVersion:publish.version,expectedVersion:version,scopeRef:'整款',action:'publish',body:{...artifact.body,consumptionRows}},randomUUID());
  const mismatch=await write(artifact.version,[{materialId,unit:'码',consumption:'1.5'},trim]);
  const current=await quotes.read(designer,resource);
  expect(current.rows.find(row=>row.rowId===materialId)).toMatchObject({unit:'米',unitPrice:'20',consumption:'',consumptionSource:null,technicalConsumptionIssue:'unit_mismatch'});
  expect(current.rows.find(row=>row.rowId===trimId)).toMatchObject({unit:'米',unitPrice:'20',consumption:'1',consumptionSource:{kind:'technical_artifact'}});
  expect(current.rows.find(row=>row.rowId===otherId)).toMatchObject({unit:'米',unitPrice:'19.75',consumption:'1',consumptionSource:{kind:'designer_usage'}});
  expect(current.rows.filter(row=>row.technicalConsumptionIssue).map(row=>row.rowId)).toEqual([materialId]);
  expect(current.designerStatus).toMatchObject({state:'needs_information',completed:2,rows:expect.arrayContaining([
   {rowId:materialId,state:'needs_information'},{rowId:trimId,state:'complete'},{rowId:otherId,state:'complete'},
  ])});
  const designerTab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&development='+source.sourceId);
  try{
   const area=designerTab.page.getByRole('region',{name:'对客户报价表',exact:true});
   await area.locator(':scope > summary').click();
   await area.getByRole('row').filter({hasText:'TEST冲突主料'}).getByText('缺资料',{exact:true}).waitFor();
   await area.getByRole('row').filter({hasText:'TEST匹配辅料'}).getByText('已填有效',{exact:true}).waitFor();
   await area.getByText(/已完成 2\//).waitFor();
  }finally{await designerTab.close();}

  expect(current).not.toHaveProperty('technicalConsumptionOptions');
  const neutral=await quotes.read(manager,resource);expect(neutral.rows).toHaveLength(current.rows.length);
  expect(neutral.rows.every(row=>row.technicalConsumptionIssue===undefined)).toBe(true);expect(neutral).not.toHaveProperty('technicalConsumptionOptions');
  expect(current).toMatchObject({complete:false,confirmedVersion:null,budget:{state:'waiting_formal_order'}});
  const tab=await h.open(designer.actorId,1165,{},path),hint='已发布技术用量单位与本行计价单位不符，请核对。';
  try{
   await tab.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
   const mainRow=tab.page.getByRole('row').filter({hasText:'TEST冲突主料'}),otherRow=tab.page.getByRole('row').filter({hasText:'TEST匹配辅料'});
   await mainRow.getByText(hint,{exact:true}).waitFor();expect(await mainRow.innerText()).toContain('缺资料');
   expect(await otherRow.getByText(hint,{exact:true}).count()).toBe(0);
   expect(await tab.page.getByRole('button',{name:'客户确认报价',exact:true}).isDisabled()).toBe(true);
   expect(await otherRow.innerText()).toContain('19.75');
   expect(await tab.page.locator('#quote-cost-reference').innerText()).toContain('成本资料待补齐');
   await write(mismatch.version,[trim]);
   await tab.page.getByRole('button',{name:'重新读取报价',exact:true}).click();
   await mainRow.waitFor();await expect.poll(()=>mainRow.getByText(hint,{exact:true}).count()).toBe(0);
   expect((await quotes.read(designer,resource)).rows.find(row=>row.rowId===materialId)).toMatchObject({consumption:'',unitPrice:'20',consumptionSource:null});
  }finally{await tab.close();}
 });
 it('unlocks only the confirmed order in the original merchandiser budget after two tabs and a lost confirmation receipt',async()=>{
  const designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,ie=h.f.people.ie!;
  const identity=new DigitalProductionIdentityService(h.db,true),quotes=new DigitalQuotationService(h.db,true);
  const style='TEST-BUDGET-A-'+randomUUID(),source=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const forms=new DigitalDevelopmentService(h.db,true);
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',template:'上衣',returnDate:null,quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],materials:[],files:[{attachmentId:await h.f.image(designer),kind:'款图'}]})},randomUUID());
  await forms.publish(designer,source.sourceId,draft.version,randomUUID());
  const createOrder=(name:string)=>identity.createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:name==='A'?style:'TEST-BUDGET-B-'+randomUUID(),
   orderDate:beijingCalendarDate(new Date()),
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}],
  }),randomUUID(),name==='A'?source.sourceId:undefined);
  const order=await createOrder('A'),sibling=await createOrder('B'),id=order.productionOrderId,other=sibling.productionOrderId;
  expect(order.primaryMerchandiserId).toBe(merch.actorId);
  expect(sibling.primaryMerchandiserId).toBe(merch.actorId);
  const resource={kind:'source' as const,id:source.sourceId},sheet=await quotes.read(designer,resource);
  const row=sheet.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
  const quote=await quotes.saveIePrice(ie,resource,row.rowId,{expectedVersion:sheet.version,unitPrice:'10'},randomUUID());
  const document:BudgetDocument={fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',freight:'0',cm:'0',
   rows:[{rowId:randomUUID(),section:'主料',category:'',name:'TEST 面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'10'}],
   salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',imageAttachmentIds:[]};
  const quotePage='/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId;
  const budgetApi=(orderId:string)=>`${h.base}/api/digital-production/orders/${orderId}/budget`;
  const confirmationUrl=`${h.base}/api/digital-production/sources/${source.sourceId}/quotation/confirm`;
  const confirmationButton='客户确认报价';
  const operator=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  const first=await h.open(designer.actorId,1165,{},quotePage);
  const second=await first.context.newPage();
  let releaseFirst!:()=>void;
  const held=new Promise<void>(resolve=>{releaseFirst=resolve;});
  try{
   expect(await operator.page.getByRole('button',{name:confirmationButton,exact:true}).count()).toBe(0);
   const assertLocked=async(page:Page,orderId:string)=>{
    await page.getByRole('region',{name:'客户报价对照',exact:true}).getByText('等待客户确认报价与正式下单，不能发布预算',{exact:false}).waitFor();
    expect(await page.getByRole('button',{name:'保存预算',exact:true}).count()).toBe(0);
    expect(await page.getByRole('button',{name:'最终发布',exact:true}).count()).toBe(0);
    expect(await page.locator('input[type=file]').count()).toBe(0);
    const result=await page.request.get(budgetApi(orderId));
    expect(result.status()).toBe(200);
    expect(await result.json()).toMatchObject({productionOrderId:orderId,version:0,document:null,canEdit:false,canPublish:false});
    expect((await page.request.put(budgetApi(orderId),{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:0,document}})).status()).toBe(409);
    const publish=await page.request.post(budgetApi(orderId)+'/publish',{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:1}});
    expect(publish.status()).toBe(409);
    expect(await publish.json()).toMatchObject({error:{code:'BUDGET_CONFLICT'}});
    expect((await page.request.get(budgetApi(orderId)+'/upload-limits')).status()).toBe(403);
   };
   await assertLocked(operator.page,id);
   const fillConfirmation=async(page:Page)=>{
    await page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
    await page.getByLabel('不含税价（元/件）',{exact:true}).fill('20');
    expect(await page.getByLabel('不含税价对客',{exact:true}).isChecked()).toBe(true);
    await page.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
    await page.getByLabel('确认依据',{exact:true}).fill('TEST客户确认单件20元');
   };
   await second.goto(h.base+quotePage);
   await fillConfirmation(first.page);
   await fillConfirmation(second);
   const attempts:Array<{key:string|undefined;body:string|null}>=[];
   let committedStatus:number|undefined;
   await first.page.route(confirmationUrl,async route=>{
    attempts.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});
    if(attempts.length>1)return route.continue();
    committedStatus=(await route.fetch()).status();
    await held;
    return route.abort('failed');
   });
   const submit=first.page.getByRole('button',{name:confirmationButton,exact:true});
   await submit.evaluate((button:HTMLButtonElement)=>{button.click();button.click();});
   await expect.poll(()=>committedStatus).toBe(200);
   expect(attempts).toHaveLength(1);
   const [collision]=await Promise.all([
    second.waitForResponse(confirmationUrl),
    second.getByRole('button',{name:confirmationButton,exact:true}).click(),
   ]);
   expect(collision.status()).toBe(409);
   expect(collision.request().headers()['idempotency-key']).not.toBe(attempts[0]!.key);
   releaseFirst();
   const recover=first.page.getByRole('button',{name:'使用原内容核对报价提交',exact:true});
   await recover.waitFor();
   const [receipt]=await Promise.all([first.page.waitForResponse(confirmationUrl),recover.click()]);
   expect(receipt.status()).toBe(200);
   await recover.waitFor({state:'hidden'});
   expect(attempts).toHaveLength(2);
   expect(attempts[0]?.key).toBeTruthy();
   expect(attempts[1]).toEqual(attempts[0]);
   expect((await h.db.query('SELECT version FROM digital_quotation_versions WHERE quote_id=$1',[quote.quoteId])).rows)
    .toEqual([{version:quote.version}]);
   expect((await h.db.query('SELECT production_order_id,created_budget_version FROM digital_budget_quote_conversions WHERE production_order_id=ANY($1::uuid[])',[[id,other]])).rows)
    .toEqual([{production_order_id:id,created_budget_version:1}]);

   await operator.page.reload();
   await operator.page.getByRole('button',{name:'保存预算',exact:true}).waitFor();
   await operator.page.getByRole('textbox',{name:'产品类别',exact:true}).fill('TEST 跟单编辑本单');
   const [saved]=await Promise.all([
    operator.page.waitForResponse(response=>response.url()===budgetApi(id)&&response.request().method()==='PUT'),
    operator.page.getByRole('button',{name:'保存预算',exact:true}).click(),
   ]);
   expect(saved.status()).toBe(200);
   expect(await saved.json()).toMatchObject({productionOrderId:id,version:2,canEdit:true,document:{productCategory:'TEST 跟单编辑本单'}});
   await operator.page.goto(h.base+`/ui/digital-production?budget=${other}`);
   await assertLocked(operator.page,other);
   expect((await h.db.query('SELECT production_order_id,version FROM digital_budget_documents WHERE production_order_id=ANY($1::uuid[])',[[id,other]])).rows)
    .toEqual([{production_order_id:id,version:2}]);
  }finally{
   releaseFirst();
   await first.context.close();
   await operator.context.close();
  }
 });
 it('edits original source prices, reads the paper result and direct IE price, freezes confirmation and rejects revoked session',async()=>{
  const designer=h.f.people['sample-designer']!,worker=h.f.people['pattern-room-worker']!,ie=h.f.people['ie']!;
  const source=await new DigitalProductionIdentityService(h.db,true).createSource(designer,{developmentType:'头版',designStyleNo:'TEST-PR03-UI-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const forms=new DigitalDevelopmentService(h.db,true),quotes=new DigitalQuotationService(h.db,true),materialId=randomUUID();
  const doc=DevelopmentDocumentSchema.parse({quotationMode:'automatic_v1',documentFormatVersion:2,template:'上衣',quantity:1,sizeQuantities:[],sampleSize:'',orderDate:null,returnDate:null,unit:'cm',sizes:[],measurements:[],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'TEST原App自动报价',craft:'无',washing:'免洗',materials:[{materialId,category:'主布',fabricType:'梭织' as const,label:'主布',name:'TEST棉布',supplier:'TEST',width:'150',weight:'200',composition:'棉',consumption:'',color:'黑',specification:'TEST40支',quantity:'1',requiredThisRound:true,available:true,expectedDate:null,pricingUnit:'米',unitPrice:'19'}],files:[]});
  await forms.save(designer,source.sourceId,{expectedVersion:0,document:doc},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId};
  const d=await h.open(designer.actorId,1165,{},'/ui/digital-production?development='+source.sourceId);
  try{
   await d.page.getByRole('button',{name:'保存开发资料草稿',exact:true}).waitFor();
   await d.page.getByRole('button',{name:'面辅料',exact:true}).click();
   await d.page.getByText('技术详情',{exact:true}).click();
   await d.page.getByLabel('主布材料单价',{exact:true}).fill('20');
   const saveDraft=d.page.getByRole('button',{name:'保存开发资料草稿',exact:true});
   // Earlier original-order cases can leave real read-only notices for this
   // signed role. Close only an actual overlay via the normal user action.
   const notice=d.page.getByRole('region',{name:'站内提醒'}).filter({hasText:'此消息仅供知悉。'});
   const draftResponse=d.page.waitForResponse(response=>response.request().method()==='PUT'&&
     new URL(response.url()).pathname.endsWith('/sources/'+source.sourceId+'/development'));
   for(let closed=0;;closed++){
    try{await saveDraft.click({timeout:2500});break;}
    catch(error){
     if(closed>=8||!String(error).includes('digital-notification-toast')||!await notice.isVisible())throw error;
     const [ack]=await Promise.all([d.page.waitForResponse(response=>/\/notifications\/[^/]+\/acknowledge$/.test(new URL(response.url()).pathname)),
      notice.getByRole('button',{name:'我知道了',exact:true}).click()]);
     expect(ack.status()).toBe(200);
    }
   }
   const savedDraft=await draftResponse;
   expect(savedDraft.status(),await savedDraft.text()).toBe(200);
   await expect.poll(async()=>(await forms.read(designer,source.sourceId)).version).toBe(2);
   const edited=await forms.read(designer,source.sourceId);
   const publication=await forms.save(designer,source.sourceId,{expectedVersion:edited.version,
    document:DevelopmentDocumentSchema.parse({...edited.document,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
     measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await h.f.image(designer),kind:'款图'}]})},randomUUID());
   await forms.publish(designer,source.sourceId,publication.version,randomUUID());
   const workbenchPath='/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId;
   await d.page.goto(h.base+workbenchPath);
   const customerArea=d.page.getByRole('region',{name:'对客户报价表',exact:true});
   await customerArea.getByRole('heading',{name:'对客户报价表',exact:true}).waitFor();
   await customerArea.locator(':scope > summary').click();
   await customerArea.locator('.quotation-editor').getByText('客户当前确认版：尚未确认',{exact:true}).waitFor();
   expect(await customerArea.locator('#quote-own-fields').count()).toBe(0);
   const original=await quotes.read(designer,resource);
   expect(original.rows.find(row=>row.rowId===materialId)).toMatchObject({unitPrice:'20',canEditPrice:false});
   const refused=await d.page.request.post(h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation/rows/'+materialId,{
    headers:{'idempotency-key':randomUUID()},data:{expectedVersion:original.version,unitPrice:'22',pricingUnit:'码'}});
   expect(refused.status()).toBe(404);
   expect((await quotes.read(designer,resource)).version).toBe(original.version);
   const statusPanel = customerArea.locator('[aria-label="当前报价状态"]');
   expect(await customerArea.getByRole('columnheader',{name:'技术用量负责人',exact:true}).count()).toBe(0);
   expect(await customerArea.getByRole('link',{name:'打开本单预算',exact:true}).count()).toBe(0);
   expect(await customerArea.getByLabel('TEST棉布用量负责人',{exact:true}).count()).toBe(0);
   expect(await customerArea.getByLabel('IE加工单价价格负责人',{exact:true}).count()).toBe(0);
   expect(await d.page.locator('a[href*="ui/digital-quotation"]').count()).toBe(0);
   expect(original.assignments.every(a=>a.priceAssigneeId===null)).toBe(true);
   expect(await d.page.getByRole('button',{name:'添加主料',exact:true}).count()).toBe(0);
   expect(await d.page.getByRole('button',{name:'客户确认报价',exact:true}).isDisabled()).toBe(true);
   expect(await d.page.locator('.quotation-editor').innerText()).not.toContain('[object Object]');
   expect(await d.page.locator('.quotation-editor').innerText()).not.toContain('sheet.status');
   const line=original.rows.find(row=>row.assignment.priceRole==='ie_reviewer')!;
   const i=await h.open(ie.actorId,1165,{},'/ui/ie-processing?page=1&state=all&kind=source&id='+source.sourceId+'&quoteId='+original.quoteId+'&rowId='+line.rowId);
   try{
    await i.page.getByRole('textbox',{name:'加工单价',exact:true}).fill('10');
    await i.page.getByRole('button',{name:'保存加工单价',exact:true}).click();
    await i.page.getByText(/本行报价已保存/).waitFor();
    expect((await quotes.read(designer,resource)).complete).toBe(false);
    const previewRead=h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation/workbench-pricing';
    await d.page.getByRole('button',{name:'重新读取报价',exact:true}).click();
    await expect.poll(()=>d.page.locator('#quote-cost-reference').innerText()).toContain('成本资料待补齐');
    const form=await forms.read(designer,source.sourceId),technical=new DevelopmentTechnicalService(h.db,true);
    const initial=await publishedTechnicalFixture(h.db,h.f.root,source.sourceId,form.document!,form.version,worker.actorId);
    const published=(await technical.read(worker,source.sourceId)).artifacts.find(record=>record.artifactSetId===initial?.artifactSetId&&record.version===initial?.version)!;
    await technical.saveArtifact(worker,source.sourceId,{taskId:published.taskId,expectedDocumentVersion:form.version,
     expectedVersion:published.version,scopeRef:'整款',action:'publish',
     body:{...published.body,consumptionRows:[{materialId,unit:'米',consumption:'1.5'}]}},randomUUID());
    await d.page.getByRole('button',{name:'重新读取报价',exact:true}).click();
    expect(await d.page.getByRole('button',{name:'客户确认报价',exact:true}).isDisabled()).toBe(true);
    await expect.poll(()=>d.page.locator('#quote-cost-reference').innerText()).toContain('¥ 40.00');
    await statusPanel.getByText('待客户确认',{exact:true}).waitFor();
    const liveUrl=h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation';
    const readSheet=async(page=d.page,query='')=>{
     const response=await page.request.get(liveUrl+query);
     expect(response.status(),await response.text()).toBe(200);
     return response.json();
    };
    const current=await readSheet();
    expect(current.designerStatus).toMatchObject({resource,quoteId:current.quoteId,version:current.version,state:'awaiting_customer_confirmation',applicable:2,completed:2});
    expect(await readSheet(i.page)).not.toHaveProperty('designerStatus');
    expect((await readSheet(i.page)).rows.every((row:{priceBasis?:unknown})=>row.priceBasis===undefined)).toBe(true);
    const materialBasis=customerArea.getByRole('row').filter({hasText:'TEST棉布'}).getByText('查看依据',{exact:true});
    await materialBasis.click();
    await customerArea.getByText(/用量：已采用技术成果 v/).waitFor();
    await customerArea.getByText(/价格：开发资料 v/).waitFor();
    const paperReader=await h.open(worker.actorId,1165,{},'/ui/digital-production');
    try{expect(await readSheet(paperReader.page)).not.toHaveProperty('confirmedPricing');}finally{await paperReader.context.close();}
    const rate=d.page.getByLabel('报价倍率（%）',{exact:true}),price=d.page.getByLabel('不含税价（元/件）',{exact:true});
    const tax=d.page.getByLabel('税率（%）'),gross=d.page.getByLabel('含税价（元/件）',{exact:true});
    await rate.fill('125');
    expect(await price.inputValue()).toBe('50.00');
    expect(await tax.inputValue()).toBe('');
    await tax.fill('13');
    expect(await gross.inputValue()).toBe('56.50');
    await gross.fill('58.76');
    expect(await price.inputValue()).toBe('52.00');
    expect(await rate.inputValue()).toBe('130');
    await tax.fill('');
    expect(await gross.inputValue()).toBe('58.76');
    expect(await price.inputValue()).toBe('');
    await tax.fill('13');
    await price.fill('49.123456');
    expect(await d.page.getByRole('button',{name:'保存草稿',exact:true}).isDisabled()).toBe(true);
    await price.fill('49.12');
    expect(await rate.inputValue()).toBe('122.8');
    expect(await gross.inputValue()).toBe('55.51');
    expect(await price.inputValue()).toBe('49.12');
    expect(await d.page.getByLabel('不含税价对客',{exact:true}).isChecked()).toBe(true);
    expect(await d.page.getByLabel('客户确认金额',{exact:true}).count()).toBe(0);
    expect((await i.page.request.get(previewRead)).status()).toBe(404);
    const served=await d.page.request.get(previewRead);
    expect(served.status()).toBe(200);
    expect(served.headers()['cache-control']).toBe('no-store');
    expect((await quotes.read(designer,resource)).confirmedVersion).toBeNull();
    const preview=await served.json();
    expect(preview).toMatchObject({unitCost:'40',saved:null,confirmation:'joint_release_ready'});
    const panel=d.page.locator('#quote-cost-reference');
    await d.page.route(previewRead,async route=>{
     if(route.request().method()!=='PUT'){await route.continue();return;}
     const actual=await route.fetch({maxRedirects:0});
     expect(actual.status()).toBe(200);
     await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_COMMITTED_RECEIPT_LOST',message:'TEST 已保存，回执未送达'}})});
    },{times:1});
    const [lostSave]=await Promise.all([d.page.waitForResponse(response=>response.url()===previewRead&&response.request().method()==='PUT'),
     panel.getByRole('button',{name:'保存草稿',exact:true}).click()]);
    expect(lostSave.status()).toBe(503);
    const pricingKey=lostSave.request().headers()['idempotency-key']!;
    const pricing={expectedVersion:preview.version,input:{field:'customerUnitPrice' as const,value:'49.12',tax:{rate:'13',basis:'excludes_tax' as const}},record:{confirmedAt:'',evidenceNote:''}};
    expect(pricingKey).toBeTruthy();
    const receiptDialog=d.page.getByRole('dialog',{name:'提交结果待确认',exact:true});
    await receiptDialog.getByRole('button',{name:'知道了',exact:true}).click();
    expect((await (await d.page.request.get(previewRead)).json()).saved).toMatchObject({version:preview.version,input:pricing.input});
    expect(await panel.getByRole('button',{name:'保存草稿',exact:true}).isDisabled()).toBe(true);
    const [savePrice]=await Promise.all([d.page.waitForResponse(response=>response.url()===previewRead&&response.request().method()==='PUT'),
     panel.getByRole('button',{name:'核对原报价测算保存结果',exact:true}).click()]);
    expect(savePrice.status()).toBe(200);
    expect(savePrice.request().headers()['idempotency-key']).toBe(pricingKey);
    expect(lostSave.request().postDataJSON()).toEqual(pricing);
    expect(savePrice.request().postDataJSON()).toEqual(pricing);
    expect(await savePrice.json()).toMatchObject({resource,quoteId:preview.quoteId,version:preview.version,commandReceipt:{action:'workbench-pricing-draft',appliedVersion:preview.version}});
    await panel.getByText('已保存报价测算，尚未记录客户确认。',{exact:true}).waitFor();
    await quotes.saveWorkbenchPricingDraft(designer,resource,pricing,pricingKey);
    await d.page.reload();
    await customerArea.locator(':scope > summary').click();
    await panel.getByText('测算不等于客户确认',{exact:false}).waitFor();
    await price.focus();
    expect(await price.inputValue()).toBe('49.12');
    expect(await d.page.getByLabel('客户确认金额',{exact:true}).count()).toBe(0);
    expect((await quotes.read(designer,resource)).confirmedVersion).toBeNull();
    for(const width of [1165,390]){
     await d.page.setViewportSize({width,height:960});
     expect(await panel.evaluate(node=>{
      const bounds=node.getBoundingClientRect();
      const fields=node.querySelector('.quotation-workbench-price-fields')!;
      const following=fields.nextElementSibling!;
      const separated=following.getBoundingClientRect().top-fields.getBoundingClientRect().bottom>=4;
      return separated&&node.scrollWidth<=node.clientWidth+1&&Array.from(node.querySelectorAll('input')).every(input=>{
       const position=input.getBoundingClientRect();
       return position.width>0&&position.left>=bounds.left-1&&position.right<=bounds.right+1&&(input.inputMode!=='decimal'||getComputedStyle(input).borderTopWidth==='0px');
      });
     })).toBe(true);
     await panel.screenshot({path:join(h.evidence,`r4-pricing-${width}.png`)});
    }
    await d.page.setViewportSize({width:1165,height:960});
    await d.page.getByLabel('不含税价（元/件）',{exact:true}).fill('42');
    expect(await price.inputValue()).toBe('42');
    await d.page.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
    await d.page.getByLabel('确认依据',{exact:true}).fill('TEST真实确认42，成本40不是客户售价');
    const confirmationPath=`${h.base}/api/digital-production/sources/${source.sourceId}/quotation/confirm`;
    const attempts:Array<{key:string|undefined;body:string|null}>=[];
    let committedStatus:number|undefined;
    await d.page.route(confirmationPath,async route=>{
     const request=route.request();
     attempts.push({key:request.headers()['idempotency-key'],body:request.postData()});
     if(attempts.length>1)return route.continue();
     committedStatus=(await route.fetch()).status();
     return route.abort('failed');
    });
    try{
     await d.page.getByRole('button',{name:'客户确认报价',exact:true}).click();
     const recover=d.page.getByRole('button',{name:'使用原内容核对报价提交',exact:true});
     await recover.waitFor();
     expect(committedStatus).toBe(200);
     expect((await quotes.read(designer,resource)).confirmedVersion).not.toBeNull();
     await expect.poll(()=>d.page.getByLabel('不含税价（元/件）',{exact:true}).inputValue()).toBe('42.00');
     const [receipt]=await Promise.all([d.page.waitForResponse(confirmationPath),recover.click()]);
     expect(receipt.ok()).toBe(true);
     await recover.waitFor({state:'hidden'});
     expect(attempts).toHaveLength(2);
     expect(attempts[0]?.key).toBeTruthy();
     expect(attempts[1]).toEqual(attempts[0]);
    }finally{await d.page.unroute(confirmationPath);}
    const confirmed=await quotes.read(designer,resource),frozen=confirmed.confirmedVersion!;
    expect(confirmed.versions).toEqual([frozen]);
    const confirmedBasis=customerArea.locator('#quote-confirmed-basis');
    const designerName=(await h.db.query('SELECT display_name FROM app_users WHERE id=$1',[designer.actorId])).rows[0].display_name;
    await confirmedBasis.getByText(`确认登记人：${designerName}`,{exact:false}).waitFor();
    expect(await confirmedBasis.innerText()).toContain(new Date(confirmed.confirmation!.confirmedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}));
    expect(await confirmedBasis.innerText()).toContain('TEST真实确认42，成本40不是客户售价');
    expect(await customerArea.locator('.qp-form').count()).toBe(1);
    expect(await customerArea.locator('#quote-own-fields').count()).toBe(0);
    expect(await customerArea.getByText(/客户确认时采用的报价|客户确认依据/).count()).toBe(0);
    await statusPanel.getByText('客户已确认',{exact:true}).waitFor();
    const amountPanel=customerArea.locator('#quote-cost-reference');
    const frozenFields=amountPanel.locator('.quotation-workbench-price-fields');
    expect(await frozenFields.locator('strong').allTextContents()).toEqual(['¥ 40.00','105%','13%','¥ 2.00']);
    expect(await frozenFields.locator('.qp-profit').innerText()).toContain('成本利润率 5.0%');
    expect(await frozenFields.locator('[data-selected=true]').innerText()).toContain('42.00');
    await confirmedBasis.screenshot({path:join(h.evidence,'quote-receipt-net.png')});
    expect(await readSheet()).toMatchObject({designerStatus:{state:'confirmed',version:frozen,confirmedVersion:frozen},
     confirmedPricing:{quoteVersion:frozen,cost:'40',customerUnitPrice:'42',multiplierPercent:'105'}});
    expect(await customerArea.getByRole('link',{name:'打开本单预算',exact:true}).count()).toBe(0);
    expect(new URL(d.page.url()).searchParams.get('development')).toBe(source.sourceId);
    expect(confirmed).toMatchObject({productionOrderId:null,budget:{state:'waiting_formal_order'}});
    expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[source.sourceId])).rowCount).toBe(0);
    expect(h.requests.filter(request=>request.session===d.session&&request.method==='POST'
     &&request.path===`/api/digital-production/sources/${source.sourceId}/confirm`)).toEqual([]);
    await expect(quotes.saveIePrice(designer,resource,materialId,{expectedVersion:frozen,unitPrice:'22'},randomUUID())).rejects.toMatchObject({statusCode:403});
    expect((await quotes.read(designer,resource)).version).toBe(frozen);
    const ieId=confirmed.rows.find(row=>row.name==='IE加工单价')!.rowId;
    await quotes.saveIePrice(ie,resource,ieId,{expectedVersion:frozen,unitPrice:'13'},randomUUID());
    await d.page.getByRole('button',{name:'重新读取报价',exact:true}).click();
    await expect.poll(async()=>(await quotes.read(designer,resource)).status).toBe('draft');
    expect((await quotes.read(designer,resource,undefined,frozen)).document!.rows.find(r=>r.rowId===materialId)!.unitPrice).toBe('20');
    const reopened=await readSheet();
    expect(reopened.designerStatus).toMatchObject({resource,version:reopened.version,confirmedVersion:frozen});
    expect(reopened.designerStatus.state).not.toBe('confirmed');
    expect(reopened.confirmedPricing).toBeNull();
    expect(await readSheet(d.page,'?version='+frozen)).toMatchObject({version:frozen,designerStatus:{state:'confirmed'},
     confirmedPricing:{quoteVersion:frozen,cost:'40',customerUnitPrice:'42',multiplierPercent:'105'}});

    const oldSheet=d.page.locator('.quotation-editor');
    await expect.poll(()=>oldSheet.innerText()).toContain('报价草稿');
    const historyURL=h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation?version='+frozen;
    let releaseHistory!:()=>void;
    const holdHistory=new Promise<void>(resolve=>{releaseHistory=resolve;});
    let historyRequests=0;
    await d.page.route(historyURL,async route=>{
     historyRequests++;
     await holdHistory;
     await route.continue();
    });
    try{
     await d.page.getByLabel('查看报价版本',{exact:true}).selectOption(String(frozen));
     await d.page.getByRole('status').filter({hasText:'读取中，请稍候'}).waitFor();
     expect(historyRequests).toBe(1);
     expect(await oldSheet.innerText()).toContain('报价草稿');
     expect(await oldSheet.locator('button:enabled').filter({hasText:/^(保存报价|保存草稿|客户已确认|修改报价|保存本行负责字段)$/}).count()).toBe(0);
     releaseHistory();
     await expect.poll(()=>oldSheet.innerText()).toContain('客户已确认');
     await d.page.getByRole('status').filter({hasText:'读取中，请稍候'}).waitFor({state:'hidden'});
     expect((await quotes.read(designer,resource)).status).toBe('draft');
    }finally{
     releaseHistory();
     await d.page.unroute(historyURL);
    }
    await d.page.getByLabel('查看报价版本',{exact:true}).selectOption('');
    await expect.poll(()=>oldSheet.innerText()).toContain('报价草稿');
    const primary=h.f.people.merchandiser!;
    const convert=await d.page.request.post(`${h.base}/api/digital-production/sources/${source.sourceId}/confirm`,{
     headers:{'idempotency-key':randomUUID()},data:DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
      designStyleNo:confirmed.designStyleNo,orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:primary.actorId,
      lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}]}),
    });
    expect(convert.status(),await convert.text()).toBe(200);
    const orderId=(await convert.json()).productionOrderId;
    const follow=await h.open(primary.actorId,1165,{},`/ui/digital-production?budget=${orderId}`);
    try{
     const response=await follow.page.request.get(`${h.base}/api/digital-production/orders/${orderId}/budget`);
     expect(response.status()).toBe(200);
     expect(await response.json()).toMatchObject({productionOrderId:orderId,canEdit:true,version:1,
      comparison:{quoteId:confirmed.quoteId,quoteVersion:frozen,baseline:(await quotes.read(designer,resource,undefined,frozen)).document,confirmation:{customerConfirmedTotal:'42'}}});
     expect((await h.db.query('SELECT quote_id,quote_version FROM digital_budget_quote_conversions WHERE production_order_id=$1',[orderId])).rows)
      .toEqual([{quote_id:confirmed.quoteId,quote_version:frozen}]);
    }finally{await follow.close();}
    // Same normal authority and original confirmation entry. A true zero
    // internal cost still supports a direct customer price, not a multiplier.
    const beforeZero=await quotes.read(designer,resource);
    const ieRow=beforeZero.rows.find(row=>row.name==='IE加工单价')!;
    const zeroFabric=await quotationHistory(h.db).prior(h.f.root,resource,materialId,{expectedVersion:beforeZero.version,unitPrice:'0'});
    await expect(quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:zeroFabric.version,unitPrice:'0'},randomUUID())).rejects.toThrow('必须大于 0');
    await expect(quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:zeroFabric.version,unitPrice:'1.234'},randomUUID())).rejects.toThrow('最多两位小数');
    // A legacy IE zero remains readable. Only seed in this isolated fixture, after checking new writes are refused.
    await h.db.query(`UPDATE digital_quotation_documents SET document=$2 WHERE quote_id=$1`,[confirmed.quoteId,
     JSON.stringify({...zeroFabric.document,rows:zeroFabric.document!.rows.map(r=>r.rowId===ieRow.rowId?{...r,unitPrice:'0'}:r)})]);
    await quotes.refreshBasis(designer,resource,confirmed.quoteId!,randomUUID());
    const zeroCost=await quotes.read(designer,resource);
    await d.page.reload();
    await customerArea.locator(':scope > summary').click();
    const zeroInput=d.page.getByLabel('不含税价（元/件）',{exact:true});
    expect(await zeroInput.inputValue()).toBe('');
    expect(await tax.inputValue()).toBe('13');
    expect(await d.page.getByLabel('确认依据',{exact:true}).inputValue()).toBe('');
    await zeroInput.focus();await zeroInput.fill('7.5');
    expect(await zeroInput.inputValue()).toBe('7.5');
    await d.page.getByText('成本为零，报价倍率无法计算。',{exact:true}).waitFor();
    await d.page.getByLabel('客户确认时间',{exact:true}).fill('2026-10-21T09:00');
    await d.page.getByLabel('确认依据',{exact:true}).fill('TEST 成本真实为零，客户另明确确认 7.5');
    const zeroResponse=d.page.waitForResponse(response=>response.url()===confirmationPath&&response.request().method()==='POST');
    await d.page.getByRole('button',{name:'客户确认报价',exact:true}).click();
    const zeroReceipt=await zeroResponse;expect(zeroReceipt.status(),await zeroReceipt.text()).toBe(200);
    const actualZero=(await h.db.query('SELECT workbench_pricing FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2',[confirmed.quoteId,zeroCost.version])).rows[0]!.workbench_pricing;
    const zeroSnapshot={quoteVersion:zeroCost.version,status:'zero_cost',cost:'0',customerUnitPrice:'7.5',multiplierPercent:null,exactMultiplierPercent:null};
    expect(actualZero).toMatchObject(zeroSnapshot);
    expect(await readSheet()).toMatchObject({version:zeroCost.version,confirmedPricing:zeroSnapshot});
    expect(await readSheet(d.page,'?version='+zeroCost.version)).toMatchObject({version:zeroCost.version,confirmedPricing:zeroSnapshot});
    await expect.poll(()=>frozenFields.locator('strong').allTextContents()).toEqual(['¥ 0.00','—','13%','¥ 7.50']);
    expect(await frozenFields.locator('.qp-profit').innerText()).toContain('成本利润率 —');
    await expect.poll(()=>frozenFields.locator('[data-selected=true]').innerText()).toContain('7.50');
    expect(await confirmedBasis.innerText()).toContain('TEST 成本真实为零，客户另明确确认 7.5');
    expect(await readSheet(d.page,'?version='+frozen)).toMatchObject({version:frozen,
     confirmedPricing:{quoteVersion:frozen,status:'calculated',cost:'40',customerUnitPrice:'42',multiplierPercent:'105'}});
    const modify=d.page.getByRole('button',{name:'修改报价',exact:true});
    await modify.click();await price.fill('60');
    await d.page.getByRole('button',{name:'取消修改'}).click();
    expect((await readSheet()).version).toBe(zeroCost.version);
    await modify.click();await tax.fill('13');await gross.fill('56.50');
    await d.page.getByLabel('确认依据',{exact:true}).fill('TEST 客户重新确认含税 56.50 元');
    await d.page.getByRole('button',{name:'保存草稿',exact:true}).click();
    await expect.poll(async()=> (await readSheet()).version).toBe(zeroCost.version+1);
    expect((await readSheet()).confirmedVersion).toBe(zeroCost.version);
    await expect.poll(()=>gross.inputValue()).toBe('56.50');
    await d.page.getByRole('button',{name:'客户确认报价',exact:true}).click();
    await modify.waitFor();
    expect(await readSheet()).toMatchObject({confirmedVersion:zeroCost.version+1,confirmedPricing:{customerUnitPrice:'50',grossUnitPrice:'56.50'},
     confirmation:{netUnitPrice:'50',customerConfirmedTotal:'56.50',taxBasis:'includes_tax'}});
    for(const width of [1165,390]){
     await d.page.setViewportSize({width,height:920});
     expect(await customerArea.locator('.qp-form').count()).toBe(1);
     expect(await confirmedBasis.locator('.qp-card').allTextContents()).toEqual(['不含税价¥ 50.00/ 件','含税价✓ 对客¥ 56.50/ 件']);
     expect(await confirmedBasis.innerText()).toContain('13%');
     expect(await confirmedBasis.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
     await confirmedBasis.screenshot({path:join(h.evidence,'quote-receipt-'+width+'.png')});
    }
    await d.page.setViewportSize({width:1165,height:920});
    await modify.click();await price.fill('52');
    await d.page.getByLabel('确认依据',{exact:true}).fill('TEST 最新不含税 52 元');
    await d.page.getByRole('button',{name:'客户确认报价',exact:true}).click();
    await modify.waitFor();
    expect(await readSheet()).toMatchObject({confirmedVersion:zeroCost.version+2,confirmedPricing:{customerUnitPrice:'52',grossUnitPrice:'58.76'}});
    await d.page.getByLabel('查看报价版本',{exact:true}).selectOption(String(zeroCost.version));
    await expect.poll(()=>frozenFields.locator('strong').allTextContents()).toEqual(['¥ 0.00','—','13%','¥ 7.50']);
    expect(await frozenFields.locator('.qp-profit').innerText()).toContain('成本利润率 —');
    await expect.poll(()=>frozenFields.locator('[data-selected=true]').innerText()).toContain('7.50');
    expect(await confirmedBasis.innerText()).toContain('TEST 成本真实为零，客户另明确确认 7.5');
    expect(await modify.count()).toBe(0);
    expect(await customerArea.locator('.qp-unit,#quote-own-fields').count()).toBe(0);
    await d.page.screenshot({path:join(h.evidence,'designer-1165.png'),fullPage:true});
    await i.page.screenshot({path:join(h.evidence,'ie-1165.png'),fullPage:true});
    // Same authenticated session after native role revocation, not a Lab role switch.
    const assignment=(await h.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='ie_reviewer' AND revoked_at IS NULL",[ie.actorId])).rows[0];
    await h.f.access.assignRole(h.admin,{userId:ie.actorId,roleCode:'finance_read',reason:'TEST retain login after quote-role revocation'});
    await h.f.access.revokeRole(h.admin,assignment.assignment_id,'TEST PR03 live quotation revocation');
    const result=await i.page.request.get(h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation');
    expect([403,404]).toContain(result.status());
   }finally{await i.context.close();}
   expect(h.errors).toEqual([]);
  }catch(error){
   // This last screenshot is failure diagnostics only. It must not hide the
   // original assertion or stop the browser context from closing.
   await d.page.screenshot({path:join(h.evidence,'last-page.png'),timeout:3000}).catch(()=>{
    console.warn('Quotation failure screenshot unavailable; preserving the original test error.');
   });
   throw error;
  }finally{await d.context.close();}
 });
 it('supplements a published material unit in the original row, recovers the original lost receipt and rechecks same-session authority',async()=>{
  const designer=h.f.people['sample-designer']!,forms=new DigitalDevelopmentService(h.db,true),quotes=new DigitalQuotationService(h.db,true);
  const source=await new DigitalProductionIdentityService(h.db,true).createSource(designer,{developmentType:'头版',designStyleNo:'TEST-UNIT-UI-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const doc=initialDevelopmentDocument(),materialId=randomUUID();doc.quantity=1;doc.materials=[{...doc.materials[0]!,materialId,category:'主布',fabricType:'梭织' as const,label:'主布',name:'TEST单位棉布',supplier:'TEST',specification:'40支',width:'150',weight:'200',composition:'棉',color:'黑',requiredThisRound:true,available:true,pricingUnit:'',unitPrice:'20'}];doc.files=[{attachmentId:await h.f.image(designer),kind:'款图'}];
  const trimId=randomUUID(),otherId=randomUUID();
  doc.materials.push({...doc.materials[0]!,materialId:trimId,category:'配布',fabricType:'梭织' as const,label:'配布',name:'TEST配布',pricingUnit:'米',unitPrice:'9.8'},
   {...doc.materials[0]!,materialId:otherId,category:'辅料',label:'辅料',name:'TEST纽扣',pricingUnit:'粒',unitPrice:'0.35'});
  const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse(doc)},randomUUID());await forms.publish(designer,source.sourceId,saved.version,randomUUID());
  const before=await forms.read(designer,source.sourceId),resource={kind:'source' as const,id:source.sourceId},path='/ui/digital-production?workspace=designer&section=workspace&area=customer&development='+source.sourceId;
  const current=await quotes.read(designer,resource);
  // Pre-upgrade automatic rows named the designer as price assignee. Preserve
  // that stored shape and synchronise its hash via the normal assembly command.
  const legacy=current.assignments.map(a=>a.priceRole==='sample_designer'?{...a,priceAssigneeId:designer.actorId}:a);
  await h.db.query('UPDATE digital_quotation_documents SET assignments=$2 WHERE quote_id=$1',[current.quoteId,JSON.stringify(legacy)]);
  await quotes.refreshBasis(designer,resource,current.quoteId!,randomUUID());
  const locked=await quotes.read(designer,resource);
  expect(locked.assignments).toEqual(legacy);
  for(const [id,price] of [[materialId,'20'],[trimId,'9.8'],[otherId,'0.35']] as const){
   expect(locked.rows.find(r=>r.rowId===id)).toMatchObject({canEditPrice:false,unitPrice:price});
   await expect(quotes.saveIePrice(designer,resource,id,{expectedVersion:locked.version,unitPrice:'0'},randomUUID())).rejects.toMatchObject({statusCode:403});
  }
  expect((await quotes.read(designer,resource)).version).toBe(locked.version);
  const d=await h.open(designer.actorId,1165,{},path);let lost=true;const writes:Array<{key:string|undefined;body:unknown}>=[];
  await d.context.route('**/api/digital-production/sources/'+source.sourceId+'/quotation/pricing-unit/'+materialId,async route=>{
   const request=route.request();if(request.method()!=='POST')return route.continue();writes.push({key:request.headers()['idempotency-key'],body:request.postDataJSON()});
   if(lost){lost=false;expect((await route.fetch()).status()).toBe(200);return route.abort('failed');}return route.continue();
  });
  try{
   await d.page.getByRole('region',{name:'对客户报价表',exact:true}).locator(':scope > summary').click();
   await d.page.getByRole('row').filter({hasText:'TEST单位棉布'}).getByText('查看依据').click();
   await d.page.locator('details.qp-unit').filter({has:d.page.getByLabel('TEST单位棉布计价单位',{exact:true})}).locator('summary').click();
   expect(await d.page.locator('#quote-own-fields').count()).toBe(0);
   await d.page.getByLabel('TEST单位棉布计价单位',{exact:true}).fill('米');
   const own=d.page.locator('.quotation-row-input').filter({has:d.page.getByLabel('TEST单位棉布计价单位',{exact:true})});await own.getByRole('button',{name:'保存计价单位',exact:true}).click();
   await d.page.getByRole('button',{name:'使用原内容核对报价提交',exact:true}).waitFor();const committed=await quotes.read(designer,resource);expect(committed.rows.find(row=>row.rowId===materialId)).toMatchObject({unit:'米',unitPrice:'20',consumption:''});
   await d.page.getByRole('button',{name:'使用原内容核对报价提交',exact:true}).click();await expect.poll(()=>d.page.getByRole('button',{name:'使用原内容核对报价提交',exact:true}).count()).toBe(0);
   expect(writes).toHaveLength(2);expect(writes[1]).toEqual(writes[0]);expect((await quotes.read(designer,resource)).version).toBe(committed.version);
   expect((await forms.read(designer,source.sourceId)).document).toEqual(before.document);expect((await forms.read(designer,source.sourceId)).version).toBe(before.version);
   await d.page.screenshot({path:join(h.evidence,'material-unit-1165.png'),fullPage:true});await d.page.setViewportSize({width:390,height:844});await d.page.screenshot({path:join(h.evidence,'material-unit-390.png'),fullPage:true});
   const assignment=(await h.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='sample_designer' AND revoked_at IS NULL",[designer.actorId])).rows[0];
   await h.f.access.assignRole(h.admin,{userId:designer.actorId,roleCode:'finance_read',reason:'TEST keep same authenticated login after designer revocation'});await h.f.access.revokeRole(h.admin,assignment.assignment_id,'TEST deny commercial unit write after revocation');
   const denied=await d.page.request.post(h.base+'/api/digital-production/sources/'+source.sourceId+'/quotation/pricing-unit/'+materialId,{headers:{'idempotency-key':writes[0]!.key!},data:writes[0]!.body});expect([403,404]).toContain(denied.status());
   expect((await quotes.read(h.f.root,resource)).version).toBe(committed.version);
  }finally{await d.context.close();}
 });


 async function exerciseB3FrozenSourcing(scenario:'independent-requote'|'unadopted-draft'){
  // Earlier quote tests intentionally revoke the shared designer and IE.
  // These two B3 scenarios start with separately authenticated real roles.
  const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'budget-sourcing-b3-'+randomUUID()),
   quotationBrowserOptions);
  const {f,db}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
  const merch=f.people.merchandiser!,ie=f.people.ie!,root=f.root;
  configureTimelineAdoption(db,'fixed_v2');
  try{
   const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
   const craft=await new SpecialCraftLibraryService(db).save(root,{id:null,expectedVersion:0,definition:{name:'TEST B3 烫钻',enabled:true,development:standard,bulk:standard}},randomUUID());
   const quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true),execution=new DevelopmentExecutionService(db,true);
   const todobooks=new TodoProjectionService(new TodoService(db)),approver=await bindFixtureCraftApprover(f);
   const accept=acceptNativeCraftSample(execution,designer,clerk);
   const [{sourceId}]=await exerciseDevelopmentSlaNative(db,todobooks,root,worker.actorId,undefined,[['特殊工艺','免洗']],{
    fixedCraftSteps:[{craftKind:'special',sequence:1,specialCraft:craft}],automaticQuotation:true,quotationAuthor:designer,publishedConsumption:'1.5',
    async submitRoute(event){
     if(event.kind==='development_printing'){
      const resource={kind:'source' as const,id:event.sourceId},offered=await quotes.read(worker,resource);
      const row=offered.rows.find(item=>item.name===craft.definition.name)!;
      await approveFixtureCraftPrice(quotes,worker,approver,resource,row.rowId,'3');
     }
     return accept(event);
    },
   });
   const source={kind:'source' as const,id:sourceId!};
   const full=await quotes.read(root,source),ieRow=full.rows.find(row=>row.name==='IE加工单价')!;
   const assigned=full;
   const priced=await quotes.saveIePrice(ie,source,ieRow.rowId,{expectedVersion:assigned.version,unitPrice:'5'},randomUUID());
   await quotes.confirm(designer,source,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'50',
    amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',
    sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST B3 customer and adopted craft basis',
    workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
   const design=await new DigitalDevelopmentService(db,true).read(designer,source.id),today=beijingCalendarDate(new Date()),delivery=minimumInitialCustomerDate();
   const order=await new DigitalProductionIdentityService(db,true).createOrder(root,DigitalOrderCreateSchema.parse({customerCode:'PD',
    designStyleNo:design.designStyleNo,productGroup:'男装',orderDate:today,primaryMerchandiserId:merch.actorId,
    lines:[{formalPoNo:design.designStyleNo+'-B3',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:6}]}]}),randomUUID(),source.id);
   const id=order.productionOrderId,original=await budgets.read(merch,id);
   expect(original.outsourcingIeBasis?.unitPrice).toBe('5');
   expect(original.document?.rows.some(row=>row.name===craft.definition.name&&row.unitPrice==='3')).toBe(true);
   const filled=await budgets.save(merch,id,{expectedVersion:original.version,document:{...original.document!,fabricType:'针织',
    productCategory:'上衣',date:today,outsourcingScope:'成衣加工',imageAttachmentIds:[await f.image(merch)]}},randomUUID());
   const frozen=await budgets.publish(merch,id,filled.version,randomUUID(),priced.version);
   const budgetPath='/ui/digital-production?budget='+id,tab=await h.open(merch.actorId,1165,{},budgetPath),rootTab=await h.open(root.actorId,1165,{},budgetPath);
   try{
    const page=tab.page,linkName='核实预算并进入外发申请',budgetUrl=h.base+`/api/digital-production/orders/${id}/budget`,prepUrl=budgetUrl+'/prepare-sourcing';
    const action=()=>page.getByRole('link',{name:linkName,exact:true});
    if(scenario==='unadopted-draft'){
     const craftRow=(await quotes.read(worker,source)).rows.find(row=>row.name===craft.definition.name)!;
     const detail=await quotes.readSecondaryCraft(worker,source,craftRow.rowId);
     const draft=await quotes.writeSecondaryCraft(worker,source,craftRow.rowId,'draft',{expectedVersion:detail.version,
      mode:'in_house',supplierId:null,unitPrice:'4',unit:'件',applicableQuantity:null,note:'TEST draft is never adopted',attachmentIds:[]},randomUUID());
     expect(draft).toMatchObject({state:'draft',version:detail.version+1});
     expect((await db.query('SELECT count(*)::int AS count FROM digital_development_craft_reworks WHERE source_id=$1',[source.id])).rows[0]?.count).toBe(0);
     await page.reload();
     expect(await (await page.request.get(budgetUrl)).json()).toMatchObject({document:frozen.document,canSubmitSourcing:true});
     const fresh=await quotes.read(designer,source);
     expect(fresh.craftApprovalState).toBe('waiting');
     expect(fresh.confirmedVersion).toBe(priced.version);
    }
    const [prefilled]=await Promise.all([page.waitForResponse(r=>r.url()===prepUrl&&r.request().method()==='POST'),action().click()]);
    expect(prefilled.status(),await prefilled.text()).toBe(200);
    const data=await prefilled.json() as BudgetSourcingPreparation;
    const payload=CreateSourcingCaseSchema.parse({gender:data.gender,styleName:data.styleName,deliveryDate:delivery,
     estimatedCutPieceSendDate:today,daxingUnitPrice:data.daxingUnitPrice,attachmentIds:data.images.map(image=>image.attachmentId),
     lineItems:data.lineItems.map(({lineId,styleNo,alternateStyleNo,color,quantity})=>({lineId,...(styleNo?{styleNo}:{}),alternateStyleNo,color,quantity,factoryDeliveryDate:delivery})),
     digitalBudget:{productionOrderId:id,budgetVersion:data.budgetVersion,orderVersion:data.orderVersion}});
    const count=async(table:'digital_budget_image_copies'|'digital_production_child_links')=>(await db.query(`SELECT count(*)::int AS count FROM ${table} WHERE production_order_id=$1`,[id])).rows[0]!.count;
    expect(await count('digital_budget_image_copies')).toBe(1);expect(await count('digital_production_child_links')).toBe(0);
    const createUrl=h.base+'/api/sourcing/cases';
    if(scenario==='independent-requote'){
    const snap=await execution.read(designer,source.id),sample=snap.craftHandling?.find(item=>item.state==='received');
    expect(sample).toBeDefined();
    const hold=await execution.startCraftRework(designer,source.id,{stepId:sample!.stepId,sampleFactId:sample!.sampleFactId,
     expectedDocumentVersion:snap.sheet.version,action:'start',problem:'TEST B3 本道有待重新报价',priceChoice:'requote'},randomUUID()) as {reworkId:string;version:number};
    await page.goto(h.base+budgetPath);
    const blockedSheet=await (await page.request.get(budgetUrl)).json();
    expect(blockedSheet).toMatchObject({status:'published',version:frozen.version,document:frozen.document,canSubmitSourcing:false,
     sourcingBlockedReason:expect.stringContaining(craft.definition.name)});
    await page.getByText(blockedSheet.sourcingBlockedReason,{exact:true}).waitFor();
    expect(await action().count()).toBe(0);
    const deniedPrep=await rootTab.page.request.post(prepUrl,{data:{expectedVersion:frozen.version}});
    expect(deniedPrep.status(),await deniedPrep.text()).toBe(409);
    expect(await deniedPrep.json()).toMatchObject({error:{code:'BUDGET_QUOTE_BASIS_CONFLICT'}});
    expect(await count('digital_budget_image_copies')).toBe(1);
    const denied=await tab.page.request.post(createUrl,{data:payload,headers:{'idempotency-key':randomUUID()}});
    expect(denied.status(),await denied.text()).toBe(409);
    expect(await denied.json()).toMatchObject({error:{code:'BUDGET_QUOTE_BASIS_CONFLICT'}});
    expect(await count('digital_production_child_links')).toBe(0);
    await execution.keepCraftPrice(designer,source.id,hold.reworkId,hold.version,randomUUID());
    await page.reload();await action().waitFor();
    }
    const key=randomUUID(),created=await tab.page.request.post(createUrl,{data:payload,headers:{'idempotency-key':key}});
    expect(created.status(),await created.text()).toBe(201);
    const native=await created.json();
    expect(native).toMatchObject({sourcingCaseId:expect.any(String),status:'pending_management_decision',ieQuote:{adoptedFromBudget:{orderId:id,budgetVersion:frozen.version,quotationRowId:ieRow.rowId}}});
    const replay=await tab.page.request.post(createUrl,{data:payload,headers:{'idempotency-key':key}});
    expect(await replay.json()).toMatchObject({sourcingCaseId:native.sourcingCaseId});
    expect(await count('digital_production_child_links')).toBe(1);
    expect((await budgets.read(merch,id)).document).toEqual(frozen.document);
   }finally{await Promise.all([tab.close(),rootTab.close()]);}
  }finally{configureTimelineAdoption(db,'legacy');await h.writeEvidence();await h.dispose();}
 }
 it('B3 uses the same frozen craft basis in the original budget page, prefill and actual sourcing create',()=>exerciseB3FrozenSourcing('independent-requote'),180000);
 it('B3 still creates one sourcing from the exact frozen approval when an unapplied standalone quote is only a draft',()=>exerciseB3FrozenSourcing('unadopted-draft'),180000);
});

import {readSeriesPlanFacts} from '../../apps/api/src/production-platform/series-plan-facts.js';
import {materialInvestmentTodos} from '../../apps/api/src/production-platform/preparation-todos.js';
import {readCockpitMaterialActions} from '../../apps/api/src/production-platform/cockpit-actionable.js';
import {frozenFabricLines} from '../../apps/api/src/production-platform/warehouse-instruction-demand.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {approvedFixtureCost} from '../helpers/cost-approval-fixture.js';
import {legacyChangedPrice,legacySubmittedCost} from '../helpers/legacy-cost-confirmation.js';
import {budgetRequest} from '../../apps/web/src/digital-budget-panel.js';
import {SourcingService} from '../../apps/api/src/sourcing/sourcing-service.js';
import {taskDocuments} from '../../apps/api/src/production-platform/task-documents.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {DigitalProductionAccessService} from '../../apps/api/src/production-platform/access-service.js';
import {r5RoleFixture} from '../helpers/r5-role-fixture.js';
import {stockLots,stockUsage} from '../../apps/api/src/production-platform/accessory-stock.js';
import {readSeenSourcingOwnerReview} from '../helpers/sourcing-owner-approval-fixture.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {productionReadinessFixture,completeBulkRangeFixture} from '../helpers/production-readiness-fixture.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {hasPriorSourcingRoute} from '../../apps/api/src/production-platform/fixed-order-work.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {AuxiliaryCatalogService} from '../../apps/api/src/access/auxiliary-catalog-service.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {it,expect,describe} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {captureTechnicalEnrollment} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {beijingCalendarDate,DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import type {ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
async function purchaseFixture(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,packs=false){
  const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,paper=f.people['pattern-room-worker']!,merch=f.people.merchandiser!,warehouse=f.people.warehouse!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const service=new ProductionReadinessService(db);
   await prepareRewashSettings(f);
   const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-STOCK-F',supplierName:'TEST 原布厂',supplierType:'fabric',changeReason:'TEST 选商'}));
   const units=packs?{purchase:'包',stock:'粒',usage:'粒',stockPerPurchase:'80'}:{purchase:'个',stock:'个',usage:'个'};
   const price=packs?'28':'0.35';
   const catalog=new AuxiliaryCatalogService(db,new RootAuthority(db,'anchor-test','uat-root'));
   const entry=await catalog.create(f.root,{name:'TEST 滑扣',specification:'12mm',auxiliaryKind:'普通辅料',
    profile:{kind:'辅料',expense:'车缝辅料',color:'白',units,preferred:supplier.supplierId,offers:[{supplierId:supplier.supplierId,version:supplier.version,name:'TEST 原布厂',price,units}]}
   },randomUUID());
   const create=async(pieces=80,split=false)=>{
   const style='TEST-B6-'+randomUUID().slice(0,8);
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const main={materialId:randomUUID(),category:'主布',fabricType:'梭织' as const,label:'主布',supplier:'TEST 原布厂',supplierReference:supplier,name:'TEST 棉',width:'150',weight:'200',composition:'棉',consumption:'',
    color:'黑',specification:'TEST40支',quantity:'',quantityUnit:'米',pricingUnit:'米',unitPrice:'12.8',requiredThisRound:true,available:true,expectedDate:null};
   const extra={...main,fabricType:undefined,materialId:randomUUID(),expectedDate:beijingCalendarDate(new Date()),label:'辅料',category:'辅料',name:'TEST 滑扣',specification:'12mm',color:'白',unitPrice:price,width:'',weight:'',composition:'',
    pricingUnit:units.purchase,quantityUnit:units.purchase,unitBasis:units,designerUsage:split?'4':'1',...(split?{garmentColor:'黑'}:{}),expense:'车缝辅料',auxiliaryKind:'普通辅料',auxiliaryCatalog:{id:entry.id,version:1,usageUnit:units.usage}};
   const lining={...main,materialId:randomUUID(),category:'配布',fabricType:'针织' as const,label:'配布',name:'TEST 配布',garmentColor:'黑',unitPrice:'5'};
   const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quotationMode:'automatic_v1',
    materialUsageSource:'published_pattern',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
    customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,
     primaryMerchandiserId:merch.actorId,salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})},
    measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图'}],
    workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
    materials:split?[main,lining,extra]:[main,extra]});
   const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const resource={kind:'source' as const,id:sourceId};
   const published=await forms.publish(designer,sourceId,draft.version,randomUUID());
   const connection=await db.connect();
   try{
    const event=(await connection.query("SELECT id FROM audit_events WHERE action='digital_source_created' AND entity_id=$1",[sourceId])).rows[0];
    await captureTechnicalEnrollment(connection,designer.actorId,sourceId,event.id);
   }finally{connection.release();}
   const read=()=>quotes.readSnapshot(designer,resource);
   const usage=[{materialId:main.materialId,unit:'米',consumption:'0.84'},...(split?[{materialId:lining.materialId,unit:'米',consumption:'0.2'}]:[])];
   await read();
   await publishedTechnicalFixture(db,f.root,sourceId,doc,published.version,paper.actorId,undefined,undefined,1,usage);
   await forms.convertToPreorder(designer,sourceId,{customerCode:'PD',expectedRound:1,expectedVersion:published.version,materials:doc.materials.filter(x=>x.category!=="辅料")},randomUUID());
   await expect(new DigitalBudgetService(db,true).prepareSourcing(merch,sourceId,1,f.attachments)).rejects.toMatchObject({statusCode:404});
   const before=await read(),ieRow=before.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
   await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:before.version,unitPrice:'15.50',finishingUnitPrice:'1.00'},randomUUID());
   const created=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,
    designStyleNo:style,orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:true},
    lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:'2027-11-30',sizes:[{size:'M',quantity:pieces}]} ,...(split?[{formalPoNo:style+'-2',color:'蓝',customerDeliveryDate:'2027-11-30',sizes:[{size:'M',quantity:60}]}]:[])]}),randomUUID(),sourceId);
   const target={kind:'order' as const,id:created.productionOrderId};
   const pending=await new DigitalBudgetService(db,true).read(merch,target.id);
   expect(pending.canSubmitSourcing).toBe(false);
   expect(pending.reviewId).toBeUndefined();
   const priced=await quotes.read(designer,resource);
   const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
    amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
    sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
    evidenceNote:'TEST B6 核价',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
    confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
   const sent=await quotes.sendCosts(designer,resource,{expectedVersion:confirmed.version,confirmationVersion:confirmed.version,round:1,documentVersion:published.version,previousReview:null},randomUUID());
   const reviewId=sent.costReviews![0]!.id;
   if(!split)await approvedFixtureCost(f,quotes,reviewId);
   else{
    const finance=await h.dedicated('finance_director'),final=await bindFixtureCraftApprover(f);
    const act=async(actor:string,button:string,path:string)=>{
     const tab=await h.open(actor,390,{},'/ui/my-tasks');
     try{
      const task=tab.page.locator('.my-todo-row').filter({hasText:style}).filter({hasText:'成本核价单'});
      await task.waitFor();expect(await task.count()).toBe(1);
      await task.getByText(/成本核价单/).first().click();
      const [response]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith('/'+reviewId+'/'+path)),
       tab.page.getByRole('button',{name:button,exact:true}).click()]);
      expect(response.ok(),await response.text()).toBe(true);
      return await response.json();
     }finally{await tab.close()}
    };
    expect((await act(finance.id,'初审通过','decision')).status).toBe('pending');
    const gate=new DigitalBudgetService(db,true);
    expect((await service.read(merch,target)).purchasePlan?.mode).not.toBe('formal');
    expect((await gate.read(merch,target.id)).canSubmitSourcing).toBe(false);
    await expect(gate.prepareSourcing(merch,target.id,1,f.attachments)).rejects.toMatchObject({statusCode:409});
    expect((await act(final.actorId,'终审通过','final-decision')).status).toBe('approved');
    console.log('finance + owner from original inbox',style,reviewId,target.id);
   }
   if(!packs)await service.assign(f.root,target,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 收货'},randomUUID());
   const state=()=>service.read(merch,target);
   const lineId=(await state()).lines[0]!.lineId;
   const post=(sheet:ProductionReadinessState,n:number,key:string=randomUUID(),at=new Date().toISOString(),mainQuantity=67.2)=>{
    const hand=sheet.facts.find(x=>x.kind==='design_handover')!;
    return service.record(merch,target,{kind:'material_investment',scopeRef:'whole',expectedVersion:sheet.facts.find(x=>x.kind==='material_investment')?.version??0,state:'ready',
     occurredAt:at,note:'TEST 真实采购',quantities:[{materialId:extra.materialId,lineId,name:extra.name,quantity:n,unit:units.purchase},
      {materialId:main.materialId,lineId:null,name:main.name,quantity:mainQuantity,unit:'米'}],
     evidenceIds:[],sourceDocumentVersion:null,recipientId:null,purchaseBasis:sheet.purchasePlan!.basis,investmentAddition:{recordId:hand.recordId,version:hand.version}},key);
   };
   return {sourceId,style,target,lineId,main,lining,extra,state,post,confirmed,resource,documentVersion:published.version};
   };
   type Created=Awaited<ReturnType<typeof create>>;
   const receipt=async(o:Created,n:number,version=0)=>{
    const work=(await service.warehouseReceiptWork(warehouse,o.target)).find(r=>r.materialId===o.extra.materialId)!;
    const body={kind:'accessories_ready' as const,scopeRef:work.scopeRef,materialId:o.extra.materialId,lineId:work.lineId,unit:work.basis.unit,
     supplierId:work.basis.supplierId,investment:work.purchase.original,materialFingerprint:work.basis.adoptedRef,expectedReceiptVersion:version,
     quantity:String(n),occurredAt:new Date().toISOString(),note:'TEST 实收',evidenceIds:[await f.image(warehouse)]};
    const result=await service.recordWarehouseReceiptBatch(warehouse,o.target,body,randomUUID());
    const row=result.history.find(x=>x.warehouseReceipt?.materialId===o.extra.materialId&&x.version===version+1)!;
    return {body,ref:{recordId:row.recordId,version:row.version}};
   };
   return {f,db,designer,ie,paper,merch,warehouse,identity,quotes,service,create,receipt};
}

describe.skipIf(!url)('B6 核价、采购与外发',()=>{
 it('财务核价直接接外发，库存不生成假采购，承包范围按本次选择',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-handoff-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{throughVersion:'0254_accessory_stock',fullApp:true,unifiedIeDirectory:true,sourcingFullDetail:true,sourcingTodos:true,orderTimeFlow:true,merchandiserWorkbench:true,workbenchNumberedCreation:true,accessCatalog:true});
  try{
   console.log('evidence',evidence);
   const {f,db,designer,ie,paper,merch,warehouse,identity,quotes,service,create,receipt}=await purchaseFixture(h);
   // This order is already covered before cutover. No write after the cutover
   // should be necessary to let its primary merchandiser open the application.
   const first=await create();
   await first.post(await first.state(),240);
   await receipt(first,240);
   // Seed the pre-handoff sources before 0255. The original link below must
   // read the migrated publication, not a synthetic row in the new archive.
   const originalImage=await f.image(designer),copy=await f.image(merch),order=first.target.id;
   await db.query("UPDATE attachments SET entity_type='digital_budget',entity_id=$2 WHERE attachment_id=$1",[originalImage,order]);
   const archived={fabricType:'梭织',productCategory:'TEST 切换前原版',monthSeries:'',date:'2026-10-20',
      currency:'人民币',rows:[],freight:'1.25',cm:'2.75',salePrice:'12',outsourcingScope:'TEST车缝',outsourcingUnitPrice:'1',imageAttachmentIds:[originalImage]};
   const totalsV2={main:'0',accessories:'0',processes:'0',cost:'4.00',profit:'8.00',orderCost:'320',pieces:80,rows:[]};
   const history={productCategory:'TEST 旧草稿',rows:[],imageAttachmentIds:[]};
   await db.query("INSERT INTO digital_budget_documents(production_order_id,version,status,document,updated_by) VALUES($1,3,'draft',$2,$3)",[order,history,designer.actorId]);
   await db.query(`INSERT INTO digital_budget_quote_conversions(production_order_id,quote_id,quote_version,created_budget_version)
    SELECT production_order_id,quote_id,confirmed_version,2 FROM digital_quotation_documents WHERE production_order_id=$1`,[order]);
   await db.query(`INSERT INTO digital_budget_versions(production_order_id,version,document,totals,published_by,quote_id,quote_version,budget_comparable_total,confirmed_quote_total)
    SELECT $1,2,$2,$3,$4,q.quote_id,q.confirmed_version,4.00,v.confirmed_quote_total
    FROM digital_quotation_documents q JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
    WHERE q.production_order_id=$1`,[order,archived,totalsV2,designer.actorId]);
   await db.query('INSERT INTO digital_budget_preparations(production_order_id,budget_version) VALUES($1,2)',[order]);
   await db.query('INSERT INTO digital_budget_attachment_bindings(attachment_id,production_order_id,bound_by) VALUES($1,$2,$3)',[originalImage,order,designer.actorId]);
   await db.query('INSERT INTO digital_budget_image_copies VALUES($1,2,$2,$3,$4)',[order,originalImage,merch.actorId,copy]);
   const priorPlan=await first.state();
   const version='0255_cost_handoff';
   const sql=await readFile(new URL('../../apps/api/migrations/'+version+'.sql',import.meta.url),'utf8');
   await db.query(sql);
   await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[version,createHash('sha256').update(sql).digest('hex')]);
   const ownerVersion='0256_cost_owner_review';
   const upgrade=await readFile(new URL('../../apps/api/migrations/'+ownerVersion+'.sql',import.meta.url),'utf8');
   await db.query(upgrade);
   await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[ownerVersion,createHash('sha256').update(upgrade).digest('hex')]);
   const retired=['documents','versions','preparations','quote_conversions','image_copies','attachment_bindings'].map(name=>'digital_budget_'+name);
   const checkTables=async(present:boolean)=>{
    const rows=(await db.query('SELECT name,to_regclass(name) IS NOT NULL AS present FROM unnest($1::text[]) name',[retired])).rows;
    expect(rows).toEqual(retired.map(name=>({name,present})));
   };
   // Complete the real upgrade before exercising the current selection and contract services.
   for(const step of ['0257_accessory_receipt_stock','0258_retire_budget','0259_sourcing_po_terms','0260_factory_tax_contract']){
    const change=await readFile(new URL('../../apps/api/migrations/'+step+'.sql',import.meta.url),'utf8');
    if(step==='0258_retire_budget'){
     const client=await db.connect();
     try{
      await client.query('BEGIN');
      await client.query("UPDATE digital_budget_documents SET document='{}' WHERE production_order_id=$1",[order]);
      await expect(client.query(change)).rejects.toThrow('unaccounted document');
     }finally{await client.query('ROLLBACK');client.release();}
     await checkTables(true);
    }
    await db.query(change);
    await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[step,createHash('sha256').update(change).digest('hex')]);
   }
   await checkTables(false);
   const handoff=new DigitalBudgetService(db,true);
   const records=(await db.query('SELECT * FROM digital_cost_history WHERE production_order_id=$1 ORDER BY version',[order])).rows;
   expect(records).toMatchObject([{version:2,document:archived,original:{totals:totalsV2}},{version:3,document:history,published_at:null}]);
   expect((await db.query('SELECT kind,original FROM digital_cost_history_sources WHERE production_order_id=$1 ORDER BY kind',[order])).rows)
    .toMatchObject([{kind:'attachment',original:{attachment_id:originalImage}},{kind:'conversion',original:{created_budget_version:2}},
     {kind:'copy',original:{source_attachment_id:originalImage,attachment_id:copy}},{kind:'preparation',original:{budget_version:2}}]);
   await expect(db.query('DELETE FROM digital_cost_history_sources WHERE production_order_id=$1',[order])).rejects.toMatchObject({code:'55000'});
   await db.query('UPDATE attachments SET status=status WHERE attachment_id=$1',[originalImage]);
   expect(await handoff.canDownloadOriginal(merch,order,2,originalImage)).toBe(true);
   expect(await handoff.canDownloadOriginal(merch,order,2,copy)).toBe(false);
   await expect(handoff.originalVersion(warehouse,order,2)).rejects.toMatchObject({statusCode:404});
   const currentHandoff=await handoff.read(merch,first.target.id);
   expect(currentHandoff,currentHandoff.sourcingBlockedReason).toMatchObject({canSubmitSourcing:true,version:1,canEdit:false});
   expect((await first.state()).purchasePlan!.rows).toEqual(priorPlan.purchasePlan!.rows);
   expect((await db.query("SELECT task_id FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='sourcing_preparation'",[first.target.id])).rows).toEqual([]);
   const existing=await h.open(merch.actorId,1200,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+first.style);
   try{
     const {page}=existing;page.setDefaultTimeout(15000);
     await page.getByRole('button',{name:'查订单'}).click();
     const originalOrder=page.getByRole('link',{name:'打开订单',exact:true});
     expect(await originalOrder.innerText()).toBe('打开订单');
     await originalOrder.click();
     await page.getByRole('link',{name:'核价与外发',exact:true}).first().click();
     await page.getByRole('link',{name:'发起外发申请',exact:true}).waitFor();
     await page.screenshot({path:join(evidence,'07-08.png'),fullPage:true});
     // Same order as the upgrade probe. Original URLs must bind both the
     // envelope and the historical sheet, even if the live review has a different revision.
     const journey=await new DigitalJourneyQuery(db).read(f.root,first.target.id,undefined,true);
     expect(journey.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='budget'&&node.current))
      .toMatchObject({state:'completed',records:[{version:1,url:`/ui/digital-production?budget=${first.target.id}`}]});
     const originalId=first.target.id,path='orders/'+originalId+'/budget/original-versions/2';
     const api=page.request;
     const originalFetch=globalThis.fetch;
     try{
      // Forward the unchanged web reader's relative GET to the actual signed test server.
      globalThis.fetch=async(input,init)=>{
       expect(init?.method).toBe('GET');
       const url=new URL(String(input),page.url());
       expect(url.pathname).toBe('/api/digital-production/'+path);
       const response=await api.get(url.toString());
       return new Response(await response.body(),{status:response.status(),headers:response.headers()});
      };
      expect(await budgetRequest(path,originalId,2)).toMatchObject({productionOrderId:originalId,version:2,canEdit:false,document:archived});
      await expect(budgetRequest(path,originalId,1)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
     }finally{globalThis.fetch=originalFetch;}
     await page.goto(new URL('/ui/digital-production?budget='+originalId+'&budgetVersion=2',page.url()).href);
     await page.getByText('TEST 切换前原版',{exact:true}).waitFor();
     const totals=page.getByLabel('历史金额（元）');
     expect(await totals.locator('dd').allTextContents()).toEqual(['0','0','0','1.25','2.75','4.00','12','8.00','320']);
     expect(await page.getByRole('link',{name:'发起外发申请'}).count()).toBe(0);
     console.log('07-08 已审已落实，原工作区直达，无补投',first.target.id,currentHandoff.reviewId);
   }catch(e){console.log((await existing.page.locator('body').innerText()).slice(-1000));throw e}finally{await existing.close();}
   const o=await create(40,true),id=o.target.id;
   const tasks=async()=> (await db.query("SELECT a.task_id,t.state FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.production_order_id=$1 AND a.task_kind='sourcing_preparation'",[id])).rows;
   const costs=new DigitalBudgetService(db,true);
   const blocked=await costs.read(merch,id);
   expect(blocked.canSubmitSourcing).toBe(false);
   console.log('before',blocked.sourcingBlockedReason);
   const planning=await h.open(merch.actorId,1200,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+o.style);
   try{
    const {page}=planning;page.setDefaultTimeout(15000);
    await page.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
    await page.getByRole('button',{name:'用 160 个',exact:true}).click();
    await page.getByRole('region',{name:'辅料库存'}).screenshot({path:join(evidence,'07-01.png')});
    const [ok]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/stock')&&r.request().method()==='POST'),page.getByRole('button',{name:'确认用库存'}).click()]);
    expect(ok.status()).toBe(200);
   }catch(e){console.log((await planning.page.locator('body').innerText()).slice(-1100));throw e}finally{await planning.close();}
   expect(await tasks()).toHaveLength(0);
   const sheet=await o.state();
   console.log('scope',sheet.purchasePlan!.rows.map(r=>[r.name,r.lineId,r.requested,r.remaining]));
   const hand=sheet.facts.find(x=>x.kind==='design_handover')!;
   await service.record(merch,o.target,{kind:'material_investment',scopeRef:'whole',expectedVersion:0,state:'ready',
    occurredAt:new Date().toISOString(),note:'TEST 在途',quantities:[{materialId:o.main.materialId,lineId:null,name:o.main.name,quantity:84,unit:'米'},{materialId:o.lining.materialId,lineId:o.lineId,name:o.lining.name,quantity:8,unit:'米'}],
    evidenceIds:[],sourceDocumentVersion:null,recipientId:null,purchaseBasis:sheet.purchasePlan!.basis,investmentAddition:{recordId:hand.recordId,version:hand.version}},randomUUID());
   // The warehouse can receive the approved rows before an instruction exists.
   const earlyReceipt=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(o.style));
   try{
    const {page}=earlyReceipt;
    page.setDefaultTimeout(12000);
    await page.getByRole('button',{name:/打开订单/}).press('Enter');
    await page.getByRole('link',{name:'收料',exact:true}).click();
    const work=page.getByRole('region',{name:'仓库实际收料'});
    await work.locator('.wh-receipt-form').waitFor();
    const rows=await service.warehouseReceiptWork(warehouse,o.target);
    const required=rows.map(r=>[r.name,r.lineId,r.productionRequired?.quantity,r.productionRequired?.unit]);
    console.log('制单前按批准核价需用',required);
    expect(required).toHaveLength(2);
    expect(required).toEqual(expect.arrayContaining([[o.main.name,null,'84','米'],[o.lining.name,o.lineId,'8','米']]));
    expect(await work.locator('.wh-receipt-form').innerText()).toMatch(/生产需用：[ ]?(84|8) 米/);
    expect(await work.innerText()).not.toContain('12.8');
    await page.screenshot({path:join(evidence,'warehouse-cost-before-print.png')});
   }finally{await earlyReceipt.close();}
   const ready=await costs.read(merch,id);
   console.log('after',ready.canSubmitSourcing,ready.sourcingBlockedReason,await tasks());
   expect(ready.canSubmitSourcing).toBe(true);expect(await tasks()).toHaveLength(1);
   const taskId=(await tasks())[0].task_id;
   const references=await new DigitalProductionTaskService(db).documents(merch,taskId);
   const referenceDb=await db.connect();
   try{
    expect((await taskDocuments(referenceDb,merch,taskId)).budget).toEqual(references.budget);
   }finally{referenceDb.release();}
   const assignment=async()=> (await db.query(`SELECT a.assignee_id,t.task_id,to_jsonb(t)->>'due_at' AS due
     FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
     WHERE a.production_order_id=$1 AND a.task_kind='sourcing_preparation'`,[id])).rows;
   const assigned=await assignment();
   expect(references.budget).toEqual({state:'published',id,costReviewRevision:ready.version,label:'当前有效'});
   expect(references.budget).not.toHaveProperty('version');
   const correct=async(quantity:number)=>{
    const view=await o.state(),purchase=view.facts.find(r=>r.kind==='material_investment')!;
    const index=purchase.quantities.findIndex(row=>row.materialId===o.main.materialId);
    const previous=purchase.quantities[index]!;
    return service.record(merch,o.target,{kind:'material_investment',scopeRef:'whole',state:'ready',note:'TEST 订正原实投',
     expectedVersion:purchase.version,occurredAt:purchase.occurredAt,sourceDocumentVersion:null,recipientId:null,evidenceIds:[],
     purchaseBasis:view.purchasePlan!.basis,investmentQuantityCorrection:{index,previous},
     quantities:[{...previous,quantity}]},randomUUID());
   };
   const reduced=await correct(83);
   expect(reduced.purchasePlan!.rows.find(row=>row.materialId===o.main.materialId)?.remaining).toBe('1');
   expect((await costs.read(merch,id)).canSubmitSourcing).toBe(false);
   await expect(costs.prepareSourcing(merch,id,ready.version,f.attachments)).rejects.toMatchObject({statusCode:409});
   await correct(84);
   expect((await costs.read(merch,id)).canSubmitSourcing).toBe(true);
   expect(await assignment()).toEqual(assigned);
   expect(assigned).toMatchObject([{task_id:taskId,assignee_id:merch.actorId}]);
   const lifecycle=new DigitalProductionTaskService(db);
   await lifecycle.controlResource(f.root,o.target,'pause','TEST 暂停',randomUUID());
   expect((await costs.read(merch,id)).canSubmitSourcing).toBe(false);
   await expect(costs.prepareSourcing(merch,id,ready.version,f.attachments)).rejects.toMatchObject({statusCode:409});
   await lifecycle.controlResource(f.root,o.target,'resume','TEST 恢复',randomUUID());
   const alternate=(await r5RoleFixture(db,f.access,{...f.root,requestId:randomUUID()},'order_merchandiser')).actor;
   const access=new DigitalProductionAccessService(db);
   const assign=async(actorId:string)=>access.assignMerchandiser(f.root,id,actorId,(await identity.read(designer,id)).version);
   await assign(alternate.actorId);
   expect(await assignment()).toEqual([{...assigned[0],assignee_id:alternate.actorId}]);
   await expect(costs.prepareSourcing(merch,id,ready.version,f.attachments)).rejects.toMatchObject({statusCode:404});
   expect((await costs.read(alternate,id)).canSubmitSourcing).toBe(true);
   await assign(merch.actorId);
   expect(await assignment()).toEqual(assigned);
   const source=await costs.prepareSourcing(merch,id,ready.version,f.attachments);
   expect(source.images.length).toBe(1);
   const replay=await costs.prepareSourcing(merch,id,ready.version,f.attachments);
   expect(replay.images).toEqual(source.images);
   expect(await tasks()).toHaveLength(1);
   console.log('07-07/09/10 paused + reassigned + retry',taskId);
   expect((await db.query('SELECT count(*) FROM digital_cost_history WHERE production_order_id=$1',[id])).rows[0].count).toBe('0');
   const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
   let caseId:string;
   try{
    const {page}=tab;
    page.setDefaultTimeout(8500);
    page.on('pageerror',e=>console.log('browser error',e.message));
    const [prepared]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/cost-handoff/prepare-sourcing')),
     page.getByRole('link',{name:'发起外发申请',exact:true}).click()]);
    expect(prepared.status(),await prepared.text()).toBe(200);
    const data=await prepared.json();
    expect(data.lineItems.map((line:{quantity:number})=>line.quantity)).toEqual([40,60]);
    await page.screenshot({path:join(evidence,'07-03.png'),fullPage:true});
    await page.getByLabel(/预计裁片发出日期/).fill(beijingCalendarDate(new Date()));
    await page.getByLabel(/默认加工厂交货日/).fill('2027-11-25');
    await page.getByRole('button',{name:'应用到全部 PO'}).click();
    const [created]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/sourcing/cases')&&r.request().method()==='POST'),
     page.getByRole('button',{name:'提交并进入审批'}).click()]);
    expect(created.ok()).toBe(true);
    // The original form navigates after submission. Read the persisted case through the primary merchandiser.
    const links=(await db.query("SELECT child_id FROM digital_production_child_links WHERE module='sourcing' AND production_order_id=$1",[id])).rows;
    expect(links).toHaveLength(1);
    expect(await hasPriorSourcingRoute(db,id)).toBe(false);
    const item=await f.sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},links[0]!.child_id);
    expect(item).toMatchObject({status:'pending_management_decision',ieQuote:{adoptedFromBudget:{
     orderId:id,budgetVersion:ready.version,reviewId:ready.reviewId}}});
    caseId=links[0]!.child_id;
    console.log('submitted',caseId,item.ieQuote);
   }catch(e){console.log((await tab.page.locator('body').innerText()).slice(-1100));throw e}finally{await tab.close();}
   expect((await db.query('SELECT category FROM rework_todos WHERE entity_id=$1',[caseId])).rows)
    .toEqual([{category:'sourcing_management_decision'}]);
   expect((await db.query('SELECT quoted_by,total_amount::text FROM sourcing_ie_quotes WHERE sourcing_case_id=$1',[caseId])).rows)
    .toEqual([{quoted_by:ie.actorId,total_amount:'1550.00'}]);
   const submitFactory=async()=>{
   const manager=await h.open(f.people['production-management']!.actorId,1165,{},'/ui/sourcing/orders/'+caseId+'?node=management');
   try{
    const {page}=manager;page.setDefaultTimeout(7000);
    const table=page.getByRole('table',{name:'供应链总监逐款价格'});
    await table.locator('input').first().waitFor();
    expect(await table.innerText()).toContain('15.5');
    await page.getByLabel('承包范围',{exact:true}).selectOption('both');
    expect(await table.innerText()).toContain('16.5');
    const factory=page.locator('label').filter({hasText:/^加工厂/}).getByRole('combobox').first();
    await factory.fill('TEST anchor');await page.getByRole('option',{name:'TEST anchor factory'}).click();
    for(const input of await table.locator('input').all()){await input.focus();await input.fill('');await input.pressSequentially('16.50');await input.blur();}
    await page.locator('input[list=sourcing-craft-options]').first().fill('TEST 车缝及尾部');
    await page.locator('label').filter({hasText:/裁床工序/}).locator('select').first().selectOption('in_house');
    const [decision]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/management-decisions')),
     page.getByRole('button',{name:'提交调价与选厂'}).click()]);
    expect(decision.ok(),await decision.text()).toBe(true);
    expect(await decision.json()).toMatchObject({decision:{includesFinishing:true,totalAmount:'1650.00'}});
    console.log('director',caseId,'reference 15.50 + 1.00',decision.status());
   }catch(e){console.log((await manager.page.locator('body').innerText()).slice(-900));throw e}finally{await manager.close();}
   };
   await submitFactory();
   const boss=f.people.owner!;
   const previous=await readSeenSourcingOwnerReview(f.sourcing,boss,caseId);
   const ieProvenance=async()=>(await db.query("SELECT price_sources->($2::text) AS origin FROM digital_quotation_documents WHERE production_order_id=$1",[id,ready.document!.rows.find(row=>row.unitPrice==='15.50'||Number(row.unitPrice)===15.5)!.rowId])).rows[0].origin;
   const ieBefore=await ieProvenance();
   const held=await h.open(boss.actorId,390,{},'/ui/sourcing/orders/'+caseId+'?node=owner');
   const stale=held.page;stale.setDefaultTimeout(10000);
   await stale.getByRole('button',{name:'批准方案',exact:true}).waitFor();
   await expect(quotes.confirm(designer,o.resource,{customerCode:'PD',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST B6 新确认',confirmedAt:new Date().toISOString(),expectedVersion:o.confirmed.version,
     reviseConfirmed:true,customerConfirmedTotal:'57.63',workbenchPricing:{field:'customerUnitPrice',value:'51',tax:{basis:'includes_tax',rate:'13'}}},randomUUID())).rejects.toThrow('财务审核通过');
   expect((await quotes.read(designer,o.resource)).confirmedVersion).toBe(o.confirmed.version);
   await legacyChangedPrice(db,id,'51');
   const changed=await quotes.read(designer,o.resource);
   expect(changed.confirmation?.customerConfirmedTotal).toBe('57.63');
   expect(await ieProvenance()).toEqual(ieBefore);
   try{
    const [rejected]=await Promise.all([stale.waitForResponse(r=>r.url().endsWith('/owner-decisions')),
      stale.getByRole('button',{name:'批准方案',exact:true}).click()]);
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({error:{code:'BUDGET_CONFLICT'}});
    await stale.getByRole('alert').filter({hasText:'正式核价依据已变化'}).waitFor();
    await expect(f.sourcing.decideOwner(boss,caseId,{...previous.basis,decision:'approved'},randomUUID())).rejects.toMatchObject({statusCode:409});
    await stale.screenshot({path:join(evidence,'refused.png'),fullPage:true});
    await stale.getByRole('button',{name:'退回跟单修改',exact:true}).click();
    const dialog=stale.getByRole('dialog',{name:'退回跟单修改'});
    await dialog.locator('textarea').fill('TEST 对客价变化');
    const [returned]=await Promise.all([stale.waitForResponse(r=>r.url().endsWith('/return-to-merchandiser')),
      dialog.getByRole('button',{name:'确认退回'}).click()]);
    expect(returned.ok(),await returned.text()).toBe(true);
    console.log('legacy 50 → 51; blocked, returned without reload',caseId,rejected.status(),returned.status());
   }finally{await held.close()}
   await expect(quotes.sendCosts(designer,o.resource,{expectedVersion:changed.version,confirmationVersion:changed.version,
    round:1,documentVersion:o.documentVersion,previousReview:ready.reviewId!},randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
   const review=await legacySubmittedCost(db,o.resource.id,designer.actorId,ready.reviewId!);
   // Root retains both actions. A finance retry alone must never sign twice.
   for(const [label,endpoint] of [['初审通过','decision'],['终审通过','final-decision']] as const){
    // Root uses the finance list without assigning either business role.
    const tab=await h.open(f.root.actorId,390,{},'/ui/finance/cost-reviews');
    try{
     await tab.page.getByLabel('搜索核价单').fill(o.style);
     const task=tab.page.locator('.cr-row').filter({hasText:o.style});
     await task.waitFor();expect(await task.count()).toBe(1);
     await task.click();
     await tab.page.locator('.cr-sheet').waitFor();
     expect(new URL(tab.page.url()).searchParams.get('review')).toBe(review);
     const [res]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith('/'+review+'/'+endpoint)),
      tab.page.getByRole('button',{name:label,exact:true}).click()]);
     expect(res.ok(),await res.text()).toBe(true);
     expect((await res.json()).status).toBe(endpoint==='decision'?'pending':'approved');
     if(endpoint==='decision'){
      expect((await quotes.financeCosts.decide(f.root,review,{action:'approve'})).status).toBe('pending');
      expect((await quotes.financeCosts.detail(f.root,review)).actionStage).toBe('owner');
     }
    }finally{await tab.close()}
   }
   const signed=await db.query('SELECT f.approved_by,d.decided_by FROM digital_cost_finance_approvals f JOIN digital_cost_decisions d USING(review_id) WHERE review_id=$1',[review]);
   expect(signed.rows).toEqual([{approved_by:f.root.actorId,decided_by:f.root.actorId}]);
   console.log('Root from finance center, both stages',review);
   const retry=await h.open(merch.actorId,1165,{},'/ui/sourcing/orders/'+caseId);
   try{
    const page=retry.page;page.setDefaultTimeout(8000);
    await page.getByRole('link',{name:'修改订单资料',exact:true}).click();
    await page.getByRole('link',{name:'打开本单核价与外发'}).click();
    await page.getByRole('link',{name:'回外发单采用这版核价'}).click();
    await page.getByRole('checkbox',{name:'采用本单最新财务核价 v2'}).check();
    await page.getByLabel('修改说明（必填）',{exact:true}).fill('TEST 采用客户新确认，IE 未改动');
    await page.screenshot({path:join(evidence,'07-05.png'),fullPage:true});
    const [ack]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/corrections')),
     page.getByRole('button',{name:'提交并进入审批',exact:true}).click()]);
    expect(ack.status()).toBe(200);
    expect(await f.sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},caseId)).toMatchObject({sourcingCaseId:caseId,status:'pending_management_decision',ieQuote:{adoptedFromBudget:{budgetVersion:2,reviewId:review}}});
    expect(await ieProvenance()).toEqual(ieBefore);
    console.log('corrected',caseId,'50 → 51, IE unchanged');
   }catch(e){console.log((await retry.page.locator('body').innerText()).slice(-900));throw e}finally{await retry.close();}
   await submitFactory();
   const owner=await h.open(f.people.owner!.actorId,390,{},'/ui/sourcing/orders/'+caseId+'?node=owner');
   try{
    const {page}=owner;page.setDefaultTimeout(9000);
    await page.getByRole('button',{name:'批准方案',exact:true}).waitFor();
    await page.screenshot({path:join(evidence,'07-04-boss.png'),fullPage:true});
    const [approved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/owner-decisions')),
     page.getByRole('button',{name:'批准方案',exact:true}).click()]);
    expect(approved.ok(),await approved.text()).toBe(true);
    const result=await approved.json();
    console.log('boss',caseId,result.status,result.decision.totalAmount);
    expect(result.decision.totalAmount).toBe('1650.00');
   }catch(e){console.log((await owner.page.locator('body').innerText()).slice(-1200));throw e}finally{await owner.close();}
   const instruction=new ProductionInstructionService(db,true),bulk=new BulkPreparationService(db);
   const current=await identity.read(merch,id),original=(await instruction.read(merch,id)).document;
   console.log('instruction',original.fabrics.map(x=>x.name),original.accessories.map(x=>x.name));
   await instruction.save(merch,id,{expectedVersion:0,orderVersion:current.version,sourceRound:1,document:{...original,styleName:'TEST 核价',category:'上衣',date:beijingCalendarDate(new Date()),preshrink:'需要预缩',images:[{attachmentId:await f.image(merch),kind:'款图',description:'TEST'}]}},randomUUID());
   const prerequisites=await productionReadinessFixture(db,f.root,id,paper.actorId,warehouse,{leaveAccessoriesForReceipt:true,nativeFabric:async()=>{
    const work=await service.warehouseReceiptWork(warehouse,o.target);
    console.log('real receipts required',work.map(row=>row.materialId));
    expect(work).toHaveLength(2);
    for(const item of work){
     const at=new Date(Date.now()).toISOString();
     const saved=await service.recordWarehouseReceiptBatch(warehouse,o.target,{
      kind:item.kind,scopeRef:item.scopeRef,materialId:item.materialId,lineId:item.lineId,unit:item.basis.unit,
      supplierId:item.basis.supplierId,investment:item.purchase.original,materialFingerprint:item.basis.adoptedRef,expectedReceiptVersion:0,
      quantity:item.purchase.invested!.quantity,occurredAt:at,note:'TEST 实收',evidenceIds:[await f.image(warehouse)]
     },randomUUID());
     const lot=saved.history.find(row=>row.warehouseReceipt?.materialId===item.materialId)!;
     const status=(await bulk.read(warehouse,id)).fabric!;
     console.log('lot',lot?.occurredAt,lot?.valid,status.report?.reportId);
     await bulk.reportFabric(warehouse,id,{expectedReportId:status.report?.reportId??null,expectedReceiptVersion:0,expectedWarehouseBasisRevision:status.warehouseInspection?.basisRevision,
       material:item.materialId===o.main.materialId?o.main.name:o.lining.name,arrivedAt:lot.occurredAt,inspectedAt:new Date().toISOString(),result:'合格',note:'TEST 仅本料',
       receiptBatches:[{materialId:item.materialId,...(item.lineId?{lineId:item.lineId}:{}),receipt:{recordId:lot.recordId,version:lot.version}}]},randomUUID());
    }
   }});
   console.log('ready',prerequisites.revision);
   await instruction.publish(merch,id,{expectedVersion:1,orderVersion:current.version,expectedReadinessRevision:prerequisites.revision},randomUUID());
   // Reopen both the issued version and the unchanged original as the merchandiser.
   const {FactorySheets}=await import('../../apps/web/src/factory-instruction-preview.js');
   const {renderToStaticMarkup}=await import('react-dom/server');
   const {createElement}=await import('react');
   const issuedWorkbook=await instruction.read(merch,id,db,1);
   const exactWorkbook=await instruction.originalVersion(merch,id,1);
   const publishedBasis=(await db.query('SELECT basis_json FROM digital_instruction_preparation_bases WHERE production_order_id=$1 AND instruction_version=1',[id])).rows[0].basis_json;
   // A print read with no quantity rows must still use this version's independent PO scope.
   const noQuantities=frozenFabricLines(o.sourceId,publishedBasis.fabricScope,undefined);
   for(const copy of [issuedWorkbook,exactWorkbook,{...exactWorkbook,fabricLineIds:noQuantities}]){
    const row=copy.document.fabrics.find(row=>row.name===o.lining.name)!;
    const black=copy.order.lines.find(l=>l.color==='黑')!;
    expect(copy.fabricLineIds?.[row.id]).toEqual([black.lineId]);
    const html=renderToStaticMarkup(createElement(FactorySheets,{sheet:copy,official:true,url:()=>'',selection:'面料'}));
    const printed=html.split('<tr').filter(r=>r.includes(row.name));
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain('黑');
    expect(printed[0]).not.toContain('蓝');
   }
   const firstMinute = (Math.floor(Date.now()/60000)+1)*60000;
   await bulk.dispatch(f.people['production-management']!,id,{expectedVersion:0,patternWorkerId:paper.actorId,warehouseWorkerId:warehouse.actorId,cuttingWorkerId:f.people['cutting-worker']!.actorId,deliverPattern:false},randomUUID());
   await bulk.dispatch(f.people['development-clerk']!,id,{expectedVersion:1,patternWorkerId:paper.actorId,deliverPattern:true},randomUUID());
   const before=await bulk.read(merch,id);
   expect(before.preshrink).toBe('需要预缩');
   await completeBulkRangeFixture(db,warehouse,id,before.preparationId!,'预缩完成');
   for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(db,paper,id,before.preparationId!,kind);
   const wh=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?bulk='+id+'&warehouseMaterials=1');
   try{
    const {page}=wh;page.setDefaultTimeout(8000);
    await page.getByRole('heading',{name:'寄料'}).waitFor();
    await page.getByRole('heading',{name:'面料',exact:true}).waitFor();
    await page.getByRole('heading',{name:'辅料',exact:true}).waitFor();
    await page.getByText('本单还需寄 160 个',{exact:true}).waitFor();
    await page.getByText('本单还需寄 8 米',{exact:true}).waitFor();
    await page.screenshot({path:join(evidence,'warehouse-materials.png'),fullPage:true});
    const factories=page.getByRole('region',{name:'本单相关工厂'});
    expect(await factories.count()).toBe(1);
    expect(await factories.innerText()).toContain(before.materials!.supplierName!);
    expect(await factories.locator('input,select,button').count()).toBe(0);
    expect(await factories.innerText()).not.toMatch(/元|单价|电话|地址/);
    await page.setViewportSize({width:390,height:844});
    await page.getByText(/库存批次/).first().waitFor();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:join(evidence,'warehouse-phone.png'),fullPage:true});
    const held=page.getByRole('textbox',{name:/本次寄出（个）/});
    await held.fill('60');
    await page.locator('.shipping-item').filter({hasText:/本单还需寄 8 米/}).getByRole('textbox',{name:/本次寄出（米）/}).fill('3');
    if(Date.now()<firstMinute) await new Promise(r=>setTimeout(r,firstMinute-Date.now()+100));
    await page.getByLabel('实际时间（北京时间）',{exact:true}).fill(new Date(Date.now()+8*3600000).toISOString().slice(0,16));
    const [sent]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials-dispatch')),page.getByRole('button',{name:'保存本次寄料',exact:true}).click()]);
    expect(sent.status()).toBe(200);
    await page.getByText(/已退 0 · 可退 60/).waitFor();
    for(const text of ['本单还需寄 5 米','已寄出 3 米','库存 5 米','本单还需寄 100 个','已寄出 60 个']){
     await page.getByText(text,{exact:true}).waitFor();
    }
    expect(await factories.innerText()).toContain(before.materials!.supplierName!);
    const materials=(await bulk.read(warehouse,id)).materials!;
    const issue=materials.items.flatMap(i=>i.issueOptions??[]);
    const usage=stockUsage(await stockLots(db,{source:o.sourceId}),o.sourceId);
    console.log('07-02 / 07-06',issue.map(({lineId,required,remaining})=>({lineId,required,remaining})),usage);
    expect(usage).toMatchObject([{materialId:o.extra.materialId,held:'100',issued:'60',cost:'21'}]);
    expect(issue.filter(i=>i.unit==='个')).toMatchObject([{lineId:o.lineId,required:'160',remaining:'100'}]);
    expect(issue.filter(i=>i.required==='8')).toMatchObject([{lineId:o.lineId,remaining:'5'}]);
    expect((await o.state()).purchasePlan!.rows.find(x=>x.materialId===o.extra.materialId)).toMatchObject({remaining:'0',invested:'0'});
    await page.screenshot({path:join(evidence,'07-02-06.png'),fullPage:true});
   }catch(e){console.log((await wh.page.locator('body').innerText()).slice(-1200));throw e}finally{await wh.close();}
   const director=f.people['production-management']!;
   const changes=new SourcingService(db,undefined,undefined,undefined,f.contracts,undefined,new RootAuthority(db,'anchor-test','uat-root'));
   const readDecision=async()=> (await f.sourcing.getCase({...merch,authorizationCapability:'sourcing:view'},caseId)).decision!;
   const contract=(await f.contracts.getCurrent(f.root,caseId)).item!;
   const selected=await readDecision();
   expect(selected.includesFinishing).toBe(true);
   await changes.requestPriceReapplication(director,caseId,{unitPrice:'15.10',changeReason:'TEST 调价保留承包范围',
    expectedDecisionId:selected.sourcingDecisionId,expectedContractDocumentId:contract.sourcingContractDocumentId},randomUUID());
   const repriced=await readDecision();
   expect(repriced.sourcingDecisionId).not.toBe(selected.sourcingDecisionId);
   expect(repriced).toMatchObject({includesFinishing:true,totalAmount:'1510.00'});
   const next=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-B6-NEW',supplierType:'factory',
    supplierName:'TEST B6 新厂',address:'TEST',contractEntityName:'TEST B6 新厂',partyBRepresentative:'TEST',payeeName:'TEST',
    bankAccount:'TEST0002',bankName:'TEST',changeReason:'TEST 转厂保留承包范围'}));
   await changes.requestFactoryChange(director,caseId,{supplierId:next.supplierId,unitPrice:'15',changeReason:'TEST 转厂保留承包范围'},randomUUID());
   expect(await readDecision()).toMatchObject({supplierId:next.supplierId,includesFinishing:true,totalAmount:'1500.00'});
  }finally{await h.writeEvidence();await h.dispose();}
 },300000);
});

it.skipIf(!url)('采购缺口：原跟单旧页、仓库超收与订正、跨单留用、核价明细及外发',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-buy-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,merchandiserWorkbench:true,workbenchNumberedCreation:true,accessCatalog:true});
 try{
  const {db,f,merch,warehouse,service,create,receipt}=await purchaseFixture(h,true);
  const other=await create();
  await other.post(await other.state(),2,randomUUID(),new Date().toISOString(),60);
  const original=await receipt(other,2);
  const o=await create(40,true),id=o.target.id;
  const before=await o.state();
  const plan=before.purchasePlan!;
  expect(plan.rows.find(x=>x.stock)).toMatchObject({requested:'2',amount:'56',unit:'包',
   stock:{free:'80',gap:'160',held:'0',unit:'粒',lines:[{lineId:o.lineId,need:'160'}]}});
  console.log('采购缺口实办',evidence,o.style,id,o.sourceId,plan.review);
  const costs=new DigitalBudgetService(db,true);
  const approved=await costs.read(merch,id);
  const budget=await h.open(merch.actorId,1363,{},'/ui/digital-production?budget='+id);
  try{
   const row=budget.page.locator('.handoff-rows tbody tr').filter({hasText:o.extra.name});
   await row.waitFor({timeout:15000});
   expect.soft(await row.innerText()).toMatch(/4 粒.*28 元\/包/);
   await row.screenshot({path:join(evidence,'units.png')});
  }finally{await budget.close();}
  const archive=await h.open(f.people.owner!.actorId,1363,{},'/ui/digital-cockpit?selected='+id+'&documentStage=creation');
  try{
   const page=archive.page;
   page.setDefaultTimeout(20000);
   await page.locator('.cockpit-document-open-all').click();
   const docs=page.getByRole('dialog',{name:'全部相关单据'});
   await docs.getByLabel('单据流程阶段').selectOption('creation');
   await docs.getByText('客户报价与确认',{exact:true}).click();
   await docs.getByText('客户确认版 v'+o.confirmed.version,{exact:true}).click();
   const detail=docs.getByText('单位 粒 · 用量 4 · 价格 28 元/包',{exact:true});
   await detail.waitFor();
   await detail.screenshot({path:join(evidence,'archive.png')});
  }finally{await archive.close();}
  await o.post(before,1);
  await receipt(o,1);
  const film=(await service.warehouseReceiptWork(warehouse,o.target)).find(r=>r.materialId===o.main.materialId)!;
  const main={kind:film.kind,scopeRef:film.scopeRef,materialId:film.materialId,lineId:film.lineId,unit:film.basis.unit,
   supplierId:film.basis.supplierId,investment:film.purchase.original,materialFingerprint:film.basis.adoptedRef,expectedReceiptVersion:0,
   quantity:'60',occurredAt:new Date().toISOString(),note:'TEST 第一批60米',evidenceIds:[await f.image(warehouse)]};
  await service.recordWarehouseReceiptBatch(warehouse,o.target,main,randomUUID());
  const openPurchase=async()=>{
   const tab=await h.open(merch.actorId,1363,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+o.style);
   tab.page.setDefaultTimeout(15000);
   await tab.page.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
   await tab.page.getByRole('region',{name:'采购清单'}).waitFor();
   return tab;
  };
  const wh=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+o.style);
  const work=wh.page.getByRole('region',{name:'仓库实际收料'});
  const choose=async(name:string)=>{
   await work.getByRole('combobox',{name:'原投料范围'}).click();
   await wh.page.getByRole('option',{name:new RegExp(name)}).first().click();
  };
  const receive=async(n:string)=>{
   await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill(n);
   await work.getByLabel('实际收料时间（北京时间）',{exact:true}).fill(new Date(Date.now()+8*3600000).toISOString().slice(0,19));
   const [res]=await Promise.all([wh.page.waitForResponse(r=>r.url().endsWith('/warehouse-receipts')&&r.request().method()==='POST'),
    work.locator('button[type=submit]').click()]);
   return res;
  };
  const save=async(tab:typeof wh)=>{
   const [res]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith('/materials')&&r.request().method()==='POST'),
    tab.page.getByRole('button',{name:'登记本次投料',exact:true}).click()]);
   return res;
  };
  const checkGate=async(covered:boolean)=>{
   const todoId=before.facts.find(f=>f.kind==='design_handover')!.recordId;
   expect(await materialInvestmentTodos(db,merch,{todoId})).toHaveLength(covered?0:1);
   const client=await db.connect();
   try{
    const board=await readCockpitMaterialActions(client,[{id,orderId:id,sourceId:o.sourceId,asOf:new Date().toISOString()}]);
    expect(board.get(id)?.filter(t=>t.handlerId===merch.actorId)).toHaveLength(covered?0:1);
   }finally{client.release();}
   const read=await costs.read(merch,id);
   expect(read.canSubmitSourcing,read.sourcingBlockedReason).toBe(covered);
   expect(read.document).toEqual(approved.document);
  };
  const store=await openPurchase();
  try{
   const pg=store.page;
   await pg.getByRole('button',{name:/用 80 粒/}).click();
   const [ok]=await Promise.all([pg.waitForResponse(r=>r.url().endsWith('/stock')&&r.request().method()==='POST'),
    pg.getByRole('button',{name:'确认用库存'}).click()]);
   expect(ok.status(),await ok.text()).toBe(200);
   await pg.getByText(/缺 0 粒/).first().waitFor();
   await expect(service.recordWarehouseReceiptBatch(warehouse,other.target,{...original.body,replaces:original.ref,quantity:'0.5',
    evidenceIds:[],note:'TEST 不能减去已占用部分',expectedReceiptVersion:1},randomUUID())).rejects.toThrow('原批已发 0、留用 80粒');
   const stale=await o.state();
   expect((await readSeriesPlanFacts(db,id,o.sourceId,'PD')).facts).toContainEqual(
    expect.objectContaining({key:'accessories_ready',scopeRef:'whole',completed:true,occurredAt:null,precision:'unknown'}));
   expect(stale.purchasePlan!.rows.find(r=>r.stock)).toMatchObject({remaining:'0',invested:'1',stock:{held:'160',transit:'0',free:'0'}});
   expect(stale.purchasePlan!.remainingCost).toBe('255.04');
   await pg.getByRole('button',{name:'填入全部缺口'}).click();
   expect(await pg.getByLabel('TEST 棉 · 本次采购量').inputValue()).toBe('16.8');
   await pg.getByLabel('本次情况 / 订正原因').fill('TEST 采购与实收同时办理');
   await pg.getByRole('region',{name:'采购清单'}).screenshot({path:join(evidence,'before.png')});
   wh.page.setDefaultTimeout(15000);
   await wh.page.getByRole('button',{name:/打开订单/}).press('Enter');
   await wh.page.getByRole('link',{name:'收料',exact:true}).click();
   await work.locator('.wh-receipt-form').waitFor();
   await choose(o.extra.name);
   expect(await work.innerText()).toMatch(/已实收：1 包 · 采购待收：0/);
   expect.soft(await work.innerText()).not.toMatch(/按生产需求还差|生产欠料|生产缺量/);
   await work.screenshot({path:join(evidence,'mixed.png')});
   await choose(o.main.name);
   const posted=await receive('24');
   expect(posted.status(),await posted.text()).toBe(200);
   await work.getByText(/已实收：84/).waitFor();
   expect.soft(await work.innerText()).not.toMatch(/生产欠料|生产缺量/);
   await work.screenshot({path:join(evidence,'receipt.png')});
   const warehouseSummary=async()=>(await service.warehouseOrders(warehouse,{page:1,status:'open',search:o.style})).items.find(x=>x.number===o.style);
   // Receipt completion includes the 80 reserved from another order. It
   // does not replace the purchase task for a still-unpurchased lining.
   expect(await warehouseSummary()).toMatchObject({receiptComplete:true});
   const live=await o.state();
   expect.soft(live.purchasePlan!.basis).not.toBe(stale.purchasePlan!.basis);
   expect.soft(live.purchasePlan!.remainingCost).toBe('40');
   expect.soft(live.purchasePlan!.rows.find(r=>r.name===o.main.name)).toMatchObject({invested:'67.2',remaining:'0',requested:'84',amount:'1075.2'});
   const old=await save(store);
   expect(old.status()).toBe(409);
   expect(await pg.getByLabel('TEST 棉 · 本次采购量').inputValue()).toBe('16.8');
   await checkGate(false);
   const current=await openPurchase();
   try{
    await current.page.getByRole('button',{name:'填入全部缺口'}).click();
    expect(await current.page.getByLabel('TEST 棉 · 本次采购量').inputValue()).toBe('');
    expect(await current.page.getByLabel('TEST 配布 · 本次采购量').inputValue()).toBe('8');
    await current.page.getByRole('region',{name:'采购清单'}).screenshot({path:join(evidence,'current.png')});
    const submitted=await save(current);
    expect(submitted.status(),await submitted.text()).toBe(200);
   }finally{await current.close();}
   await checkGate(true);
   // The new purchase has no first receipt yet. Keep unknown distinct from a zero receipt.
   expect(await warehouseSummary()).toMatchObject({receiptComplete:null,receipts:3});
   const updated=await o.state();
   expect(updated.facts.find(f=>f.kind==='material_investment')).toMatchObject({version:2,state:'ready'});
   const batches=(await service.warehouseOrderReceipts(warehouse,o.target)).items.find(x=>x.materialId===o.main.materialId)!;
   expect(batches).toMatchObject({purchase:{invested:{quantity:'67.2'}},received:{quantity:'84'},balance:{procurementRemaining:'0'}});
   expect(batches.activeBatches.map(x=>x.quantity.quantity)).toEqual(['60','24']);
   expect(await service.warehouseFabricStock(warehouse)).toMatchObject([{material:o.main.name,remaining:'84'}]);
   const correction={...main,investment:batches.purchase.original,expectedReceiptVersion:2,replaces:batches.activeBatches[1]!.ref,
    evidenceIds:[],quantity:'7.2',note:'TEST 后批订正',occurredAt:batches.activeBatches[1]!.occurredAt};
   await service.recordWarehouseReceiptBatch(warehouse,o.target,correction,randomUUID());
   await checkGate(false);
   expect((await o.state()).purchasePlan!.remainingCost).toBe('215.04');
   // Reverse order. A new deliberate purchase comes first. A stale warehouse tab cannot post against its predecessor.
   await wh.page.reload();
   await work.locator('.wh-receipt-form').waitFor();
   await choose(o.main.name);
   await work.getByText(/已实收：67.2/).waitFor();
   const buy=await openPurchase();
   try{
    await buy.page.getByLabel('TEST 棉 · 本次采购量').fill('20');
    await buy.page.getByText('超过余量，请核对',{exact:true}).waitFor();
    const posted=await save(buy);
    expect(posted.status(),await posted.text()).toBe(200);
    const staleReceipt=await receive('24');
    expect(staleReceipt.status(),await staleReceipt.text()).toBe(409);
   }finally{await buy.close();}
   const after=await o.state();
   expect(after.purchaseProgress?.find(p=>p.materialId===o.main.materialId)).toMatchObject({invested:{quantity:'87.2'},received:{quantity:'67.2'},pending:'20'});
   expect(after.history.filter(f=>f.kind==='material_investment')).toHaveLength(3);
   expect(after.history.filter(f=>f.kind==='fabric_receipt')).toHaveLength(3);
   expect((await db.query("SELECT task_id FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='sourcing_preparation'",[id])).rows).toHaveLength(1);
   await checkGate(true);
   // On the other order the last action is a physical receipt. No new
   // investment is needed to close its original partial purchase.
   const prior=await other.state(),otherHand=prior.facts.find(x=>x.kind==='design_handover')!.recordId;
   expect(prior.facts.find(x=>x.kind==='material_investment')).toMatchObject({version:1,state:'partial'});
   expect(await materialInvestmentTodos(db,merch,{todoId:otherHand})).toHaveLength(1);
   const fabric=(await service.warehouseReceiptWork(warehouse,other.target)).find(r=>r.materialId===other.main.materialId)!;
   await service.recordWarehouseReceiptBatch(warehouse,other.target,{...main,materialId:fabric.materialId,investment:fabric.purchase.original,
    materialFingerprint:fabric.basis.adoptedRef,quantity:'67.2',note:'TEST 实收已满足原订单',evidenceIds:[await f.image(warehouse)]},randomUUID());
   const satisfied=await other.state();
   expect(satisfied.facts.find(x=>x.kind==='material_investment')).toMatchObject({version:1,state:'ready'});
   expect(satisfied.history.filter(x=>x.kind==='material_investment')).toMatchObject([{version:1,state:'partial'}]);
   expect(await materialInvestmentTodos(db,merch,{todoId:otherHand})).toHaveLength(0);
   expect((await costs.read(merch,other.target.id)).canSubmitSourcing).toBe(true);
   console.log('实投67.2，实收60+24，旧采购拒绝。仅补8米配布，核价与外发通过。订正后主动多投20，旧收料拒绝。');
  }finally{await store.close();await wh.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},240000);

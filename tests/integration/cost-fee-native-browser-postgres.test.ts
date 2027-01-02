import {approvedPurchaseLineIds} from '../../apps/api/src/production-platform/purchase-plan.js';
import {purchaseDraft} from '../../apps/web/src/purchase-plan.js';
import {AuxiliaryCatalogService} from '../../apps/api/src/access/auxiliary-catalog-service.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import sharp from 'sharp';
import {renderAuthorizedQuotationImages} from '../helpers/render-authorized-quotation-images.js';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {historicalBoardPublicationFixture} from '../helpers/historical-board-publication-fixture.js';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {it,expect,describe} from 'vitest';
import Fastify from 'fastify';
import {registerCostReviews} from '../../apps/api/src/production-platform/cost-review-routes.js';
import {FinanceCostReviews} from '../../apps/api/src/production-platform/cost-review.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {quotationExact,quotationAmount} from '@dx-rework/contracts/digital-quotation';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {onlyFormalScope} from '../../apps/api/src/production-platform/final-cost-lock.js';
import type {AssembledQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {confirmedIeBudgetBasis} from '../../apps/api/src/production-platform/quotation-ie-budget-basis.js';
import {workbenchCost} from '../../apps/api/src/production-platform/quotation-workbench.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
const costStyleImage=()=>sharp(Buffer.from('<svg width="240" height="144"><path d="M60 10H180L200 130H126L120 60L114 130H40Z" fill="#517097"/><path d="M56 28H184M66 29L51 117M174 29L189 117" stroke="#fff" stroke-width="2"/></svg>')).png().toBuffer();
(url?it:it.skip)('B2 核价默认费用、IE 同时报两项、压胶退回重报与设计成本交接',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-b2-cost-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,unifiedIeDirectory:true,accessCatalog:true});
 const designer=h.f.people['sample-designer']!,ie=h.f.people.ie!,board=h.f.people['pattern-room-worker']!;
 const quotes=new DigitalQuotationService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
 const create=async(bondingPrice:boolean)=>{
  const number='TEST-B2-'+randomUUID();
  const {sourceId}=await new DigitalProductionIdentityService(h.db,true).createSource(designer,
   {developmentType:'头版',designStyleNo:number,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),...(bondingPrice?{bondingPrice:true}:{}),
   quotationMode:'automatic_v1',template:'上衣',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await h.f.image(designer,await costStyleImage()),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST 品牌',referenceNote:'TEST 核价说明',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]}});
  const draft=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
  await forms.publish(designer,sourceId,draft.version,randomUUID());
  const resource={kind:'source' as const,id:sourceId};
  const read=()=>quotes.readSnapshot(designer,resource);
  const initial=await read();
  return {number,resource,read,initial,api:h.base+'/api/digital-production/sources/'+sourceId+'/quotation'};
 };
 const open=async(id:string,path:string,width=1165)=>{
  const tab=await h.open(id,width,{},path);
  if(id===ie.actorId)await renderAuthorizedQuotationImages(tab.context,h.f.storage);
  tab.page.setDefaultTimeout(12_000);
  const reminder=tab.page.getByRole('button',{name:'我知道了',exact:true});
  await tab.page.addLocatorHandler(reminder,async()=>{await reminder.click();});
  return tab;
 };
 try{
  const worker=await h.dedicated('bonding_worker'),warehouse=await h.dedicated('warehouse_receiver');
  const owner=await bindFixtureCraftApprover(h.f);
  const x=await create(true);
  const fees=x.initial.defaultCostFees!;
  expect(fees.amounts).toEqual({'缝纫线':'0.30','纸箱':'0.30','装箱':'0.30','运输费':'0.30','裁剪':'1.00'});
  const defaults=Object.values(fees.amounts).reduce((sum,price)=>sum+quotationExact(price),0n);
  expect(quotationAmount(defaults)).toBe('2.2');
  const config=await open(h.f.people['production-management']!.actorId,'/ui/digital-cockpit?workspace=settings&fullApp=1');
  try{
   const page=config.page;
   await page.getByRole('tab',{name:'核价默认费用'}).click();
   await page.getByLabel('裁剪',{exact:true}).fill('1.20');
   const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/cost-fee-settings')&&r.request().method()==='POST'),
    page.getByRole('button',{name:'保存默认费用'}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   await page.getByText('已保存，仅新款使用本版费用。').waitFor();
   const repeat=await page.request.post(saved.url(),{headers:{'idempotency-key':saved.request().headers()['idempotency-key']!},data:saved.request().postDataJSON()});
   expect(repeat.status(),await repeat.text()).toBe(200);
   expect(await repeat.json()).toEqual(await saved.json());
   const stale=await page.request.post(saved.url(),{headers:{'idempotency-key':randomUUID()},data:fees});
   expect(stale.status(),await stale.text()).toBe(409);
   const wh=await open(warehouse.id,'/ui/secondary-craft-quotation');
   try{
    const deny=await wh.page.request.post(saved.url(),{headers:{'idempotency-key':randomUUID()},data:await saved.json()});
    expect(deny.status(),await deny.text()).toBe(403);
   }finally{await wh.close();}
  }finally{await config.close();}
  expect((await x.read()).defaultCostFees).toEqual(fees);
  const other=await create(false);
  expect(other.initial.defaultCostFees?.amounts.裁剪).toBe('1.20');
  expect(other.initial.rows.some(r=>r.name==='压胶')).toBe(false);
  const ieRow=x.initial.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!,bond=x.initial.rows.find(r=>r.name==='压胶')!;
  expect(bond.assignment.priceRole).toBe('bonding_worker');
  await expect(quotes.saveIePrice(ie,x.resource,ieRow.rowId,{expectedVersion:x.initial.version,unitPrice:'0',finishingUnitPrice:'1'},randomUUID())).rejects.toThrow(/大于/);
  await expect(quotes.saveIePrice(board,x.resource,ieRow.rowId,{expectedVersion:x.initial.version,unitPrice:'15.50',finishingUnitPrice:'1'},randomUUID())).rejects.toMatchObject({statusCode:404});
  expect((await x.read()).version).toBe(x.initial.version);
  const pagePath='/ui/ie-processing?search='+encodeURIComponent(x.number);
  const openIeRow=async(p:Awaited<ReturnType<typeof open>>['page'])=>{
   await p.getByRole('link',{name:x.number,exact:true}).click();
   const image=p.getByRole('img',{name:'本版款图'});
   await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(240);
  };
  const closeIe=async(tab:Awaited<ReturnType<typeof open>>)=>{
   // Drain signed attachment lookups before closing their browser context.
   try{await tab.context.unrouteAll({behavior:'wait'});}
   finally{await tab.close();}
  };
  const pricing=await open(ie.actorId,pagePath);
  try{
   const p=pricing.page;
   await openIeRow(p);
   await p.getByRole('textbox',{name:'加工单价',exact:true}).fill('15.50');
   await p.getByRole('textbox',{name:'尾部单价',exact:true}).fill('1.00');
   for(const width of [390,1260]){
    await p.setViewportSize({width,height:844});
    expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await p.screenshot({path:join(evidence,'ie-'+width+'.png'),animations:'disabled'});
   }
   const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/ie-price/'+ieRow.rowId)&&r.request().method()==='POST'),p.getByRole('button',{name:'保存加工单价'}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   await p.goto(h.base+pagePath);
   await openIeRow(p);
   expect(await p.getByRole('textbox',{name:'尾部单价',exact:true}).inputValue()).toBe('1.00');
   expect(await p.getByRole('textbox',{name:'加工单价',exact:true}).inputValue()).toBe('15.50');
  }finally{await closeIe(pricing);}
  const dbQuote=async()=>(await h.db.query('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[x.resource.id])).rows[0];
  expect(workbenchCost(await dbQuote())).toBeNull();
  const center='/ui/secondary-craft-quotation',external=x.api+'/secondary-craft/'+bond.rowId;
  const no=await open(board.actorId,center);
  try{
   const res=await no.page.request.post(external+'/submit',{headers:{'idempotency-key':randomUUID()},data:{
    mode:'in_house',supplierId:null,expectedVersion:0,unitPrice:'5',unit:'件',applicableQuantity:null,note:'',attachmentIds:[]}});
   expect([403,404],await res.text()).toContain(res.status());
  }finally{await no.close();}
  for(const accepted of [false,true]){
   const maker=await open(worker.id,center);
   try{
    const p=maker.page;
    await p.getByRole('link',{name:/ · 压胶$/}).click();
    await p.getByRole('textbox',{name:'工艺单价'}).fill('5');
    expect(await p.getByRole('heading',{name:'完工提交'}).count()).toBe(0);
    const [saved]=await Promise.all([p.waitForResponse(r=>r.url()===external+'/submit'&&r.request().method()==='POST'),
     p.getByRole('button',{name:'提交工艺报价审批'}).click()]);
    expect(saved.status(),await saved.text()).toBe(200);
   }finally{await maker.close();}
   const approval=await open(owner.actorId,center,390);
   try{
    const p=approval.page;
    await p.getByRole('link',{name:/ · 压胶$/}).click();
    if(!accepted){
     const reason=p.getByRole('textbox',{name:'退回原因'});
     await reason.fill('TEST 同岗重报');
     expect(await reason.inputValue()).toBe('TEST 同岗重报');
    }
    const [saved]=await Promise.all([p.waitForResponse(r=>r.url()===external+'/decision'&&r.request().method()==='POST'),
     p.getByRole('button',{name:accepted?'批准本版工艺报价':'退回本版工艺报价'}).click({timeout:6000})]);
    expect(saved.status(),await saved.text()).toBe(200);
   }catch(e){
    console.log((await approval.page.locator('body').innerText()).slice(-720));
    throw e;
   }finally{await approval.close();}
   if(!accepted)expect(workbenchCost(await dbQuote())).toBeNull();
  }
  const after=await x.read(),stored=await dbQuote();
  expect(after.rows.filter(r=>r.name==='压胶').map(r=>r.unitPrice)).toEqual(['5']);
  expect(after.rows.filter(r=>r.ieFinishing).map(r=>r.unitPrice)).toEqual(['1.00']);
  expect(after.rows.find(r=>r.rowId===ieRow.rowId)?.unitPrice).toBe('15.50');
  expect(quotationExact(workbenchCost(stored)!)).toBe(quotationExact('21.50'));
  expect(quotationAmount(defaults+quotationExact(workbenchCost(stored)!))).toBe('23.7');
  expect(confirmedIeBudgetBasis(stored)).toMatchObject({rowId:ieRow.rowId,unitPrice:'15.5',actorId:ie.actorId});
  expect(after.rows.filter(r=>r.canEditPrice)).toEqual([]);
  expect((await h.db.query('SELECT revision FROM digital_secondary_craft_quote_revisions WHERE quote_id=$1 AND row_id=$2 ORDER BY revision',[x.initial.quoteId,bond.rowId])).rows).toEqual([{revision:1},{revision:2}]);
  // A sewing-only client must not erase the other amount. Only an intentional
  // clear at the original IE entry removes the charge, including its source.
  await quotes.saveIePrice(ie,x.resource,ieRow.rowId,{expectedVersion:after.version,unitPrice:'15.50'},randomUUID());
  expect(quotationExact(workbenchCost(await dbQuote())!)).toBe(quotationExact('21.50'));
  const correction=await open(ie.actorId,pagePath);
  try{
   const p=correction.page;
   await openIeRow(p);
   const finishing=p.getByRole('textbox',{name:'尾部单价',exact:true});
   await finishing.waitFor();
   expect(await finishing.inputValue()).toBe('1.00');
   await finishing.fill('');
   const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/ie-price/'+ieRow.rowId)&&r.request().method()==='POST'),
    p.getByRole('button',{name:'保存加工单价'}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   await p.goto(h.base+pagePath);
   await openIeRow(p);
   expect(await finishing.inputValue()).toBe('');
   expect(await p.getByRole('textbox',{name:'加工单价',exact:true}).inputValue()).toBe('15.50');
  }catch(e){
   console.log((await correction.page.locator('body').innerText()).slice(-450));
   throw e;
  }finally{await closeIe(correction);}
  const cleared=await dbQuote(),snapshot=await x.read();
  expect(cleared.price_sources[ieRow.rowId].finishingUnitPrice).toBeUndefined();
  const finishingId=after.rows.find(r=>r.ieFinishing)!.rowId;
  expect(cleared.price_sources[finishingId]).toBeUndefined();
  expect(snapshot.rows.some(r=>r.ieFinishing)).toBe(false);
  expect(snapshot.rows.find(r=>r.rowId===bond.rowId)?.unitPrice).toBe('5');
  expect(quotationExact(workbenchCost(cleared)!)).toBe(quotationExact('20.50'));
 }finally{await h.writeEvidence();await h.dispose();}
},180_000);
import {captureTechnicalEnrollment} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {beijingCalendarDate,DigitalOrderCreateSchema,minimumInitialCustomerDate} from '@dx-rework/contracts/digital-production';
import {approveFixtureCraftPrice} from '../helpers/secondary-craft-approval-fixture.js';

(url?it:it.skip)('B3 纸样面料、设计师辅料、单件费用、确认报价与冻结版本',()=>nativeCost(false),240000);
type VerifyOutput=(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,id:string,token:string,png:Buffer,excel:Buffer)=>Promise<void>;
describe.skipIf(!url)('财务核价原入口',()=>{
 it('B4 财务核价单 04-01/02/04/05/08 送审退回、同版决定和复版款图导出',async()=>{
  await nativeCost(true,false,false,async(h,id,token,png,excel)=>{
   // Reopen through the same registered endpoints with the actual finance session,
   // independently of the front-end image cache and browser download handling.
   const app=Fastify();
   try{
    registerCostReviews(app,{service:new DigitalProductionIdentityService(h.db,true),creationEnabled:true,
     developmentAttachments:h.f.attachments,authenticate:value=>h.auth.authenticate(value)},new FinanceCostReviews(h.db,true));
    const get=(part:string)=>app.inject({method:'GET',url:'/digital-production/cost-reviews/'+id+'/'+part,
     headers:{cookie:'dx_rework_session='+token}});
    const image=await get('image'),workbook=await get('excel');
    expect(image.statusCode).toBe(200);
    expect((await sharp(image.rawPayload).raw().toBuffer()).equals(await sharp(png).raw().toBuffer())).toBe(true);
    expect(workbook.statusCode).toBe(200);
    expect(workbook.rawPayload.equals(excel)).toBe(true);
   }finally{await app.close();}
  });
 },240000);
});
(url?it:it.skip)('B4 正式单 04-03/08 改价未确认和旧页审核',()=>nativeCost(true,true),420000);
import {createIndependentDevelopmentRevision} from '../../apps/api/src/production-platform/development-revision-source.js';
import {DevelopmentRevisionSchema} from '@dx-rework/contracts/digital-development-rounds';
import {WholeOrderDeletionService} from '../../apps/api/src/production-platform/whole-order-deletion-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
(url?it:it.skip)('B4 04-08/09 暂停和取消拦截旧决定，删除后待办、历史和输出均不再可见',()=>nativeCost(true,true,true),240000);
async function nativeCost(b4:boolean,formal=false,stopped=false,verifyOutput?:VerifyOutput){
 const evidence=await mkdtemp(join(tmpdir(),'dx-b3-cost-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,workbenchNumberedCreation:!b4||formal&&!stopped,unifiedIeDirectory:true,accessCatalog:true});
 const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,paper=f.people['pattern-room-worker']!,merch=f.people.merchandiser!;
 const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
 try{
  const owner=await bindFixtureCraftApprover(f);
  const bonding=await h.dedicated('bonding_worker');
  const style=(b4?'TEST-B4-':'TEST-B3-')+randomUUID();
  let {sourceId}=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const material=(name:string,category:'主布'|'配布'|'辅料',unitPrice:string,unit:string,quantity:string)=>({
   materialId:randomUUID(),category,...(category!=='辅料'?{fabricType:'梭织' as const}:{}),label:category,supplier:'TEST 布料厂',name,width:'150',weight:'200',composition:'棉',consumption:'',
   color:'黑',specification:'TEST40支',quantity,quantityUnit:unit,pricingUnit:unit,unitPrice,requiredThisRound:true,available:true,expectedDate:null,
  });
  const main=material('TEST 斜纹棉','主布','12.50','米','84'),extra=material('TEST 里布','配布','3.60','米','30');
  const catalog=new AuxiliaryCatalogService(db,new RootAuthority(db,'anchor-test','uat-root'));
  const profile={kind:'辅料',expense:'车缝辅料',units:{purchase:'粒',stock:'粒',usage:'粒'},offers:[]};
  const original=b4&&!formal?await catalog.create(f.root,{name:'TEST 纽扣',specification:'TEST40支',auxiliaryKind:'普通辅料',profile,
   referencePricing:{amount:'0.90',unit:'粒'}},randomUUID()):null;
  const png=b4?await costStyleImage():undefined;
  const button={...(original?{auxiliaryCatalog:{id:original.id,version:1},unitBasis:profile.units}:{}),...material('TEST 纽扣','辅料','0.90','粒','200'),designerUsage:'1',expense:'车缝辅料'};
  const tag={...material('TEST 挂牌','辅料','0.66','个','100'),designerUsage:'1',expense:'尾部辅料',samplePurpose:'吊牌'};
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quotationMode:'automatic_v1',
   materialUsageSource:'published_pattern',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],bondingPrice:true,
   customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,
    salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})},
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer,png),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[main,extra,button,tag]});
  let draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
  if(b4&&!formal){
   const parent=sourceId,base=await forms.publish(designer,parent,draft.version,randomUUID());
   const client=await db.connect();
   try{
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
    const child=await createIndependentDevelopmentRevision(client,designer,parent,DevelopmentRevisionSchema.parse({
     basedOnRound:1,origin:'客户新增要求',customerComment:'TEST 沿用原款图',internalProblem:'',explanation:'TEST 独立复版',
     categories:['尺寸'],affectedNodes:['纸样'],outputKind:'整件样板',document:base.document}));
    sourceId=child.sourceId;
    await client.query('COMMIT');
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
   doc.workbenchSheet!.boardType='复版';
   doc.workbenchSheet!.sewingRows=[{rowId:randomUUID(),color:'宝蓝',size:'M',quantity:1}];
   draft=await forms.save(designer,sourceId,{expectedVersion:1,document:doc},randomUUID());
   expect((await db.query('SELECT original_source_id FROM digital_development_inherited_files WHERE source_id=$1 AND attachment_id=$2',
    [sourceId,doc.files[0]!.attachmentId])).rows[0]?.original_source_id).toBe(parent);
  }
  const resource={kind:'source' as const,id:sourceId};
  const published=await forms.publish(designer,sourceId,draft.version,randomUUID());
  const connection=await db.connect();
  try{
   const event=(await connection.query("SELECT id FROM audit_events WHERE action='digital_source_created' AND entity_id=$1",[sourceId])).rows[0];
   await captureTechnicalEnrollment(connection,designer.actorId,sourceId,event.id);
  }finally{connection.release();}
  const read=()=>quotes.readSnapshot(designer,resource);
  const usage=[{materialId:main.materialId,unit:'米',consumption:'0.84'},{materialId:extra.materialId,unit:'米',consumption:'0.30'}];
  const initial=await read();
  expect(initial.canEditCosts).toBe(true);
  const artifact=await publishedTechnicalFixture(db,f.root,sourceId,doc,published.version,paper.actorId,undefined,undefined,1,usage,'save');
  const record=(await db.query('SELECT task_id FROM digital_development_artifact_versions WHERE artifact_set_id=$1',[artifact!.artifactSetId])).rows[0];
  const open=async(user:string,path:string,width=1260)=>{
   const tab=await h.open(user,width,{},path);tab.page.setDefaultTimeout(16000);
   const dismiss=tab.page.getByRole('button',{name:'我知道了',exact:true});
   await tab.page.addLocatorHandler(dismiss,async()=>{await dismiss.click();});
   return tab;
  };
  const worker=await open(paper.actorId,`/ui/digital-production?task=${record.task_id}&taskView=handle`);
  try{
   const page=worker.page;
   await page.getByLabel('第1项单件用量').waitFor();
   expect(await page.getByLabel(/^第\d+项单件用量$/).count()).toBe(2);
   expect(await page.getByLabel('添加本单物料').innerText()).not.toContain('纽扣');
   const [issued]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/technical/artifacts')&&r.request().method()==='POST'),
    page.getByRole('button',{name:'发布技术成果',exact:true}).click()]);
   expect(issued.status(),await issued.text()).toBe(200);
  }finally{await worker.close();}
  const before=await read(),ieRow=before.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
  await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:before.version,unitPrice:'15.50',finishingUnitPrice:'1.00'},randomUUID());
  const press=before.rows.find(r=>r.name==='压胶')!;
  await approveFixtureCraftPrice(quotes,{...paper,actorId:bonding.id,actorRoles:['bonding_worker']},owner,resource,press.rowId,'5');
  const delivery=minimumInitialCustomerDate();
  const order=b4&&!formal?undefined:await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,
   designStyleNo:style,orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {formalPoNo:style+'-2',color:'蓝',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),randomUUID(),sourceId);
  const path='/ui/digital-production?workspace=designer&section=workspace&development='+sourceId;
  const tab=await open(designer.actorId,path);
  try{
   const page=tab.page;
   const panel=page.getByRole('region',{name:'对客户报价表',exact:true});
   const enter=async()=>{
    await panel.locator(':scope > summary').click();
    await panel.locator('fieldset.dcs').waitFor();
   };
   await enter();
   const status=await read(),basis=status.costSheet!;
   expect(basis.pieces).toBe(b4&&!formal?null:100);
   const prior={impact:basis.impact,expectedVersion:status.version,expectedDocumentVersion:basis.expectedDocumentVersion,roundNumber:1,
    loss:'0.70',fees:basis.fees,usages:[{materialId:button.materialId,usage:'2'}]};
   await expect(quotes.saveDesignCosts(paper,resource,prior,randomUUID())).rejects.toMatchObject({statusCode:403});
   await expect(quotes.saveDesignCosts(designer,resource,{...prior,usages:[{materialId:main.materialId,usage:'2'}]},randomUUID())).rejects.toMatchObject({statusCode:403});
   await panel.getByLabel('TEST 纽扣单件用量').fill('2');
   await panel.getByRole('button',{name:'＋ 添加',exact:true}).click();
   await panel.getByLabel('另加损耗').fill('0.70');
   const net=panel.getByLabel('不含税价（元/件）',{exact:true}),gross=panel.getByLabel('含税价（元/件）',{exact:true});
   await net.fill('56');await panel.getByLabel('税率（%）',{exact:true}).fill('13');
   expect(await gross.inputValue()).toBe('63.28');
   expect(await panel.getByLabel('报价倍率（%）').inputValue()).toBe('145.68');
   for(const expected of ['14.74','23.70','38.44','17.56','45.7%',...(b4?[]:['3,844.00'])])expect(await panel.innerText()).toContain(expected);
   await gross.fill('63');await gross.fill('63.28');expect(await panel.getByLabel('含税价对客',{exact:true}).isChecked()).toBe(true);expect(await net.inputValue()).toBe('56.00');
   await panel.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
   await panel.getByLabel('确认依据',{exact:true}).fill('TEST B3 原始确认');
   const perform=async(name:string)=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/design-costs')&&r.request().method()==='PUT'),
     panel.getByRole('button',{name,exact:true}).click()]);
    expect(response.status(),await response.text()).toBe(200);
    return response.json();
   };
   for(const width of [1260,390,1260]){
    await page.setViewportSize({width,height:900});
    expect(await panel.locator('.dcs-grid section').evaluateAll(cards=>cards.every(card=>card.scrollWidth<=card.clientWidth+1))).toBe(true);
    const cards=panel.locator('.quotation-workbench-price-fields:has(.qp-profit)');
    expect(await cards.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await cards.evaluate(el=>new Set(Array.from(el.children,c=>Math.round(c.getBoundingClientRect().top))).size)).toBe(width===390?3:1);
    await cards.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await cards.screenshot({path:join(evidence,'prices-'+width+'.png')});
    expect(await panel.locator('.dcs-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await panel.locator('.dcs-grid').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const bar=panel.locator('.dcs-actions .qp-actions');
    await bar.waitFor();
    expect(await bar.evaluate(el=>{
     const nav=document.querySelector('.mobile-primary-navigation')?.getBoundingClientRect();
     return el.getBoundingClientRect().bottom<=(nav?.height?nav.top:innerHeight)+1;
    })).toBe(true);
    await page.screenshot({path:join(evidence,'quote-viewport-'+width+'.png')});
    await panel.locator('.dcs-grid').screenshot({path:join(evidence,'details-'+width+'.png')});
   }
   await page.screenshot({path:join(evidence,'design-cost.png'),fullPage:true});
   await panel.getByRole('button',{name:'查看面料明细'}).click();
   expect(await panel.locator('.dcs-scroll tbody tr:focus').count()).toBe(1);
   const confirmed=await perform('客户确认报价');
   expect(confirmed.confirmedPricing.cost).toBe('38.44');
   expect(confirmed.confirmation.netUnitPrice).toBe('56');
   expect(confirmed.confirmation.customerConfirmedTotal).toBe('63.28');
   if(!b4){
    const changes=page.getByRole('region',{name:'订单生产信息增减',exact:true});
    await panel.locator(':scope > summary').click();
    await changes.locator(':scope > summary').click();
    const strip=changes.locator('.amend-summary');
    await strip.getByText('¥3,844.00',{exact:true}).waitFor();
    expect(await strip.innerText()).toContain('¥38.44');
    const lineText=(name:string)=>changes.locator('.amend-item').filter({hasText:name}).innerText();
    expect(await lineText('TEST 斜纹棉')).toContain('每件 0.84米');
    expect(await lineText('TEST 里布')).toMatch(/每件 0[.]30?米/);
    expect(await lineText('TEST 纽扣')).toContain('每件 2粒');
    expect(await strip.innerText()).toContain('¥63.28');
    for(const width of [390,1260]){
     await page.setViewportSize({width,height:840});
     expect(await strip.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
     await changes.screenshot({path:join(evidence,'changes-cost-'+width+'.png')});
    }
    await strip.getByRole('button',{name:'查看费用明细'}).click();
    await panel.locator('fieldset.dcs').waitFor();
   }
   if(b4){
    const finance=await h.dedicated('finance_director'),second=await h.dedicated('finance_director');
    const send=async()=>{
     const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/cost-review')),
      panel.getByRole('button',{name:'提交财务审核',exact:true}).click()]);
     expect(res.status(),await res.text()).toBe(200);
     const result=(await res.json()).costReviews[0];
     expect(result.status).toBe('pending');
     await panel.getByText(/待财务审核/).first().waitFor();
     return result;
    };
    const checkHold=async()=>{
     await page.reload();await enter();
     await net.waitFor();
     const financeBox=panel.locator('.cr-design');
     expect.soft(await financeBox.innerText()).toContain('待客户确认');
     expect.soft(await financeBox.innerText()).not.toContain('客户已确认报价 · 待送财务');
     expect.soft(await financeBox.locator('button:enabled').count()).toBe(0);
     await financeBox.screenshot({path:join(evidence,'price-change.png')});
    };
    const reconfirm=async()=>{
     await panel.getByLabel('客户确认时间',{exact:true}).fill('2026-10-21T09:00');
     await panel.getByLabel('确认依据',{exact:true}).fill('TEST B4 客户确认变更');
     const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/confirm')&&r.request().method()==='POST'),
      panel.getByRole('button',{name:'客户确认报价',exact:true}).click()]);
     expect(res.status(),await res.text()).toBe(200);
     await panel.getByRole('button',{name:'修改报价',exact:true}).waitFor();
     return res.json();
    };
    const checkCostOnly=async(sale:string,tax:string,profit:string,locked=false)=>{
     await page.reload();await enter();
     const status=await panel.locator('.quotation-designer-state').innerText();
     const price=panel.locator('.qp-form').first();
     const text=await price.innerText();
     console.log('B4 cost-only',sourceId,status,text.slice(0,230));
     expect.soft(status).toContain('客户已确认');
     expect.soft(await panel.innerText()).not.toContain('待客户确认');
     for(const value of ['38.24',sale,tax,profit])expect.soft(text).toContain(value);
     expect.soft(await panel.getByRole('button',{name:'修改报价',exact:true}).count()).toBe(locked?0:1);
     if(locked)expect(await panel.locator('fieldset.dcs').locator('input:enabled,button:enabled').count()).toBe(0);
     await price.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     await price.screenshot({path:join(evidence,'confirmed-after-edit.png'),animations:'disabled'});
    };
    if(!formal){
     await panel.getByRole('button',{name:'修改报价',exact:true}).click();
     await net.fill('57');
     const [change]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/workbench-pricing')&&r.request().method()==='PUT'),
      panel.getByRole('button',{name:'保存草稿',exact:true}).click()]);
     expect(change.status(),await change.text()).toBe(200);
     await checkHold();
     expect((await read()).costReviews).toEqual([]);
     await gross.fill('63.28');
     expect((await reconfirm()).confirmation.netUnitPrice).toBe('56');
    }
    const finish=async(id:string,action:'approve'|'return')=>{
     const api=h.base+'/api/digital-production/cost-reviews/'+id;
     const approval=await open(owner.actorId,'/ui/my-tasks',390);
     try{
      const wp=approval.page,task=wp.locator('.my-todo-row').filter({hasText:'终审成本核价单 · '+style});
      await task.waitFor();expect(await task.count()).toBe(1);
      await task.getByText('终审成本核价单 · '+style,{exact:false}).first().click();
      await wp.getByText('终审通过',{exact:true}).waitFor();
      const finalButton=wp.getByRole('button',{name:'终审通过',exact:true});
      expect(await finalButton.evaluate(el=>{
       const nav=document.querySelector('.mobile-primary-navigation');
       return el.getBoundingClientRect().bottom<=(nav&&nav.clientHeight?nav.getBoundingClientRect().top:innerHeight);
      })).toBe(true);
      expect(wp.url()).toContain(id);
      expect((await wp.request.get(api+'/excel')).status()).toBe(403);
      expect((await wp.request.post(api+'/decision',{data:{action:'approve'}})).status()).toBe(403);
      expect((await db.query('SELECT count(*)::int n FROM digital_cost_decisions WHERE review_id=$1',[id])).rows[0].n).toBe(0);
      expect((await db.query('SELECT approved_by FROM digital_cost_finance_approvals WHERE review_id=$1',[id])).rows).toEqual([{approved_by:finance.id}]);
      await wp.screenshot({path:join(evidence,'owner-'+id+'.png'),fullPage:true});
      if(action==='return'){
       await wp.getByLabel('退回明细').selectOption({index:1});
       await wp.getByLabel('退回原因').fill('TEST 复核损耗');
      }
      const [done]=await Promise.all([wp.waitForResponse(r=>r.url()===api+'/final-decision'),
       wp.getByRole('button',{name:action==='return'?'退回设计师':'终审通过',exact:true}).click()]);
      expect(done.ok(),await done.text()).toBe(true);
      const response=await done.json();
      expect(response.status).toBe(action==='approve'?'approved':'returned');
      expect((await db.query('SELECT decided_by FROM digital_cost_decisions WHERE review_id=$1',[id])).rows).toEqual([{decided_by:owner.actorId}]);
      console.log('owner todo',id,action,response.cost,response.net,response.orderCost);
      await wp.goto(h.base+'/ui/my-tasks');await wp.getByText('个人任务',{exact:true}).waitFor();
      expect(await task.count()).toBe(0);
     }finally{await approval.close();}
    };
    const first=await send();
    if(stopped){
     const tasks=new DigitalProductionTaskService(db),target={kind:'order' as const,id:order!.productionOrderId};
     const reviewer=await open(finance.id,'/ui/my-tasks'),p=reviewer.page;
     try{
      const row=p.locator('.my-todo-row').filter({hasText:style});
      const [receipt]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/'+first.id+'/read')),
       row.getByText('审核成本核价单 · '+style,{exact:false}).first().click()]);
      expect(receipt.ok()).toBe(true);
      await p.getByText('初审通过',{exact:true}).waitFor();
      const api=h.base+'/api/digital-production/cost-reviews',one=api+'/'+first.id;
      await tasks.controlResource(merch,target,'pause','TEST 暂停',randomUUID());
      const [stale]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/decision')),
       p.getByText('初审通过',{exact:true}).click()]);
      expect.soft(stale.status()).toBe(409);
      await tasks.controlResource(merch,target,'cancel','TEST 取消',randomUUID());
      const cancel=await p.request.post(one+'/decision',{data:{action:'return',rowId:ieRow.rowId,reason:'TEST 退回'}});
      expect.soft(cancel.status()).toBe(409);
      expect.soft((await db.query('SELECT 1 FROM digital_cost_decisions WHERE review_id=$1',[first.id])).rowCount).toBe(0);
      expect((await p.request.get(one)).status()).toBe(200);
      await p.reload();
      await p.getByText('原单已暂停或取消，仅可查看。').waitFor();
      expect(await p.getByText('初审通过',{exact:true}).count()).toBe(0);
      const del=new WholeOrderDeletionService(db),preview=await del.preview(f.root,{ids:[target.id]});
      const result=await del.remove(f.root,{orders:preview.orders.map(({id,revision})=>({id,revision}))},randomUUID());
      expect(result.results[0]?.status).toBe('deleted');
      for(const suffix of ['','/excel','/image']){
       const res=await p.request.get(one+suffix);
       expect.soft(res.status(),suffix).toBe(410);
      }
      for(const status of ['pending','approved','returned']){
       const list=await p.request.get(api+'?status='+status);
       expect(list.status()).toBe(200);
       expect.soft(await list.text()).not.toContain(first.id);
      }
      await p.goto(h.base+'/ui/my-tasks');
      await p.waitForLoadState('networkidle');
      expect.soft(await row.count()).toBe(0);
      expect((await db.query('SELECT 1 FROM digital_cost_reviews WHERE review_id=$1',[first.id])).rowCount).toBe(1);
     }finally{await reviewer.close();}
     return;
    }
    if(formal){
     expect(first).toMatchObject({revision:1,cost:'38.44',net:'56',gross:'63.28',pieces:100,orderCost:'3844'});
     const saved=(await db.query('SELECT snapshot FROM digital_cost_reviews WHERE review_id=$1',[first.id])).rows[0].snapshot;
     expect(saved).toMatchObject({colors:'黑 / 蓝',boardType:'头版'});
     const sent={confirmationVersion:first.confirmationVersion,expectedVersion:confirmed.version,
      documentVersion:confirmed.costSheet.expectedDocumentVersion,round:1,previousReview:null};
     await expect(quotes.sendCosts(designer,resource,sent,randomUUID())).rejects.toMatchObject({statusCode:409});
     const reviewer=await open(finance.id,'/ui/finance/cost-reviews?review='+first.id);
     try{
      await reviewer.page.getByText('初审通过',{exact:true}).waitFor();
      const fp=reviewer.page;
      for(const width of [390,1260]){
       await fp.setViewportSize({width,height:844});
       const cards=fp.getByRole('region',{name:'送审金额'});
       expect(await cards.locator('dd').allTextContents()).toEqual(['¥56.00','¥38.44','¥17.56','¥3,844.00']);
       expect(await cards.locator('dd').evaluateAll(nodes=>new Set(nodes.map(el=>el.getBoundingClientRect().left)).size)).toBe(width===390?2:4);
       expect(await cards.innerText()).toContain('成本未超客户未税价');
       expect(await cards.locator('header').innerText()).toContain('税率 13%');
       expect(await cards.locator('header').innerText()).not.toContain('¥');
       expect(await cards.locator('dl').innerText()).toContain('客户已确认');
       expect(await cards.locator('dl').innerText()).toContain('含税价 ¥63.28 / 件');
       expect(await cards.innerText()).toContain('含另加损耗 ¥0.70');
       const lines=fp.getByRole('table',{name:'送审版成本核价单'});
       expect(await lines.locator('thead th').allTextContents()).toEqual(['项目','依据','适用范围','单件用量','本轮单价','计入单件成本','整单金额']);
       expect(await lines.locator('tbody tr').count()).toBe(saved.rows.length);
       const mainLine=lines.locator('tbody tr').filter({hasText:main.name}).first();
       expect(await mainLine.innerText()).toContain('0.84');
       const approve=fp.getByRole('button',{name:'初审通过',exact:true});
       await fp.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
       expect(await approve.evaluate(node=>{
        const r=node.getBoundingClientRect();
        const nav=document.querySelector('.mobile-primary-navigation');
        const edge=nav&&nav.clientHeight?nav.getBoundingClientRect().top:innerHeight;
        return r.top>=0&&r.bottom<=edge&&r.right<=innerWidth&&node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
       })).toBe(true);
       expect(await fp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
       await fp.screenshot({path:join(evidence,'finance-'+width+'.png'),animations:'disabled'});
      }
      const direct=h.base+'/api/digital-production/cost-reviews/'+first.id;
      for(const ext of ['image','excel'])expect((await reviewer.page.request.get(direct+'/'+ext)).status()).toBe(200);
      await panel.getByRole('button',{name:'修改报价',exact:true}).click();
      await panel.getByLabel('不含税价（元/件）',{exact:true}).fill('57');
      const [draft]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/workbench-pricing')&&r.request().method()==='PUT'),
       panel.getByRole('button',{name:'保存草稿',exact:true}).click()]);
      expect(draft.status(),await draft.text()).toBe(200);
      const next=await read();
      expect(next.confirmedVersion).toBe(first.confirmationVersion);
      expect(next.version).toBeGreaterThan(next.confirmedVersion!);
      const [decision]=await Promise.all([reviewer.page.waitForResponse(r=>r.url().endsWith('/decision')),
       reviewer.page.getByText('初审通过',{exact:true}).click()]);
      expect(decision.status(),await decision.text()).toBe(409);
      await reviewer.page.getByLabel('退回明细').selectOption({index:1});
      await reviewer.page.getByLabel('退回原因').fill('请核对对客价格');
      await reviewer.page.getByText('退回设计师',{exact:true}).click();
      await reviewer.page.locator('.cr-reason').waitFor();
      await expect(quotes.sendCosts(designer,resource,{...sent,expectedVersion:next.version,previousReview:first.id},randomUUID())).rejects.toThrow('新的客户确认报价');
      const old=await quotes.originalVersion(designer,resource,confirmed.quoteId,confirmed.version);
      expect(old.confirmation?.customerConfirmedTotal).toBe('63.28');
      expect(old.confirmation?.netUnitPrice).toBe('56');
      await checkHold();
      const ack=await reconfirm();
      expect(ack.confirmation.netUnitPrice).toBe('57');
      await panel.getByLabel('另加损耗').fill('0.50');
      await perform('保存成本修改');
      await checkCostOnly('57.00','64.41','18.76');
      const current=await send();
      expect(current).toMatchObject({revision:2,cost:'38.24',orderCost:'3824',net:'57',gross:'64.41',confirmationVersion:ack.version});
      // Leave the tax edit open in a different session while finance approves.
      await panel.getByRole('button',{name:'修改报价',exact:true}).click();
      const taxed=panel.getByLabel('含税价对客',{exact:true});
      expect(await taxed.isChecked()).toBe(false);
      await taxed.check();
      await reviewer.page.goto(h.base+'/ui/finance/cost-reviews?review='+current.id);
      await reviewer.page.getByText('初审通过',{exact:true}).click();
      await reviewer.page.getByText(/核价 v2 · 待伍云峰终审/).waitFor();
      const [taxChange]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/workbench-pricing')&&r.request().method()==='PUT'),
       panel.getByRole('button',{name:'保存草稿',exact:true}).click()]);
      expect(taxChange.status(),await taxChange.text()).toBe(409);
      expect(await taxChange.text()).toContain('财务审核通过');
      await checkCostOnly('57.00','64.41','18.76',true);
      expect(await panel.locator('.cr-design').innerText()).toContain('财务初审通过，待伍云峰终审');
      const verified=(await db.query('SELECT snapshot FROM digital_cost_reviews WHERE review_id=$1',[current.id])).rows[0].snapshot;
      expect(verified).toMatchObject({orderCost:'3824',profit:'18.76',net:'57',gross:'64.41'});
      await expect(quotes.financeCosts.decide(f.people.owner!,current.id,{action:'approve'},true)).rejects.toMatchObject({statusCode:403});
      expect((await reviewer.page.request.post(h.base+'/api/digital-production/cost-reviews/'+current.id+'/final-decision',{data:{action:'approve'}})).status()).toBe(403);
      await finish(current.id,'return');
      await checkCostOnly('57.00','64.41','18.76');
      expect(await panel.locator('.cr-design').innerText()).toContain('终审已退回');
      await panel.getByLabel('另加损耗').fill('0.40');
      await perform('保存成本修改');
      const fresh=await send();
      expect(fresh).toMatchObject({revision:3,cost:'38.14',orderCost:'3814',net:'57',gross:'64.41',confirmationVersion:ack.version});
      const amendments=page.getByRole('region',{name:'订单生产信息增减',exact:true});
      await amendments.locator(':scope > summary').click();
      await amendments.locator('.amend-item').filter({hasText:'TEST 纽扣'}).getByText('补每件用量').click();
      await amendments.getByLabel(/每件用量（粒）/).fill('4');
      await reviewer.page.goto(h.base+'/ui/finance/cost-reviews?review='+fresh.id);
      await reviewer.page.getByText('初审通过',{exact:true}).click();
      await reviewer.page.getByText(/核价 v3 · 待伍云峰终审/).waitFor();
      await finish(fresh.id,'approve');
      const [delayed]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/production-material')&&r.request().method()==='PUT'),
       amendments.getByRole('button',{name:'确认补每件用量',exact:true}).click()]);
      expect(delayed.status(),await delayed.text()).toBe(409);
      await amendments.getByText(/核价已终审通过/).first().waitFor();
      await page.reload();
      await amendments.locator(':scope > summary').click();
      await amendments.getByText(/核价已终审通过/).first().waitFor();
      expect(await amendments.locator('.amend-item').filter({hasText:'TEST 纽扣'}).innerText()).toContain('每件 2粒');
      expect(await amendments.getByRole('button',{name:/新增|取消使用|更换|补每件用量/}).count()).toBe(0);
      await amendments.screenshot({path:join(evidence,'locked-material.png')});
      const changed=await read();
      expect(changed).toMatchObject({confirmedVersion:ack.version,version:fresh.version,costPrice:{state:'confirmed'}});
      await expect(quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:changed.version},randomUUID())).rejects.toThrow('财务审核通过');
      await expect(quotes.saveWorkbenchPricingDraft(designer,resource,{expectedVersion:changed.version,reviseConfirmed:true,
       input:{field:'customerUnitPrice',value:'58',tax:{basis:'excludes_tax',rate:'13'}}},randomUUID())).rejects.toThrow('财务审核通过');
      const locked={statusCode:409,code:'COST_SHEET_LOCKED'};
      const scope=await forms.readDocument(designer,sourceId,undefined,true);
      expect(scope.costLocked).toBe(true);
      const header={preview:scope.productionChange!.preview,expectedDocumentVersion:scope.version,roundNumber:1,lines:scope.productionChange!.lines};
      await expect(forms.changeProductionMaterial(designer,sourceId,{...header,materialId:button.materialId,action:'取消'},randomUUID())).rejects.toMatchObject(locked);
      await expect(forms.changeProductionCraft(designer,sourceId,{...header,action:'发起试做',step:{craftKind:'printing',sequence:1},
       workerId:paper.actorId,execution:'内部',instructions:'TEST'},randomUUID())).rejects.toMatchObject(locked);
      expect((await quotes.read(ie,resource)).rows.find(r=>r.rowId===ieRow.rowId)?.canEditPrice).toBe(false);
      await expect(quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:changed.version,unitPrice:'16'},randomUUID())).rejects.toMatchObject(locked);
      const maker={...paper,actorId:bonding.id,actorRoles:['bonding_worker']},detail=await quotes.readSecondaryCraft(maker,resource,press.rowId);
      expect(detail.canEdit).toBe(false);
      await expect(quotes.writeSecondaryCraft(maker,resource,press.rowId,'submit',{expectedVersion:detail.version,
       mode:'in_house',supplierId:null,unitPrice:'4',unit:'件',applicableQuantity:null,note:'TEST',attachmentIds:[]},randomUUID())).rejects.toMatchObject(locked);
      const tech=new DevelopmentTechnicalService(db,true),state=await tech.read(paper,sourceId);
      const latest=state.artifacts[0]!;
      expect(state.lockedFabricUsages).toEqual(usage);
      await expect(tech.saveArtifact(paper,sourceId,{taskId:record.task_id,scopeRef:'整款',expectedVersion:latest.version,expectedDocumentVersion:scope.version,
       body:{...latest.body,consumptionRows:[{...usage[0]!,consumption:'0.90'},usage[1]!]},action:'publish'},randomUUID())).rejects.toMatchObject(locked);
      expect(await read()).toMatchObject({version:fresh.version,confirmedVersion:ack.version,document:changed.document});
      expect((await forms.read(designer,sourceId)).version).toBe(scope.version);
      console.log('Final lock',sourceId,fresh.id,'stale material 409 / cost / price / craft / IE / bonding / paper preserved');
      expect(changed.costReviews).toHaveLength(3);
      expect(changed.costReviews![0]).toMatchObject({status:'approved',id:fresh.id,net:'57',gross:'64.41'});
      expect(changed.costReviews![1]).toMatchObject({status:'returned',id:current.id,reason:'TEST 复核损耗'});
      expect(changed.canRevisePrice).not.toBe(true);
      const rootRead=await quotes.read(f.root,resource);
      expect(rootRead).toMatchObject({costPrice:{state:'confirmed'},canConfirm:true});
      const rootTab=await open(f.root.actorId,path);
      try{
       const view=rootTab.page,card=view.getByRole('region',{name:'对客户报价表',exact:true});
       await card.locator(':scope > summary').click();
       await card.getByRole('button',{name:'修改报价',exact:true}).click();
       await card.getByLabel('不含税价（元/件）',{exact:true}).fill('58');
       const [edited]=await Promise.all([view.waitForResponse(r=>r.url().endsWith('/workbench-pricing')&&r.request().method()==='PUT'),
        card.getByRole('button',{name:'保存草稿',exact:true}).click()]);
       expect(edited.status(),await edited.text()).toBe(200);
       const updated=await read();
       expect(updated.version).toBe(changed.version);
       expect(updated.canConfirm).toBe(false);
       expect(updated.confirmedVersion).toBe(ack.version);
       expect(updated.costPrice?.state).toBe('changed');
       expect(updated.costReviews![0]).toMatchObject({status:'approved',id:fresh.id,net:'57',gross:'64.41',orderCost:'3814'});
       console.log('Root revised price draft, approved snapshot retained',fresh.id);
      }finally{await rootTab.close();}
      console.log('B4',sourceId,style,'40 + 60 | 3844 | old 56 + tax = 63.28 | new 57 draft | blocked',evidence);
     }finally{await reviewer.close();}
     return;
    }
    expect(first).toMatchObject({revision:1,cost:'38.44',net:'56',gross:'63.28',pieces:null,orderCost:null});
    const report='/ui/finance/cost-reviews';
    const f1=await open(finance.id,'/ui/my-tasks'),fp=f1.page;
    try{
     const work=fp.locator('.my-todo-row').filter({hasText:style});
     await work.waitFor();expect(await work.count()).toBe(1);
     await fp.screenshot({path:join(evidence,'finance-inbox.png'),fullPage:true});
     const [receipt]=await Promise.all([fp.waitForResponse(r=>r.url().endsWith('/'+first.id+'/read')),
      work.getByText('审核成本核价单 · '+style,{exact:false}).first().click()]);
     expect(receipt.ok()).toBe(true);
     await fp.getByText('退回设计师',{exact:true}).waitFor();
     expect((await db.query('SELECT production_order_id FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows).toHaveLength(0);
     expect(fp.url()).toContain(first.id);
     const item=h.base+'/api/digital-production/cost-reviews/'+first.id;
     const snapshot=(await (await fp.request.get(item)).json()).snapshot;
     expect(await fp.getByRole('region',{name:'送审金额'}).locator('dd').allTextContents()).toEqual(['¥56.00','¥38.44','¥17.56','—']);
     expect(await fp.getByRole('region',{name:'送审金额'}).innerText()).toContain('未下单');
     const parent=(await db.query('SELECT original_source_id FROM digital_development_inherited_files WHERE source_id=$1 AND attachment_id=$2',[sourceId,snapshot.image])).rows[0].original_source_id;
     expect(parent).not.toBe(sourceId);
     expect(await quotes.financeCosts.matchesImage(snapshot,{attachmentId:randomUUID(),entityId:sourceId})).toBe(false);
     expect(await quotes.financeCosts.matchesImage({...snapshot,sourceId:randomUUID()},{attachmentId:snapshot.image,entityId:parent})).toBe(false);
     const control=new DigitalProductionTaskService(db);
     await control.controlResource(designer,resource,'pause','TEST 暂停核价',randomUUID());
     expect((await fp.request.post(item+'/decision',{data:{action:'approve'}})).status()).toBe(409);
     await control.controlResource(designer,resource,'resume','TEST 继续核价',randomUUID());
     await fp.getByLabel('退回明细').selectOption({value:confirmed.document.rows.find((r:{category:string})=>r.category==='另加损耗').rowId});
     await fp.getByLabel('退回原因').fill('请核实损耗');
     await fp.getByText('退回设计师',{exact:true}).click();
     await fp.locator('.cr-reason').waitFor();
     await page.reload();await enter();
     expect(await panel.locator('.cr-returned').innerText()).toContain('另加损耗');
     expect(await panel.locator('.cr-reason').innerText()).toContain('请核实损耗');
     await panel.getByLabel('另加损耗').fill('0.50');
     await perform('保存成本修改');
     await checkCostOnly('56.00','63.28','17.76');
     const again=await send();
     expect(again).toMatchObject({revision:2,cost:'38.24',confirmationVersion:first.confirmationVersion});
     await fp.goto(h.base+report);
     await fp.getByLabel('搜索核价单').fill(style);
     await fp.locator('.cr-row').filter({hasText:style}).click();
     await fp.locator('.cr-sheet').waitFor();
     expect(await fp.locator('.cr-detail').innerText()).toContain('38.44 → 38.24');
     const tab2=await open(second.id,report+'?review='+again.id);
     try{
      await tab2.page.getByLabel('退回明细').selectOption({index:1});
      await tab2.page.getByLabel('退回原因').fill('旧页');
      await fp.getByText('初审通过',{exact:true}).click();
      await fp.getByText(/核价 v2 · 待伍云峰终审/).waitFor();
      await tab2.page.getByText('退回设计师',{exact:true}).click();
      await tab2.page.getByText(/核价 v2 · 待伍云峰终审/).waitFor();
     }finally{await tab2.close();}
     await finish(again.id,'approve');
     await fp.reload();await fp.getByText(/核价 v2 · 已通过/).waitFor();
     const summary=await db.query('select * from digital_cost_decisions where review_id=$1',[again.id]);
     expect(summary.rows).toHaveLength(1);expect(summary.rows[0].returned_row).toBeNull();
     await fp.screenshot({path:join(evidence,'approved.png'),fullPage:true});
     const output=h.base+'/api/digital-production/cost-reviews/'+again.id;
     for(const ext of ['image','excel'])expect.soft((await fp.request.get(output+'/'+ext)).status(),ext).toBe(200);
     await fp.locator('.cr-detail img').evaluate(async el=>{await (el as HTMLImageElement).decode();});
     const excel=async()=>{const [file]=await Promise.all([fp.waitForEvent('download'),fp.getByText('导出 Excel').click()]);return file;};
     await (await excel()).saveAs(join(evidence,'review.xlsx'));
     await fp.evaluate(()=>{window.print=()=>{};});
     await fp.getByText('打印内部 A4').click();
     await fp.locator('.cr-print img').evaluate(async el=>{await (el as HTMLImageElement).decode();});
     await fp.pdf({path:join(evidence,'internal.pdf'),preferCSSPageSize:true,printBackground:false});
     await fp.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
     const xlsx=join(evidence,'review.xlsx');
     const {readSheet}=await import('read-excel-file/node');
     const rows=await readSheet(xlsx);
     expect(rows[0]?.[0]).toBe('成本核价单');
     expect.soft(rows[4]?.[1]).toBe('复版');
     expect.soft(rows[3]?.[1]).toBe('宝蓝');
     expect(rows[4]?.[4]).toBe(38.24);
     expect(rows[5]?.[1]).toBe(17.76);
     expect(rows[6]?.[1]).toBe(56);expect(rows[6]?.[5]).toBe(63.28);
     const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
     const job=pdf.getDocument({data:new Uint8Array(await readFile(join(evidence,'internal.pdf')))});
     try{
      const doc=await job.promise;
      expect(doc.numPages).toBe(1);
      const firstPage=await doc.getPage(1),content=await firstPage.getTextContent();
      const body=content.items.map(i=>'str' in i?i.str:'').join('');
      expect.soft(body.replace(/\s/g,'')).toContain('板类复版');
      expect.soft(body).toContain('宝蓝');
      for(const amount of ['38.24','17.76','63.28','13%'])expect(body).toContain(amount);
      const ops=await firstPage.getOperatorList();
      expect(ops.fnArray.includes(pdf.OPS.paintImageXObject)||ops.fnArray.includes(pdf.OPS.paintInlineImageXObject)).toBe(true);
     }finally{await job.destroy();}
     const changed=await catalog.changeReferencePricing(f.root,original!.id,{expectedVersion:1,profile,
      referencePricing:{amount:'1.80',unit:'粒'},reason:'TEST 新版目录价'},randomUUID());
     expect(changed.version).toBe(2);
     const config=await open(h.f.people['production-management']!.actorId,'/ui/digital-cockpit?workspace=settings&fullApp=1');
     try{
      await config.page.getByRole('tab',{name:'核价默认费用'}).click();
      await config.page.getByLabel('裁剪',{exact:true}).fill('1.20');
      await config.page.getByRole('button',{name:'保存默认费用'}).click();
      await config.page.getByText('已保存，仅新款使用本版费用。').waitFor();
     }finally{await config.close();}
     await fp.reload();await fp.locator('.cr-sheet').waitFor();
     const frozen=join(evidence,'frozen.xlsx');
     await (await excel()).saveAs(frozen);
     expect((await readFile(frozen)).equals(await readFile(xlsx))).toBe(true);
     const session=(await f1.context.cookies()).find(c=>c.name==='dx_rework_session');
     expect(session?.value).toBeTruthy();
     await verifyOutput!(h,again.id,session!.value,png!,await readFile(frozen));
     const query=h.base+'/api/digital-production/cost-reviews/'+again.id;
     expect((await (await fp.request.get(query)).json()).snapshot.image).toBe(doc.files[0]!.attachmentId);
     const originalImage=await fp.request.get(query+'/image');
     expect((await sharp(await originalImage.body()).raw().toBuffer()).equals(await sharp(png!).raw().toBuffer())).toBe(true);
     await fp.goto(h.base+'/ui/my-tasks');
     await fp.getByText('个人任务',{exact:true}).waitFor();
     expect(await fp.getByText('审核成本核价单 · '+style,{exact:false}).count()).toBe(0);
     await checkCostOnly('56.00','63.28','17.76',true);
     expect(await panel.locator('.cr-design').innerText()).toContain('终审通过');
     for(const role of ['warehouse_receiver','finance_read','factory_payables']){
      const other=Object.values(f.people).find(person=>person.actorRoles.includes(role))?.actorId??(await h.dedicated(role)).id;
      const denied=await open(other,'/ui/my-tasks');
      try{
       const api=h.base+'/api/digital-production/cost-reviews';
       for(const suffix of ['?status=approved','/'+again.id,'/'+again.id+'/excel','/'+again.id+'/image']){
        const response=await denied.page.request.get(api+suffix);
        expect(response.status(),role+suffix).toBe(403);
        expect(await response.text()).not.toContain(style);
       }
       expect((await denied.page.request.post(api+'/'+again.id+'/decision',{data:{action:'approve'}})).status()).toBe(403);
      }finally{await denied.close();}
     }
     console.log('B4',sourceId,'no PO',first.id,again.id,again.cost,again.net,again.gross,evidence);
    }catch(error){console.log('finance',fp.url(),(await fp.locator('body').innerText()).slice(-750),h.requests.slice(-3),h.errors);throw error;}
    finally{await f1.close();}
    return;
   }
   expect((await forms.read(designer,sourceId)).document?.materials.find(m=>m.materialId===button.materialId)?.designerUsage).toBe('2');
   await expect(quotes.saveDesignCosts(designer,resource,prior,randomUUID())).rejects.toMatchObject({statusCode:409});
   await page.reload();await enter();
   await panel.getByLabel('另加损耗').fill('0.50');
   const reduced=await perform('保存成本修改');
   expect(reduced.confirmedVersion).toBe(confirmed.version);
   expect((await quotes.workbenchPreview(designer,resource)).unitCost).toBe('38.24');
   const historical=await quotes.originalVersion(designer,resource,confirmed.quoteId,confirmed.version);
   expect(historical.confirmedPricing?.cost).toBe('38.44');
   expect(historical.costSheet?.loss).toBe('0.70');
   await page.reload();await enter();
   await panel.getByLabel('裁剪金额').fill('1.20');
   await panel.getByLabel('移除运输费').click();
   await panel.getByRole('button',{name:'＋ 增加费用'}).click();
   await panel.getByLabel('费用名称 5').fill('测试附加费');
   await panel.getByLabel('测试附加费金额').fill('0.10');
   await perform('保存成本修改');
   const saved=await read();
   expect(saved.costSheet?.fees.map(r=>r.name)).toEqual(['缝纫线','纸箱','装箱','裁剪','测试附加费']);
   expect((await quotes.workbenchPreview(designer,resource)).unitCost).toBe('38.24');
   expect((await db.query('SELECT count(*) FROM digital_quotation_versions WHERE quote_id=$1',[confirmed.quoteId])).rows[0].count).toBe('1');
   console.log('B3',sourceId,order!.productionOrderId,'100 × 38.44 = 3844 | 56 → 63.28 | 38.24 | frozen',confirmed.version,evidence);
   const current=await read();
   await quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:current.version,
    expectedDocumentVersion:current.costSheet!.expectedDocumentVersion,usages:[]},randomUUID());
   const checkCost=async(expected:string)=>{
    const actual=await quotes.workbenchPreview(designer,resource);
    if(actual.unitCost!==expected)console.log('B3 discrepancy',actual.unitCost,(await read()).document?.rows.map(r=>[r.name,r.unitPrice,r.consumption]));
    expect(actual.unitCost).toBe(expected);
   };
   await checkCost('38.44');
   const scope=await forms.readDocument(designer,sourceId,undefined,true),lines=scope.productionChange!.lines;
   const vendor=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-B3-M',supplierName:'TEST-B3-M',supplierType:'fabric',changeReason:'TEST 选商'}));
   const item={...material('TEST 黑纽扣','辅料','0.35','粒','160'),category:'辅料' as const,designerUsage:'4',supplier:'TEST-B3-M',supplierReference:vendor,
    available:false,designerHasMaterial:true,samplePurpose:'车缝' as const};
   const add={preview:scope.productionChange!.preview,expectedDocumentVersion:scope.version,roundNumber:1,lines,
    lineIds:[lines.find(l=>l.color==='黑')!.lineId],action:'增加' as const,material:item};
   const stale=await read();
   await expect(quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:stale.version,
    expectedDocumentVersion:scope.version,impact:'x'.repeat(64),usages:[{materialId:button.materialId,usage:'3'}]},randomUUID())).rejects.toThrow(/收发/);
   await forms.changeProductionMaterial(designer,sourceId,add,randomUUID());
   await expect(quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:stale.version,expectedDocumentVersion:scope.version},randomUUID())).rejects.toMatchObject({statusCode:409});
   await checkCost('39');
   const latest=await forms.readDocument(designer,sourceId,undefined,true);
   const blackButton=latest.document!.materials.find(m=>m.name===item.name)!.materialId;
   const edit={preview:latest.productionChange!.preview,expectedDocumentVersion:latest.version,roundNumber:1,lines,
    materialId:blackButton,action:'补每件用量' as const,usage:'3'};
   const staleSheet=await read();
   await forms.changeProductionMaterial(designer,sourceId,edit,randomUUID());
   await checkCost('38.86');
   await expect(quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:staleSheet.version,
    expectedDocumentVersion:latest.version,usages:[{materialId:blackButton,usage:'5'}]},randomUUID())).rejects.toMatchObject({statusCode:409});
   const amended=await read();
   await quotes.saveDesignCosts(designer,resource,{...prior,expectedVersion:amended.version,impact:amended.costSheet!.impact,
    expectedDocumentVersion:amended.costSheet!.expectedDocumentVersion,usages:[{materialId:blackButton,usage:'4'}]},randomUUID());
   await checkCost('39');
   expect((await forms.read(designer,sourceId)).document?.materials.find(m=>m.materialId===blackButton)?.designerUsage).toBe('4');
   await expect(forms.changeProductionMaterial(designer,sourceId,{...edit,usage:'6'},randomUUID())).rejects.toMatchObject({statusCode:409});
   const technical=new DevelopmentTechnicalService(db,true);
   for(const round of [2,3]){
    const first=await forms.read(designer,sourceId),priorQuote=await read();
    // Prepare just the already opened round. Publication is the real paper action.
    await historicalBoardPublicationFixture(db,designer,sourceId,{basedOnRound:round-1,document:first.document!,
     origin:'客户新增要求',customerComment:'',internalProblem:'',explanation:'',categories:['尺寸'],affectedNodes:['纸样','裁板','车板'],
     outputKind:'整件样板',boardBrief:{basisVersion:first.version,note:'TEST 再版',references:[],uploads:[]}});
    expect((await read()).pendingPatternRound).toBe(round);
    const reference=(await technical.read(paper,sourceId,round)).fabricReference!;
    expect(reference.map(r=>r.consumption)).toEqual([round===2?'0.84':'0.90','0.30']);
    const next=await forms.read(designer,sourceId);
    const issued=await publishedTechnicalFixture(db,f.root,sourceId,next.document!,next.version,paper.actorId,undefined,undefined,round,reference,'save');
    expect((await read()).pendingPatternRound).toBe(round);
    const task=(await db.query('SELECT task_id FROM digital_development_artifact_versions WHERE artifact_set_id=$1',[issued!.artifactSetId])).rows[0];
    const fresh=await open(paper.actorId,`/ui/digital-production?task=${task.task_id}&taskView=handle`);
    try{
     const field=fresh.page.getByLabel('第1项单件用量');
     if(round===2)await field.fill('0.90');
     else expect(await field.inputValue()).toBe('0.90');
     const [response]=await Promise.all([fresh.page.waitForResponse(r=>r.url().endsWith('/technical/artifacts')&&r.request().method()==='POST'),
      fresh.page.getByRole('button',{name:'发布技术成果',exact:true}).click()]);
     expect(response.status(),await response.text()).toBe(200);
    }finally{await fresh.close();}
    await checkCost('39.75');
    const after=await read();
    expect(after.costSheet?.roundNumber).toBe(round);
    expect(after.pendingPatternRound).toBeUndefined();
    if(round===3)expect(after.version).toBe(priorQuote.version);
    console.log('B3 paper',round,after.version,after.document?.rows.map(r=>[r.name,r.unitPrice,r.consumption]));
   }
  }catch(error){console.log((await tab.page.locator('body').innerText()).slice(-1300),evidence);throw error;}
  finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
}
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import type {ProductionReadinessState} from '@dx-rework/contracts/production-readiness';

(url?it:it.skip).each([true,false])('B5-A 05-05~11 并发预投、正式财审、分 PO 和仓库在途，先下单 %s',async(orderFirst)=>{
 await purchaseWorkflow(orderFirst,false);
},240000);

(url?describe:describe.skip)('B5-A 采购换算与原投料入口',()=>{
 it('按米算用量按码采购填入余量可保存且重开不留尾差',async()=>{
  const initial={quantity:'',lineId:'',unit:'码'};
  expect(purchaseDraft(initial,'91.863517060367')).toEqual({...initial,quantity:'91.863518'});
  expect(purchaseDraft(initial,'0.000000001').quantity).toBe('0.000001');
  expect(purchaseDraft(initial,'4').quantity).toBe('4');
  await purchaseWorkflow(true,true);
 },240000);
});
(url?it:it.skip)('B5-A 033 原开发色不命中正式 PO，沿用财审整单和已购30米',async()=>{
 await purchaseWorkflow(true,false,true);
},420000);
(url?describe:describe.skip)('B5-A 033 分 PO',()=>{
 it('分 PO 投料和实收后，验布只采用原财审范围内的实收批次',async()=>{
  await purchaseWorkflow(true,false,false,true);
 },240000);
});
(url?it:it.skip)('B5-A 033 纯开发已终审，转预下单再转正式只补原范围，不改价或换料',async()=>{
 await purchaseWorkflow(true,false,true,false,true);
},420000);
(url?describe:describe.skip)('成本核价转正式订单',()=>{
 it('终审锁价：复版后首次确认正式订单按原轮次核价，不改变材料和已审金额',async()=>{
  await purchaseWorkflow(true,false,true,false,true,'before');
 },420000);
 it('终审锁价：终审后同材料同用量复版，第一次正式下单只增加 PO 范围',async()=>{
  await purchaseWorkflow(true,false,true,false,true,'after');
 },420000);
});
(url?it:it.skip)('009 蓝色专用配布按批准余额分批预投，原 PO 实收',async()=>{
 await purchaseWorkflow('advance-blue',false);
},240000);

async function purchaseWorkflow(orderFirst:boolean|'advance-blue',yards:boolean,sharedColor=false,perPo=false,reviewedFirst=false,revised?:'before'|'after'){
 const evidence=await mkdtemp(join(tmpdir(),'dx-b5-formal-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,merchandiserWorkbench:true,workbenchNumberedCreation:sharedColor||perPo||orderFirst==='advance-blue',accessCatalog:true});
 const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,paper=f.people['pattern-room-worker']!,merch=f.people.merchandiser!,warehouse=f.people.warehouse!;
 const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
 const service=new ProductionReadinessService(db);
 try{
  await prepareRewashSettings(f);
  const style='TEST-B5-'+randomUUID().slice(0,8);
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-B5-F',supplierName:'TEST 原布厂',supplierType:'fabric',changeReason:'TEST 选商'}));
  const material=(name:string,category:'主布'|'配布',unitPrice:string)=>({
   materialId:randomUUID(),category,fabricType:'梭织' as const,label:category,supplier:'TEST 原布厂',supplierReference:supplier,name,width:'150',weight:'200',composition:'棉',consumption:'',
   color:'黑',specification:'TEST40支',quantity:'',quantityUnit:'米',pricingUnit:'米',unitPrice,requiredThisRound:true,available:true,expectedDate:null,
  });
  const units={purchase:'码',stock:'米',usage:'米'};
  const catalog=new AuxiliaryCatalogService(db,new RootAuthority(db,'anchor-test','uat-root'));
  const yardFabric=yards?await catalog.create(f.root,{name:'TEST 里布',specification:'TEST40支',auxiliaryKind:'普通辅料',
   profile:{kind:'面料',fabricType:'梭织',units,preferred:supplier.supplierId,offers:[{supplierId:supplier.supplierId,version:supplier.version,name:'TEST 原布厂',price:'12.80',units}]}
  },randomUUID()):null;
  const scoped=orderFirst==='advance-blue';
  const main=scoped?material('TEST 斜纹棉','主布','12'):sharedColor?{...material('TEST 斜纹棉','主布','12.50'),garmentColor:'宝蓝',color:'宝蓝'}:material('TEST 斜纹棉','主布','12.80'),extra=yardFabric?
   {...material('TEST 里布','配布','12.80'),garmentColor:'',quantityUnit:'码',pricingUnit:'码',unitBasis:units,auxiliaryCatalog:{id:yardFabric.id,version:1,usageUnit:'米'}}:
   {...material('TEST 里布','配布',scoped?'9':'5'),garmentColor:scoped?'蓝':perPo?'宝蓝':orderFirst?'黑':''};
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quotationMode:'automatic_v1',
   materialUsageSource:'published_pattern',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,
    primaryMerchandiserId:merch.actorId,salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})},
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[main,extra]});
  const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
  const resource={kind:'source' as const,id:sourceId};
  const published=await forms.publish(designer,sourceId,draft.version,randomUUID());
  const connection=await db.connect();
  try{
   const event=(await connection.query("SELECT id FROM audit_events WHERE action='digital_source_created' AND entity_id=$1",[sourceId])).rows[0];
   await captureTechnicalEnrollment(connection,designer.actorId,sourceId,event.id);
  }finally{connection.release();}
  const read=()=>quotes.readSnapshot(designer,resource);
  const usage=[{materialId:main.materialId,unit:'米',consumption:'0.84'},{materialId:extra.materialId,unit:'米',consumption:yards?'0.84':'0.20'}];
  await read();
  await publishedTechnicalFixture(db,f.root,sourceId,doc,published.version,paper.actorId,undefined,undefined,1,usage);
  const delivery='2027-11-30';
  const orderKey=randomUUID();
  const create=()=>identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,
   designStyleNo:style,orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:40}]},
    {formalPoNo:style+'-2',color:'蓝',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:60}]}]}),orderKey,sourceId);
  const revise=async()=>{
   const first=await forms.read(designer,sourceId);
   await historicalBoardPublicationFixture(db,designer,sourceId,{basedOnRound:1,document:first.document!,
    origin:'客户新增要求',customerComment:'',internalProblem:'',explanation:'',categories:['尺寸'],affectedNodes:['纸样','裁板','车板'],
    outputKind:'整件样板',boardBrief:{basisVersion:first.version,note:'TEST 尺寸',references:[],uploads:[]}});
   const second=await forms.read(designer,sourceId);
   await publishedTechnicalFixture(db,f.root,sourceId,second.document!,second.version,paper.actorId,undefined,undefined,2,usage);
  };
  if(revised==='before')await revise();
  const setIe=async()=>{
   const before=await read(),ieRow=before.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
   await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:before.version,unitPrice:'15.50',finishingUnitPrice:'1.00'},randomUUID());
  };
  const openPricing=async()=>{
   const tab=await h.open(designer.actorId,1240,{},'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
   const page=tab.page;page.setDefaultTimeout(18000);
   const panel=page.getByRole('region',{name:'对客户报价表',exact:true});
   await panel.locator(':scope > summary').click();
   return {page,panel,close:()=>tab.close()};
  };
  const confirmPrice=async({page,panel}:Awaited<ReturnType<typeof openPricing>>)=>{
   await panel.getByLabel('不含税价（元/件）',{exact:true}).fill('56',{timeout:30000});
   await panel.getByLabel('税率（%）',{exact:true}).fill('13');
   await panel.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
   await panel.getByLabel('确认依据',{exact:true}).fill('TEST B5 原始确认');
   const quoted=page.waitForResponse(r=>r.url().endsWith('/quotation/confirm'));
   await panel.getByRole('button',{name:'客户确认报价',exact:true}).click();
   const price=await quoted;expect(price.status(),await price.text()).toBe(200);
   return price;
  };
  let unitReview:string|undefined,unitSnapshot:string|undefined;
  const readOriginal=async()=>(await db.query<{saved:string}>('SELECT snapshot::text AS saved FROM digital_cost_reviews WHERE review_id=$1',[unitReview])).rows[0]!.saved;
  if(reviewedFirst){
   await setIe();
   const draft=await openPricing();
   try{
    await confirmPrice(draft);
    const [sent]=await Promise.all([draft.page.waitForResponse(r=>r.url().endsWith('/cost-review')),
     draft.panel.getByRole('button',{name:'提交财务审核',exact:true}).click()]);
    expect(sent.status(),await sent.text()).toBe(200);
    const id:string=(await sent.json()).costReviews[0].id;
    unitReview=id;
    await quotes.financeCosts.decide(f.root,id,{action:'approve'});
    await quotes.financeCosts.decide(await bindFixtureCraftApprover(f),id,{action:'approve'},true);
    expect((await read()).costReviews![0]).toMatchObject({status:'approved',id,net:'56',gross:'63.28',pieces:null});
    unitSnapshot=await readOriginal();
    if(revised){
     expect(JSON.parse(unitSnapshot).sheet.roundNumber).toBe(revised==='before'?2:1);
     if(revised==='after')await revise();
     const linked=await create();
     const result=await quotes.read(designer,resource);
     expect(result.canSendFormalCosts).toBe(true);
     const live=(await db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[sourceId])).rows[0]!;
     const sheet=live.assembly!.costSheet!;
     expect(sheet.roundNumber).toBe(2);
     expect(await onlyFormalScope(db,{...live,assembly:{...live.assembly!,costSheet:{...sheet,loss:'0.59'}}})).toBe(false);
     expect(await onlyFormalScope(db,{...live,document:{...live.document,rows:live.document.rows.map(row=>
      row.rowId===extra.materialId?{...row,consumption:'0.25'}:row)}})).toBe(false);
     expect(result.document!.rows.find(row=>row.rowId===extra.materialId)?.productionScope?.lines.map(l=>l.quantity)).toEqual([40]);
     await draft.page.reload();
     if(!await draft.panel.evaluate(el=>(el as HTMLDetailsElement).open))await draft.panel.locator(':scope > summary').click();
     const [sentAgain]=await Promise.all([draft.page.waitForResponse(r=>r.url().endsWith('/cost-review')),
       draft.panel.getByRole('button',{name:'提交财务审核',exact:true}).click()]);
     expect(sentAgain.status(),await sentAgain.text()).toBe(200);
     const nextId=(await sentAgain.json()).costReviews[0].id;
     await quotes.financeCosts.decide(f.root,nextId,{action:'approve'});
     await quotes.financeCosts.decide(await bindFixtureCraftApprover(f),nextId,{action:'approve'},true);
     expect((await read()).costReviews![0]).toMatchObject({status:'approved',net:'56',gross:'63.28',pieces:100});
     expect(await readOriginal()).toBe(unitSnapshot);
     expect((await identity.read(merch,linked.productionOrderId)).lines.map(l=>l.color)).toEqual(['黑','蓝']);
     await expect(setIe()).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
     return;
    }
    const added={...doc.materials[0]!,materialId:randomUUID(),category:'配布' as const,label:'配布',name:'TEST 新增配布'};
    await expect(forms.convertToPreorder(designer,sourceId,{customerCode:'PD',expectedRound:1,expectedVersion:published.version,materials:[...doc.materials,added]},randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
    await draft.page.reload();
    await draft.page.getByRole('button',{name:'先投料，转预下单',exact:true}).click();
    const convert=draft.page.getByRole('region',{name:'先投料，转预下单',exact:true});
    expect(await convert.getByRole('button',{name:'删除',exact:true}).count()).toBe(0);
    const [pre]=await Promise.all([draft.page.waitForResponse(r=>r.url().endsWith('/convert-to-preorder')),
     convert.getByRole('button',{name:'确认转预下单',exact:true}).click()]);
    expect(pre.status(),await pre.text()).toBe(200);
    console.log('Approved per-piece price 56, converted with original fabrics',sourceId,id);
   }finally{await draft.close();}
  }else{
   if(sharedColor){
    const added={...doc.materials[0]!,materialId:randomUUID(),category:'配布' as const,label:'配布',name:'TEST 新增配布',available:false,fabricType:undefined};
    await expect(forms.convertToPreorder(designer,sourceId,{customerCode:'PD',expectedRound:1,expectedVersion:published.version,materials:[...doc.materials,added]},randomUUID())).rejects.toThrow('请选择面料类型');
   }
   await forms.convertToPreorder(designer,sourceId,{customerCode:'PD',expectedRound:1,expectedVersion:published.version,materials:doc.materials},randomUUID());
  }
  const state=()=>service.read(merch,resource);
  const plan=(await state()).purchasePlan!;
  expect(plan.rows.map(x=>x.name)).toEqual([main.name,extra.name]);
  await service.assign(f.root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,
    colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 分批采购收货'},randomUUID());
  if(scoped){
   const order=await create();
   const blue=order.lines.find(l=>l.color==='蓝')!.lineId;
   const {scopedAdvanceBrowser}=await import('../helpers/scoped-advance-browser.js');
   await scopedAdvanceBrowser(h,style,blue);
   const work=await service.warehouseReceiptWork(warehouse,{kind:'order',id:order.productionOrderId});
   expect(work.filter(row=>row.materialId===extra.materialId)).toMatchObject([{lineId:blue,received:{quantity:'15'},balance:{procurementRemaining:'0'}}]);
   return;
  }
  const application={basis:plan.basis,reason:'TEST 预投30',rows:[{materialId:main.materialId,quantity:'30'}]};
  await expect(service.advance(warehouse,resource,application,randomUUID())).rejects.toMatchObject({statusCode:403});
  const submitter=orderFirst?merch:f.root;
  const pending=await service.advance(submitter,resource,application,randomUUID());
  const audit=await db.query("SELECT submitted_by,snapshot->>'merchant' AS merchant FROM digital_advance_requests WHERE source_id=$1",[sourceId]);
  expect(audit.rows).toEqual([{submitted_by:submitter.actorId,merchant:merch.actorId}]);
  const post=(s:ProductionReadinessState,n:number,key=randomUUID())=>{
   const hand=s.facts.find(x=>x.kind==='design_handover')!;
   return service.record(merch,resource,{kind:'material_investment',scopeRef:'whole',purchaseBasis:s.purchasePlan!.basis,
    investmentAddition:{recordId:hand.recordId,version:hand.version},state:'ready',expectedVersion:s.facts.find(x=>x.kind==='material_investment')?.version??0,
    recipientId:null,sourceDocumentVersion:null,occurredAt:hand.occurredAt!,note:'TEST',evidenceIds:[],
    quantities:[{name:main.name,materialId:main.materialId,quantity:n,unit:'米',lineId:null}]},key);
  };
  await expect(post(pending,20)).rejects.toMatchObject({statusCode:409});
  expect(await service.warehouseReceiptWork(warehouse,resource)).toHaveLength(0);
  const rid=pending.purchasePlan!.requests[0]!.id;
  await expect(quotes.financeCosts.decideAdvance(merch,rid,{action:'approve'})).rejects.toMatchObject({statusCode:403});
  await quotes.financeCosts.decideAdvance(f.root,rid,{action:'approve'});
  const allowed=await state();
  await expect(post(allowed,31)).rejects.toMatchObject({statusCode:409});
  const keys=[randomUUID(),randomUUID()];
  const writes=await Promise.allSettled(keys.map(k=>post(allowed,20,k)));
  expect(writes.filter(x=>x.status==='fulfilled'),JSON.stringify(writes.map(x=>x.status==='rejected'?String(x.reason):x.status))).toHaveLength(1);
  const first=await post(allowed,20,keys[writes.findIndex(x=>x.status==='fulfilled')]);
  expect(first.purchasePlan!.rows[0]?.remaining).toBe('10');
  const pre=orderFirst?await post(first,10):first;
  expect(pre.purchasePlan!.rows[0]?.remaining).toBe(orderFirst?'0':'10');
  const receive=async(n:string,subject:{kind:'order'|'source';id:string}=resource)=>{
   const work=await service.warehouseReceiptWork(warehouse,subject);
   const current=work.find(r=>r.materialId===main.materialId)!;
   await service.recordWarehouseReceiptBatch(warehouse,subject,{kind:'fabric_receipt',scopeRef:'whole',materialId:main.materialId,
    lineId:null,unit:'米',supplierId:current.basis.supplierId,investment:current.purchase.original,
    materialFingerprint:current.basis.adoptedRef,expectedReceiptVersion:current.receiptVersion??0,quantity:n,occurredAt:new Date().toISOString(),
    note:'TEST 实收',evidenceIds:[await f.image(warehouse)]},randomUUID());
  };
  await receive('20');
  if(!reviewedFirst)await setIe();
  const created=orderFirst?await create():null;
  const currentQuote=await quotes.read(designer,resource);
  if(orderFirst&&!yards&&!perPo)expect(currentQuote.document!.rows.find(r=>r.rowId===extra.materialId)?.productionScope?.lines.map(x=>x.quantity)).toEqual([40]);
  const tab=await openPricing();
  const {page,panel}=tab;
  try{
   const price=reviewedFirst?null:await confirmPrice(tab);
   if(reviewedFirst){
    expect(currentQuote.costReviews![0]).toMatchObject({status:'approved',id:unitReview,net:'56',pieces:null});
    expect(currentQuote.canSendFormalCosts).toBe(true);
    const stored=(await db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[sourceId])).rows[0]!;
    expect(await onlyFormalScope(db,stored)).toBe(true);
    // Reject another unit basis even when PO IDs and the declared version match.
    for(const change of [{unitPrice:'5.10'},{supplier:'TEST 新供应商'},{consumption:'0.21'},{productionScope:undefined}]){
     const rows=stored.document.rows.map(row=>row.rowId===extra.materialId?{...row,...change}:row);
     expect(await onlyFormalScope(db,{...stored,document:{...stored.document,rows}})).toBe(false);
    }
    expect(await onlyFormalScope(db,{...stored,confirmed_version:stored.confirmed_version!+1})).toBe(false);
    expect(await onlyFormalScope(db,{...stored,version:stored.version+1})).toBe(false);
    await expect(setIe()).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
    expect(currentQuote.canEditCosts).not.toBe(true);
    expect(currentQuote.canRevisePrice).not.toBe(true);
    await panel.locator('.cr-design').waitFor();
    expect(await panel.getByRole('button',{name:'修改报价',exact:true}).count()).toBe(0);
   }
   if(price&&sharedColor&&created){
    const {designElectronicBases,electronicQuotes}=await import('../../apps/api/src/production-platform/development-electronic-handover.js');
    const current={id:created.productionOrderId,version:1,customer:'PD'};
    const receipt=async()=> (await designElectronicBases(db,sourceId,{version:published.version,document:doc},current)).find(b=>b.kind==='quotation');
    const original=await receipt();expect(original?.version).toBe((await price.json()).version);
    await panel.getByRole('button',{name:'＋ 添加',exact:true}).click();
    await panel.getByLabel('另加损耗').fill('0.50');
    const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/design-costs')&&r.request().method()==='PUT'),panel.getByRole('button',{name:'保存成本修改',exact:true}).click()]);
    expect(saved.status(),await saved.text()).toBe(200);expect((await saved.json()).version).toBeGreaterThan(original!.version);expect(await receipt()).toEqual(original);
    const pairs=[{orderId:current.id,sourceId}];
    expect(await electronicQuotes(db,pairs)).toEqual([{orderId:current.id,version:original!.version,quote_id:original!.id}]);expect(await electronicQuotes(db,[{...pairs[0]!,customer:'OTHER'}])).toEqual([]);
    const client=await db.connect();try{await client.query('BEGIN');
     for(const patch of [{customerUnitPrice:'57'},{input:{tax:{basis:'includes_tax',rate:'13'}}},{input:{tax:{basis:'excludes_tax',rate:'9'}}}]){
      await client.query(`INSERT INTO digital_quotation_pricing_drafts(quote_id,actor_id,quote_version,pricing,updated_at)
       SELECT v.quote_id,$2,v.version+1,v.workbench_pricing||$3::jsonb,now() FROM digital_quotation_versions v WHERE v.quote_id=$1 AND v.version=$4
       ON CONFLICT(quote_id,actor_id) DO UPDATE SET pricing=EXCLUDED.pricing,quote_version=EXCLUDED.quote_version`,[original!.id,designer.actorId,patch,original!.version]);
      expect(await electronicQuotes(client,pairs)).toEqual([]);
     }
    }finally{await client.query('ROLLBACK');client.release();}
   }
   const [sent]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/cost-review')),
    panel.getByRole('button',{name:'提交财务审核',exact:true}).click()]);
   expect(sent.status(),await sent.text()).toBe(200);
   const id=(await sent.json()).costReviews[0].id;
   const final=await bindFixtureCraftApprover(f);
   await Promise.all([1,2].map(()=>quotes.financeCosts.decide(f.root,id,{action:'approve'})));
   expect((await db.query('SELECT 1 FROM digital_cost_decisions WHERE review_id=$1',[id])).rowCount).toBe(0);
   if(created){
    const goal={kind:'order' as const,id:created.productionOrderId};
    expect((await service.read(merch,goal)).purchasePlan?.mode).not.toBe('formal');
   }
   await Promise.all([1,2].map(()=>quotes.financeCosts.decide(final,id,{action:'approve'},true)));
   expect((await db.query('SELECT 1 FROM digital_cost_decisions WHERE review_id=$1',[id])).rowCount).toBe(1);
   if(!reviewedFirst&&sharedColor&&created){
    const {orderReviewProgress}=await import('../../apps/api/src/production-platform/cost-review-basis.js');
    const {latestCostReview}=await import('../../apps/api/src/production-platform/purchase-plan.js');
    const client=await db.connect();
    try{
     await client.query('BEGIN');
     const pending=randomUUID();
     await client.query(`INSERT INTO digital_cost_reviews(review_id,quote_id,confirmation_version,revision,source_id,submitted_by,submitted_at,snapshot)
      SELECT $2,quote_id,confirmation_version,revision+1,source_id,submitted_by,now(),snapshot FROM digital_cost_reviews WHERE review_id=$1`,[id,pending]);
     const check=async()=>{
      expect((await client.query(orderReviewProgress,[created.productionOrderId])).rows[0]?.revision).toBe(1);
      expect((await latestCostReview(client,sourceId))?.review_id).toBe(id);
     };
     await check();
     await client.query("INSERT INTO digital_cost_decisions(review_id,decided_by,decided_at,returned_row,reason) VALUES ($1,$2,now(),'test','TEST')",[pending,f.root.actorId]);
     await check();
    }finally{await client.query('ROLLBACK');client.release();}
   }
  }catch(error){console.log('designer',(await page.locator('body').innerText()).slice(-950),h.errors);throw error;}
  finally{await tab.close();}
  if(reviewedFirst){
   const q=await read();
   expect(q.costReviews).toHaveLength(2);
   expect(q.costReviews![0]).toMatchObject({revision:2,status:'approved',pieces:100,net:'56',gross:'63.28',confirmationVersion:q.confirmedVersion});
   expect(q.costReviews![1]).toMatchObject({id:unitReview,status:'approved',pieces:null,net:'56',gross:'63.28',confirmationVersion:q.confirmedVersion});
   expect(q.canEditCosts).not.toBe(true);
   expect(q.canRevisePrice).not.toBe(true);
   expect(q.canSendFormalCosts).not.toBe(true);
   expect(await readOriginal()).toBe(unitSnapshot);
   console.log('Original unit approval retained; formal 40+60 allocation approved',q.costReviews![0].id);
  }
  const order=created??await create();
  expect((await create()).productionOrderId).toBe(order.productionOrderId);
  await expect(post(pre,10)).rejects.toMatchObject({statusCode:409});
  const target={kind:'order' as const,id:order.productionOrderId};
  if(sharedColor){
   const hand=pre.facts.find(x=>x.kind==='design_handover')!;
   const renewed=await service.record(designer,resource,{kind:'design_handover',scopeRef:'whole',expectedVersion:hand.version,state:'ready',
    occurredAt:hand.occurredAt!,note:'TEST 同原料正式交接',quantities:[],evidenceIds:[],sourceDocumentVersion:published.version,recipientId:merch.actorId},randomUUID());
   expect(renewed.facts.find(x=>x.kind==='design_handover')?.version).toBe(2);
  }
  const after=await service.read(merch,target);
  console.log('B5 order',order.productionOrderId,after.purchasePlan?.mode,after.purchasePlan?.warning,after.purchasePlan?.rows);
  if(!orderFirst){
   expect(after.purchasePlan).toMatchObject({mode:'formal',total:'1175.2',rows:[{requested:'84',invested:'20',remaining:'64'},{requested:'20',remaining:'20'}]});
   return;
  }
  if(yards)expect(after.purchasePlan).toMatchObject({mode:'formal',total:'2251.05',rows:[{remaining:'54'},{requested:'91.863518',amount:'1175.85'}]});
  else if(perPo)expect(after.purchasePlan).toMatchObject({mode:'formal',total:'1175.2',rows:[{requested:'84'},{requested:'20',amount:'100'}]});
  else if(sharedColor)expect(after.purchasePlan).toMatchObject({mode:'formal',total:'1090',remainingCost:'715',rows:[{amount:'1050',requested:'84',invested:'30',remaining:'54'},{requested:'8',amount:'40'}]});
  else expect(after.purchasePlan).toMatchObject({mode:'formal',total:'1115.2',rows:[{requested:'84',invested:'30',remaining:'54'},{requested:'8',remaining:'8'}]});
  await receive('10',target);
  expect((await service.read(merch,target)).purchasePlan?.rows[0]?.remaining).toBe('54');
  const tasks=async()=>{
   const start=h.requests.length;
   const todo=await h.open(merch.actorId,1200,{},'/ui/my-tasks?q='+encodeURIComponent(style));
   try{
    const rows=todo.page.locator('a.my-todo-row').filter({hasText:'投面辅料'});
    await expect.poll(()=>h.requests.slice(start).some(r=>r.path.startsWith('/api/todos/mine?q='+style)&&r.status===200),{timeout:12000}).toBe(true);
    await todo.page.locator('a.my-todo-row').filter({hasText:'大货制单'}).first().waitFor({timeout:12000});
    console.log('跟单待办', (await todo.page.locator('body').innerText()).slice(-320));
    return await rows.count();
   }finally{await todo.close();}
  };
  const buyer=await h.open(merch.actorId,1240,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+style);
  const pp=buyer.page;pp.setDefaultTimeout(20000);
  try{
   const visual=async(kind:'queue'|'orders'|'purchase')=>{
    for(const width of [1363,390]){
     await pp.setViewportSize({width,height:width===390?844:838});
     const selector=kind==='purchase'?'.merch-buy .pp-flow':width===390?'.merch-cards article':'.merch-list tr';
     await pp.locator(selector).first().waitFor();
     if(kind!=='purchase'){
      const search=pp.getByRole('textbox',{name:'搜索订单ID、PO、客户或工厂',exact:true});
      await search.focus();
      expect(await search.evaluate(el=>getComputedStyle(el).outlineStyle==='none'||getComputedStyle(el).outlineWidth==='0px')).toBe(true);
      await search.blur();
     }
     await pp.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
     await pp.screenshot({path:join(evidence,'merch-'+kind+'-'+width+'.png')});
     const dimensions=await pp.locator('.merch-work').evaluate(el=>({
      width:document.documentElement.clientWidth,body:document.documentElement.scrollWidth,
      overflow:[...el.querySelectorAll<HTMLElement>('.merch-filters,.merch-nav,.merch-list,.merch-cards,.pp-flow')]
       .filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.className)
     }));
     expect(dimensions.body).toBeLessThanOrEqual(dimensions.width+1);
     expect(dimensions.overflow).toEqual([]);
    }
   };
   if(sharedColor){
    await pp.getByRole('button',{name:'办理本单投面辅料',exact:true}).waitFor({timeout:42000});
    await visual('queue');
    await pp.getByRole('button',{name:'查订单',exact:true}).click();
    await pp.getByRole('link',{name:'打开订单',exact:true}).first().waitFor();
    await visual('orders');
    await pp.getByRole('button',{name:'返回跟单事项',exact:true}).click();
    expect(new URL(pp.url()).searchParams.get('search')).toBe(style);
   }
   await pp.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
   const panel=pp.getByRole('region',{name:'采购清单'});
   await panel.waitFor();
   if(sharedColor){
    await pp.locator('.merch-file').getByText('选择凭证',{exact:true}).waitFor();
    await visual('purchase');
    await pp.setViewportSize({width:1363,height:838});
    expect(await panel.locator('.pp-flow tbody tr').count()).toBe(2);
    expect(await panel.locator('.pp-flow tbody tr').first().locator('.pp-stock').allTextContents()).toEqual(['—','—']);
    console.log('跟单三页截图',evidence);
   }
   await panel.screenshot({path:join(evidence,yards?'yard.png':'plan.png')});
   const invest=async()=>{
    const [response]=await Promise.all([pp.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials')),
      pp.getByRole('button',{name:'登记本次投料',exact:true}).click()]);
    expect(response.status(),await response.text()).toBe(200);
    return await response.json() as ProductionReadinessState;
   };
   const qty=pp.getByLabel('TEST 斜纹棉 · 本次采购量');
   // Already shared across black and blue: the original API forbids mixing this
   // history with PO purchases. The other fabric has no prior purchases.
   const scope=pp.getByLabel('TEST 斜纹棉 · 采购范围');
   expect(await scope.count()).toBe(0);
   expect(await panel.getByText('本单各 PO 共用',{exact:true}).first().isVisible()).toBe(true);
   if(perPo){
    const lines=after.lines;
    for(const [color,quantity] of [['黑','8'],['蓝','12']] as const){
     const line=lines.find(l=>l.color===color)!;
     await pp.getByLabel('TEST 里布 · 采购范围').selectOption(line.lineId);
     await pp.getByRole('button',{name:'一键填入余量'}).click();
     expect(await pp.getByLabel('TEST 里布 · 本次采购量').inputValue()).toBe(quantity);
     const saved=await invest();
     const approved=approvedPurchaseLineIds(after.purchasePlan,extra.materialId);
     expect(approved?.slice().sort()).toEqual(lines.map(l=>l.lineId).sort());
     const basis=saved.facts.find(f=>f.kind==='material_investment')?.investmentScopeBasis;
     expect(basis?.approvedPoLineIds?.[extra.materialId]).toEqual(approved);
     const row=(await service.warehouseReceiptWork(warehouse,target)).find(r=>r.materialId===extra.materialId&&r.lineId===line.lineId)!;
     expect(row.purchase.invested.quantity).toBe(quantity);
     await service.recordWarehouseReceiptBatch(warehouse,target,{kind:row.kind,scopeRef:row.scopeRef,materialId:row.materialId,
      lineId:row.lineId,unit:'米',supplierId:row.basis.supplierId,investment:row.purchase.original,
      materialFingerprint:row.basis.adoptedRef,expectedReceiptVersion:row.receiptVersion??0,quantity,
      occurredAt:row.purchase.investedAt,note:'TEST 实收',evidenceIds:[await f.image(warehouse)]},randomUUID());
    }
    const {readWarehouseFabricInspection}=await import('../../apps/api/src/production-platform/warehouse-fabric-report-lots.js');
    const now=new Date().toISOString();
    const inspection=await readWarehouseFabricInspection(db,target.id,now,now);
    const lots=inspection?.evidence.lots?.filter(l=>l.materialId===extra.materialId);
    console.log('033 分 PO 实收后验布',inspection?.evidence.reasons,lots,lines);
    expect(lots?.map(l=>l.lineId).sort()).toEqual(lines.map(l=>l.lineId).sort());
    const check=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?bulk='+target.id);
    try{
     const page=check.page;page.setDefaultTimeout(12000);
     await page.getByText(/^面料验布 · /).first().click();
     const report=page.getByRole('group',{name:'验布报告',exact:true});
     await report.getByRole('checkbox',{name:extra.name}).check();
     expect(await report.getByLabel('验布完成（北京时间）').count()).toBe(0);
     await report.getByRole('combobox').selectOption('合格');
     await report.getByLabel('检验情况').fill('TEST 同一里布两 PO 一份验布');
     const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/fabric-report'));
     await report.getByRole('button',{name:'保存验布报告',exact:true}).click();
     const response=await saved;
     expect(response.status(),(await response.text()).slice(0,250)).toBe(200);
     const {BulkPreparationService}=await import('../../apps/api/src/production-platform/bulk-preparation-service.js');
     const fabric=(await new BulkPreparationService(db).read(warehouse,target.id)).fabric!;
     expect(fabric.report?.receiptBatches?.map(l=>l.lineId).sort()).toEqual(lines.map(l=>l.lineId).sort());
     expect(fabric.report?.result).toBe('合格');
     expect(fabric.usable).toBe(false);
     console.log('验布实办',fabric.report?.reportId,fabric.report?.receiptBatches,fabric.usable);
    }catch(error){console.log('验布页',(await check.page.locator('body').innerText()).slice(-880),h.errors);throw error;}
    finally{await check.close();}
    return;
   }
   if(yards){
    const other=pp.getByLabel('TEST 里布 · 采购范围');
    expect(await other.locator('option').count()).toBe(3);
    await pp.getByRole('button',{name:'一键填入余量'}).click();
    expect(await qty.inputValue()).toBe('54');
    expect(await pp.getByLabel('TEST 里布 · 本次采购量').inputValue()).toBe('91.863518');
    const complete=await invest();
    expect(complete.purchasePlan?.rows[1]).toMatchObject({invested:'91.863518',remaining:'0',amount:'1175.85'});
    expect((await service.read(merch,target)).purchasePlan?.rows[1]).toMatchObject({remaining:'0',unit:'码'});
    expect(await tasks()).toBe(0);
    expect((await service.warehouseReceiptWork(warehouse,target)).find(x=>x.materialId===extra.materialId)?.purchase.invested.quantity).toBe('91.863518');
    return;
   }
   await pp.getByRole('button',{name:'一键填入余量'}).click();
   expect(await qty.inputValue()).toBe('54');
   expect(await pp.getByLabel('TEST 里布 · 本次采购量').inputValue()).toBe('8');
   if(sharedColor){
    await pp.getByLabel('TEST 里布 · 本次采购量').fill('');
    for(const width of [1363,390]){
     await pp.setViewportSize({width,height:width===390?844:838});
     const file=pp.locator('.merch-entry .merch-file');
     await file.evaluate(el=>el.scrollIntoView({block:'center'}));
     expect(await pp.getByRole('button',{name:'登记本次投料'}).isEnabled()).toBe(true);
     expect(await pp.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true);
     await pp.screenshot({path:join(evidence,'merch-submit-'+width+'.png')});
    }
    await pp.setViewportSize({width:1363,height:838});
    const purchased=await invest();
    expect(purchased.purchasePlan).toMatchObject({remainingCost:'40',rows:[{invested:'84',remaining:'0',amount:'1050'},{invested:'0',remaining:'8'}]});
    expect(purchased.purchasePlan?.rows[0]?.lines.map(l=>l.quantity)).toEqual(['33.6','50.4']);
    expect(purchased.facts.find(x=>x.kind==='material_investment')?.state).toBe('partial');
    await expect.poll(async()=>await panel.locator('.pp-flow tbody tr').first().locator('td[data-label="已采购"]').innerText()).toContain('84米');
    await pp.evaluate(()=>window.scrollTo(0,0));
    await pp.screenshot({path:join(evidence,'merch-saved-1363.png')});
    await pp.getByRole('button',{name:'一键填入余量'}).click();
    expect(await pp.getByLabel('TEST 里布 · 本次采购量').inputValue()).toBe('8');
    const complete=await invest();
    expect(complete.facts.find(x=>x.kind==='material_investment')?.state).toBe('ready');
    const receipt=await service.warehouseReceiptWork(warehouse,target);
    expect(receipt.find(x=>x.materialId===main.materialId)).toMatchObject({lineId:null,purchase:{invested:{quantity:'84'}},received:{quantity:'30'},balance:{procurementRemaining:'54'}});
    expect(receipt.filter(r=>r.materialId===extra.materialId)).toMatchObject([{poColor:'黑',purchase:{invested:{quantity:'8'}}}]);
    const wh=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive&search='+encodeURIComponent(style));
    try{
     const queue=wh.page.getByRole('region',{name:'待收料',exact:true});
     await expect.poll(async()=>await queue.innerText(),{timeout:15000}).toMatch(/84 米 \/ 30 米 \/ 54 米/);
     console.log('033 仓库原页', (await queue.innerText()).slice(-620));
     await queue.screenshot({path:join(evidence,'033-receipt.png')});
    }finally{await wh.close();}
    // Already-open same-order board. The paper worker must be able to
    // publish unchanged usage without invalidating the existing PO purchase.
    const first=await forms.read(designer,sourceId),before=await read();
    await historicalBoardPublicationFixture(db,designer,sourceId,{basedOnRound:1,document:first.document!,
     origin:'客户新增要求',customerComment:'',internalProblem:'',explanation:'',categories:['尺寸'],affectedNodes:['纸样','裁板','车板'],
     outputKind:'整件样板',boardBrief:{basisVersion:first.version,note:'TEST 尺寸',references:[],uploads:[]}});
    const next=await forms.read(designer,sourceId),technical=new DevelopmentTechnicalService(db,true);
    const frozen=(await technical.read(paper,sourceId,2)).lockedFabricUsages!;
    expect(frozen).toEqual(usage);
    const issued=await publishedTechnicalFixture(db,f.root,sourceId,next.document!,next.version,paper.actorId,undefined,undefined,2,frozen,'save');
    const row=(await db.query('SELECT task_id FROM digital_development_artifact_versions WHERE artifact_set_id=$1',[issued!.artifactSetId])).rows[0];
    const task=await h.open(paper.actorId,1165,{},'/ui/digital-production?task='+row.task_id+'&taskView=handle');
    try{
     const page=task.page;
     page.setDefaultTimeout(30000);
     const field=page.getByLabel('第1项单件用量');
     expect(await field.inputValue()).toBe('0.84');
     expect(await field.isDisabled()).toBe(true);
     const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/technical/artifacts')&&r.request().method()==='POST'),
      page.getByRole('button',{name:'发布技术成果',exact:true}).click()]);
     expect(saved.status(),await saved.text()).toBe(200);
    }finally{await task.close();}
    expect(await read()).toMatchObject({version:before.version,confirmedVersion:before.confirmedVersion,document:before.document,costSheet:{roundNumber:2}});
    const reopened=await service.read(merch,target);
    console.log('Approved paper continuity',sourceId,reopened.purchasePlan?.mode,reopened.purchasePlan?.warning);
    expect(reopened.purchasePlan).toMatchObject({mode:'formal',rows:[{invested:'84',remaining:'0'},{invested:'8',remaining:'0'}]});
    return;
   }
   await qty.fill('50');
   await pp.getByLabel('TEST 里布 · 本次采购量').fill('8');
   const partial=await invest();
   expect(partial.purchasePlan?.rows).toMatchObject([{invested:'80',remaining:'4'},{invested:'8',remaining:'0'}]);
   expect(partial.facts.find(x=>x.kind==='material_investment')?.state).toBe('partial');
   expect(await tasks()).toBe(1);
   await pp.getByRole('button',{name:'一键填入余量'}).click();
   expect(await qty.inputValue()).toBe('4');
   const complete=await invest();
   expect(complete.purchasePlan?.rows[0]).toMatchObject({invested:'84',remaining:'0'});
   expect(complete.facts.find(x=>x.kind==='material_investment')?.state).toBe('ready');
   expect(await tasks()).toBe(0);
   const warehouseRows=await service.warehouseReceiptWork(warehouse,target);
   expect(warehouseRows.find(r=>r.materialId===main.materialId)).toMatchObject({purchase:{invested:{quantity:'84'}},received:{quantity:'30'},balance:{procurementRemaining:'54'}});
   expect(warehouseRows.filter(r=>r.materialId===extra.materialId)).toMatchObject([{poColor:'黑',purchase:{invested:{quantity:'8'}}}]);
  }catch(error){console.log('buyer',pp.url(),(await pp.locator('body').innerText()).slice(-980),h.errors);throw error;}
  finally{await buyer.close();}
 }finally{await h.writeEvidence();await h.dispose();}
}

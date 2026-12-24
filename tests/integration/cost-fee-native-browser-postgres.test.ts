import {CreateSupplierSchema} from '@dx-rework/contracts';
import {historicalBoardPublicationFixture} from '../helpers/historical-board-publication-fixture.js';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {quotationExact,quotationAmount} from '@dx-rework/contracts/digital-quotation';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {confirmedIeBudgetBasis} from '../../apps/api/src/production-platform/quotation-ie-budget-basis.js';
import {workbenchCost} from '../../apps/api/src/production-platform/quotation-workbench.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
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
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await h.f.image(designer),kind:'款图'}],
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
  const pricing=await open(ie.actorId,pagePath);
  try{
   const p=pricing.page;
   await p.getByRole('link',{name:x.number,exact:true}).click();
   await p.getByRole('textbox',{name:'加工单价',exact:true}).fill('15.50');
   await p.getByRole('textbox',{name:'尾部单价',exact:true}).fill('1.00');
   const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/ie-price/'+ieRow.rowId)&&r.request().method()==='POST'),p.getByRole('button',{name:'保存加工单价'}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   await p.goto(h.base+pagePath);
   await p.getByRole('link',{name:x.number,exact:true}).click();
   expect(await p.getByRole('textbox',{name:'尾部单价',exact:true}).inputValue()).toBe('1.00');
   expect(await p.getByRole('textbox',{name:'加工单价',exact:true}).inputValue()).toBe('15.50');
  }finally{await pricing.close();}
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
   await p.getByRole('link',{name:x.number,exact:true}).click();
   const finishing=p.getByRole('textbox',{name:'尾部单价',exact:true});
   await finishing.waitFor();
   expect(await finishing.inputValue()).toBe('1.00');
   await finishing.fill('');
   const [saved]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/ie-price/'+ieRow.rowId)&&r.request().method()==='POST'),
    p.getByRole('button',{name:'保存加工单价'}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   await p.goto(h.base+pagePath);
   await p.getByRole('link',{name:x.number,exact:true}).click();
   expect(await finishing.inputValue()).toBe('');
   expect(await p.getByRole('textbox',{name:'加工单价',exact:true}).inputValue()).toBe('15.50');
  }catch(e){
   console.log((await correction.page.locator('body').innerText()).slice(-450));
   throw e;
  }finally{await correction.close();}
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

(url?it:it.skip)('B3 纸样面料、设计师辅料、单件费用、确认报价与冻结版本',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-b3-cost-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,unifiedIeDirectory:true,accessCatalog:true});
 const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,paper=f.people['pattern-room-worker']!,merch=f.people.merchandiser!;
 const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
 try{
  const owner=await bindFixtureCraftApprover(f);
  const bonding=await h.dedicated('bonding_worker');
  const style='TEST-B3-'+randomUUID(),{sourceId}=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:sourceId};
  const material=(name:string,category:'主布'|'配布'|'辅料',unitPrice:string,unit:string,quantity:string)=>({
   materialId:randomUUID(),category,label:category,supplier:'TEST 布料厂',name,width:'150',weight:'200',composition:'棉',consumption:'',
   color:'黑',specification:'TEST40支',quantity,quantityUnit:unit,pricingUnit:unit,unitPrice,requiredThisRound:true,available:true,expectedDate:null,
  });
  const main=material('TEST 斜纹棉','主布','12.50','米','84'),extra=material('TEST 里布','配布','3.60','米','30');
  const button={...material('TEST 纽扣','辅料','0.90','粒','200'),designerUsage:'1',expense:'车缝辅料'};
  const tag={...material('TEST 挂牌','辅料','0.66','个','100'),designerUsage:'1',expense:'尾部辅料',samplePurpose:'吊牌'};
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quotationMode:'automatic_v1',
   materialUsageSource:'published_pattern',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],bondingPrice:true,
   customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,
    salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})},
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[main,extra,button,tag]});
  const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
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
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,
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
    await panel.getByLabel('TEST 纽扣单件用量').waitFor();
   };
   await enter();
   const status=await read(),basis=status.costSheet!;
   expect(basis.pieces).toBe(100);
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
   for(const expected of ['14.74','23.70','38.44','17.56','45.7%','3,844.00'])expect(await panel.innerText()).toContain(expected);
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
    await panel.locator('.dcs-grid').screenshot({path:join(evidence,'details-'+width+'.png')});
   }
   await page.screenshot({path:join(evidence,'design-cost.png'),fullPage:true});
   const confirmed=await perform('客户确认报价');
   expect(confirmed.confirmedPricing.cost).toBe('38.44');
   expect(confirmed.confirmation.netUnitPrice).toBe('56');
   expect(confirmed.confirmation.customerConfirmedTotal).toBe('63.28');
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
   console.log('B3',sourceId,order.productionOrderId,'100 × 38.44 = 3844 | 56 → 63.28 | 38.24 | frozen',confirmed.version,evidence);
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
},240000);

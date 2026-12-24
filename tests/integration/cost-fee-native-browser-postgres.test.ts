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

import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {FactoryFlowSheet} from '@dx-rework/contracts/factory-flow';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('craft return in the assigned factory task',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{
  h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-craft-returns-')),{fullApp:true,strictFactoryQcPhotos:true,workbenchNumberedCreation:true});
  configureTimelineAdoption(h.db,'fixed_v2');
 },180000);
 afterAll(async()=>{if(h){try{await h.writeEvidence();}finally{await h.dispose();}}});
 it.each(['印花','绣花','绣花同量'] as const)('%s keeps the remaining four and binds each return and inspection to its own send',async craft=>{
  const f=h.f,multi=craft==='绣花',equal=craft==='绣花同量',quantity=multi?12:equal?8:10;
  const ready=await f.bulkReady(craft==='绣花同量'?'绣花':craft,undefined,1,f.sourcing,{quantity,craftSteps:[{craftKind:multi||equal?'embroidery':'printing',sequence:1}]});
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),service=new DigitalProductionTaskService(f.db),state=await flow.read(f.root,ready.id);
  const {lineId,poNumber}=state.lines[0]!,stepRef=state.craftSteps![0]!.stepId;
  const log=state.tasks.find(t=>t.taskKind==='process_logistics')!,qc=state.tasks.find(t=>t.taskKind==='bulk_qc')!;
  const staff=Object.values(f.people).find(p=>p.actorId!==f.root.actorId&&p.actorRoles.includes(log.requiredRole))!;
  await service.reassign(f.root,log.taskId,staff.actorId,randomUUID());
  await service.reassign(f.root,qc.taskId,f.people.qc!.actorId,randomUUID());
  const tab=await h.open(staff.actorId,multi?1165:390,{},'/ui/digital-production?task='+log.taskId);
  const {page}=tab,region=page.getByRole('group',{name:'工艺收发',exact:true}),api='/orders/'+ready.id+'/factory-flow/';
  const mode=(name:string)=>region.getByRole('button',{name,exact:true}).click();
  const sentLines=(n:number)=>[{lineId,quantity:n}];
  const submit=async(n:number,supplier:string,parentId?:string)=>{
   const form=parentId?region.locator('section').filter({hasText:supplier}).locator('form'):region;
   const field=form.locator('input[name="quantity:'+lineId+'"]');
   await field.fill(String(n));
   if(!parentId)await form.getByLabel('工艺供应厂',{exact:true}).fill(supplier);
   const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(api+'logistics'));
   await form.getByRole('button',{name:'保存工艺记录',exact:true}).click();
   const res=await saved;expect(res.status(),await res.text()).toBe(200);
   const kind=parentId?'工艺回仓':'工艺发出';
   const body={stepRef,kind,supplier,lines:sentLines(n),...(parentId?{sendFactId:parentId}:{})};
   expect(res.request().postDataJSON()).toMatchObject(body);
   const sheet=await res.json() as FactoryFlowSheet;
   const fact=sheet.facts.filter(f=>f.kind===kind).at(-1)!;
   expect(fact.payload).toMatchObject({supplier,lines:sentLines(n),...(parentId?{sendFactId:parentId}:{})});
   return fact.factId;
  };
  const picture=(label:string)=>page.screenshot({path:join(h.evidence,craft+label+'.png'),fullPage:true});
  let firstReturn:string,finalReturn:string;
  try{
   page.setDefaultTimeout(15000);
   await page.getByRole('link',{name:'打开裁后工艺、QC与发厂办理'}).click();
   const first=await submit(equal?8:10,'甲厂');
   await mode('工艺回仓');
   await picture('首批');
   expect.soft(await region.innerText()).not.toMatch(/可办|原发出批次/);
   expect.soft(await region.innerText()).toContain('甲厂');
   firstReturn=await submit(equal?4:6,'甲厂',first);
   if(multi){
    await mode('工艺发出');
    const next=await submit(2,'乙厂');
    await mode('工艺回仓');
    await page.getByRole('button',{name:/乙厂 · 未回 2 片/}).click();
    expect(await page.evaluate(()=>document.activeElement?.closest('form')?.dataset.sendId)).toBe(next);
    await picture('两笔在途');
    await submit(2,'乙厂',next);
   }
   const remaining=region.locator('input[name="quantity:'+lineId+'"]');
   await expect.poll(()=>remaining.count()).toBe(1);
   await expect.poll(()=>remaining.getAttribute('max')).toBe('4');
   await picture('未回4');
   const text=await region.innerText();
   expect(text).toContain(poNumber);
   expect(text).toContain('未回 4');
   expect(text).not.toMatch(/可办|原发出批次|乙厂/);
   expect(await remaining.getAttribute('max')).toBe('4');
   expect(await region.getByRole('button',{name:'保存工艺记录',exact:true}).isEnabled()).toBe(true);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   finalReturn=await submit(4,'甲厂',first);
   await expect.poll(()=>remaining.count()).toBe(0);
   const saved=await flow.read(f.root,ready.id);
   expect(saved.batches!.map(b=>[b.sendFactId,b.rows[0]!.returned])).toEqual(multi?[[first,6],[saved.pendingSends![1]!.factId,2],[first,4]]:[[first,equal?4:6],[first,4]]);
   expect(saved.inTransit).toBe(false);
  }finally{await tab.close();}
  if(equal){
   const directory=await h.open(f.people.qc!.actorId,1165,{},'/ui/digital-production?workspace=quality&kind=craft');
   try{
    const p=directory.page;
    for(const [index,id] of [firstReturn,finalReturn].entries()){
     const row=p.getByRole('row').filter({has:p.locator('a[href*="qualityReturn='+id+'"]')});
     await row.waitFor({timeout:6000}).catch(async e=>{throw new Error((await p.locator('body').innerText()).slice(-500),{cause:e});});
     expect.soft(await row.innerText()).toContain('第 '+(index+1)+' 批');
     expect.soft(await row.innerText()).toMatch(/回仓.*\d{2}:\d{2}/);
    }
    for(const width of [1165,390]){
     await p.setViewportSize({width,height:850});
     await p.screenshot({path:join(h.evidence,'待检两批-'+width+'.png'),fullPage:true});
    }
    await p.locator('a[href*="qualityReturn='+finalReturn+'"]').click();
    await p.waitForURL(url=>url.searchParams.get('qualityReturn')===finalReturn);
    console.log('同量工艺回仓',h.evidence);
   }finally{await directory.close();}
  }
  const inspector=await h.open(f.people.qc!.actorId,1165,{},'/ui/digital-production?factory='+ready.id+'&factoryAction=qc');
  try{
   const p=inspector.page,group=p.getByRole('group',{name:'本批检查与放行'});
   await inspector.context.route('https://private.example.test/**',async route=>{
    const request=route.request();if(request.method()!=='POST')return route.abort();
    const data=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(data.get('key')),file=data.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
    expect(f.storage.signed.some(g=>g.method==='POST'&&g.objectKey===key)).toBe(true);
    await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256:createHash('sha256').update(bytes).digest('hex')});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   const batch=p.locator('label').filter({hasText:'回仓批次'}).locator('select');
   await batch.selectOption(firstReturn);
   const intent=p.waitForResponse(r=>r.url().endsWith(api+'upload-intents')&&r.request().method()==='POST');
   const chooser=p.waitForEvent('filechooser');
   await group.getByRole('button',{name:'选择照片'}).click();
   await (await chooser).setFiles({name:'TEST-six.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
   const grant=await intent;expect(grant.status(),await grant.text()).toBe(200);
   expect(grant.request().postDataJSON().qcScope).toMatchObject({stepRef,returnFactId:firstReturn,lineId});
   const photo=(await grant.json()).attachmentId;
   await group.getByAltText('待提交的检查照片').waitFor();
   await batch.selectOption(finalReturn);
   expect(await group.getByAltText('待提交的检查照片').count()).toBe(0);
   await batch.selectOption(firstReturn);
   await group.getByAltText('待提交的检查照片').waitFor();
   await group.getByRole('combobox',{name:/^检查结论/}).selectOption('合格');
   await group.screenshot({path:join(h.evidence,craft+'首笔检查.png')});
   const response=p.waitForResponse(r=>r.url().endsWith(api+'qc')&&r.request().method()==='POST');
   await group.getByRole('button',{name:'保存本批检查',exact:true}).click();
   const checked=await response;expect(checked.status(),await checked.text()).toBe(200);
   expect(checked.request().postDataJSON()).toMatchObject({returnFactId:firstReturn,stepRef,checks:[{lineId,attachmentIds:[photo],result:'合格'}]});
   const result=await flow.read(f.root,ready.id);
   expect(result.batches!.filter(b=>b.rows[0]!.result==='合格').map(b=>b.factId)).toEqual([firstReturn]);
  }finally{await inspector.close();}
 },180000);
});

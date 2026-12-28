import {addCalendarDays} from '@dx-rework/contracts/series-calendar';
import {beijingCalendarDate,DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {productionReadinessFixture} from '../helpers/production-readiness-fixture.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {FactorySheets} from '../../apps/web/src/factory-instruction-preview.js';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {mergeInstruction} from '../../apps/web/src/instruction-merge.js';
import sharp from 'sharp';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {BrowserContext,Page} from 'playwright-core';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {admittedFrameworkProductionFixture,prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('original authenticated instruction/decision recovery across real reload',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-instruction-recovery-')),{fullApp:true,orderTimeFlow:true,orderTimeModel:true});await prepareRewashSettings(h.f);});
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 const prepare=async(workbookLayout=false)=>{
  const fixture=await admittedFrameworkProductionFixture(h.f,{workbookLayout});h.setCollectionScene(fixture.scene);
  const service=new ProductionInstructionService(h.db,true),before=await h.f.runtime.run(fixture.scene,h.f.root,()=>service.read(h.f.root,fixture.orderId));expect(before.canEdit).toBe(true);expect(before.cutStarted).toBe(false);
  return {...fixture,service,before};
 };
 const notices=async(page:Page)=>{
  const notice=page.locator('[aria-label="站内提醒"]');
  // Dismissing a toast clears the DOM, then claims the next one asynchronously.
  // Check that live queue inside the original 32s limit. A new toast must be
  // handled, even if it arrives between the previous close and the assertion.
  await expect.poll(async()=>{
   if(!await notice.isVisible())return false;
   const next=page.waitForResponse(response=>
    new URL(response.url()).pathname.endsWith('/digital-production/notifications/claim'),
    {timeout:1000}).catch(()=>null);
   try{await notice.getByRole('button',{name:'我知道了',exact:true}).click({timeout:1000});}
   catch{if(await notice.isVisible())await notice.waitFor({state:'hidden',timeout:1000}).catch(()=>undefined);}
   await next;
   return true;
  },{timeout:32_000,interval:50}).toBe(false);
 };
 const serveImages=async(context:BrowserContext)=>{
   const f=h.f;
   await context.route('**/instruction/attachments/*',async route=>{
    if(route.request().method()!=='GET')return route.continue();
    const response=await route.fetch({maxRedirects:0});
    expect(response.status()).toBe(302);
    const target=new URL(response.headers().location!);
    expect(target.origin).toBe('https://private.example.test');
    const key=decodeURIComponent(target.pathname.slice(1));
    expect(f.storage.signed.some(g=>g.method==='GET'&&g.objectKey===key)).toBe(true);
    await route.fulfill({status:200,contentType:f.storage.objects.get(key)!.mimeType,body:Buffer.from(f.storage.objectBytes.get(key)!)});
   });
 };
 // A render can precede the asynchronous signed-attachment GET. Closing
 // the iframe at that point cancels a route while it is being fulfilled.
 const decodePublishedPreview=async(page:Page)=>{
  const images=page.frameLocator('iframe[title="工厂制单正式稿"]').locator('section[data-name="主单"] img');
  await images.first().waitFor({state:'attached'});
  const widths=await images.evaluateAll(nodes=>Promise.all(nodes.map(async node=>{
   const image=node as HTMLImageElement;await image.decode();return image.naturalWidth;
  })));
  expect(widths.length).toBeGreaterThan(0);
  expect(widths.every(width=>width>0)).toBe(true);
 };
 it('S01 keeps original technical sizes and materials through the assigned workbook, reload and factory print',async()=>{
  const f=h.f,{before,service,scene,orderId}=await prepare();
  const actor=before.order.primaryMerchandiserId!;
  const {page,context}=await h.open(actor,1165,{},'/ui/digital-production?instruction='+orderId);
  const read=()=>f.runtime.run(scene,f.root,()=>service.read(f.root,orderId));
  try{
   await serveImages(context);
   const open=async()=>{
    const button=page.getByRole('button',{name:'工厂十表',exact:true});
    await button.waitFor();await notices(page);await button.click();
   };
   const book=page.locator('.factory-book'),pick=(name:string)=>book.getByRole('button',{name,exact:true}).click();
   expect(await page.getByLabel('大货工艺特殊工艺').count()).toBe(0);
   await open();await pick('尺寸');
   const original=before.document.measurements[0]!;
   expect(original.values[0]).toBeTruthy();
   expect(await book.getByRole('button',{name:'新增尺寸部位'}).count()).toBe(0);
   await pick('面料');
   expect(await book.getByRole('button',{name:'新增面料'}).count()).toBe(0);
   await pick('订购辅料');
   expect(await book.getByRole('button',{name:'新增车缝辅料'}).count()).toBe(0);
   await pick('客人面单');
   const saved=page.waitForResponse(r=>r.url().endsWith('/instruction')&&r.request().method()==='PUT'&&!!r.request().postData()?.includes('TEST 展示说明'));
   await book.getByLabel('尺寸评语',{exact:true}).first().fill('TEST 展示说明');
   const response=await saved;expect(response.ok()).toBe(true);
   const input=response.request().postDataJSON();
   const sheet=await read();
   expect(sheet.document.factoryNotes?.sizeNote).toBe('TEST 展示说明');
   for(const mutation of ['measurements','accessories','secondaryCraft'] as const){
    const document=structuredClone(sheet.document);
    if(mutation==='measurements')document.measurements[0]!.values[0]='999';
    if(mutation==='accessories')document.accessories.push({id:randomUUID(),group:'车缝',garmentColors:'黑',materialColor:'黑',name:'TEST纽扣',category:'扣',part:'门襟',specification:'TEST',consumption:'1',remarks:''});
    if(mutation==='secondaryCraft'){document.secondaryCraft='印花';delete document.craftSteps;}
    const rejected=await page.request.put(response.url(),{headers:{'idempotency-key':randomUUID()},data:{...input,document,expectedVersion:sheet.version}});
    expect(rejected.status(),await rejected.text()).toBe(409);
   }
   expect((await read()).version).toBe(sheet.version);
   await page.reload();await open();await pick('尺寸');
   await pick('A4 核对稿');
   const size=page.frameLocator('iframe[title="工厂制单核对稿"]').locator('section[data-name="尺寸"]').first();
   await size.waitFor();
   expect(await size.innerText()).toContain(original.name);
   expect(await size.innerText()).toContain(original.values[0]!);
   expect(await size.innerText()).not.toContain('999');
   expect((await read()).document.measurements).toEqual(before.document.measurements);
  }finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('S01 preserves the original Root bulk-only append entry and keeps the adopted steps immutable',async()=>{
  const f=h.f,definition={minutes:30,calendar:'continuous',reminder:{enabled:false,percent:70}};
  const choice=await new SpecialCraftLibraryService(h.db).save(f.root,{id:null,expectedVersion:0,
   definition:{name:'TEST 附加压花',enabled:true,development:definition,bulk:definition}},randomUUID());
  const {before,orderId,scene,service}=await prepare();
  const tab=await h.open(f.root.actorId,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   const page=tab.page;
   const select=page.getByLabel('大货工艺特殊工艺',{exact:true});
   await select.waitFor({timeout:15000});await notices(page);
   const save=page.waitForResponse(r=>r.url().endsWith('/instruction')&&r.request().method()==='PUT'&&!!r.request().postData()?.includes(choice.id));
   await select.selectOption(choice.id);
   const response=await save;
   expect(response.ok(),await response.text()).toBe(true);
   await page.reload();await select.waitFor();await notices(page);
   const route=page.getByRole('group',{name:'大货工艺',exact:true});
   expect(await route.innerText()).toContain('TEST 附加压花');
   expect(await route.getByRole('button').count()).toBe(0);
   expect(await route.getByRole('checkbox').count()).toBe(0);
   const current=await f.runtime.run(scene,f.root,()=>service.read(f.people.merchandiser!,orderId));
   expect(current.sourceComparison).toBeUndefined();
   expect(current.canAppendBulkSpecial).toBeUndefined();
   expect(current.document.craftSteps?.at(-1)?.specialCraft).toEqual(choice);
   expect(current.document.craftSteps?.slice(0,-1)).toEqual(before.document.craftSteps??[]);
  }finally{await tab.close();}
 });
 it('S07 keeps live PO cutting counts on the internal sheet, outside published history and external prints',async()=>{
  const f=h.f,{scene,ready,orderId}=await admittedFrameworkProductionFixture(f,{poCount:2,workbookLayout:true});
  h.setCollectionScene(scene);
  await f.runtime.run(scene,f.root,async()=>{
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows[0].cutting_order_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:2,attachmentIds:[await f.image(cutter)]},randomUUID());
  });
  const {page,context}=await h.open(ready.primary.actorId,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   await serveImages(context);await page.locator('#instruction-version').waitFor();await notices(page);
   const title='查看各 PO 实裁和工艺发出数量',progress=page.locator('details').filter({hasText:title});
   await page.getByText(title,{exact:true}).click();
   expect(await progress.innerText()).toMatch(/已裁 2 · 未裁 0/);
   expect(await progress.innerText()).toMatch(/已裁 0 · 未裁 2/);
   expect(await page.getByRole('button',{name:'保存草稿',exact:true}).count()).toBe(0);
   await page.getByRole('button',{name:'打印 / 保存 PDF',exact:true}).click();
   const frame=page.frameLocator('iframe[title="工厂制单正式稿"]'),section=frame.locator('section[data-name]');
   await section.first().waitFor();
   expect(await section.count()).toBeGreaterThan(1);
   expect(await frame.locator('body').innerText()).not.toMatch(/已裁|工艺发出数量|客户交期|客户到仓日|2027-03-01|通讯录|内部用表/);
   const dialog=page.getByRole('dialog',{name:'A4 已发布制单'});
   // Selecting one sheet replaces the iframe, including its signed image routes.
   await decodePublishedPreview(page);
   await dialog.getByRole('combobox',{name:'打印范围'}).selectOption('尺寸');
   expect(await section.count()).toBe(1);
   expect(await section.innerText()).not.toMatch(/已裁|工艺发出数量|客户交期|客户到仓日|2027-03-01|通讯录|内部用表/);
   await dialog.getByRole('button',{name:'关闭'}).click();
   await page.locator('#instruction-version').selectOption({index:1});
   await progress.waitFor({state:'detached'});
  }finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('09-G2 reads the approved PO split in the tenth sheet and keeps the original release independent',async()=>{
  const fixture=await prepare(),{before,service,orderId,scene}=fixture;
  const actor=before.order.primaryMerchandiserId!;
  const {page,context}=await h.open(actor,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   const open=page.getByRole('button',{name:'工厂十表',exact:true});await open.waitFor();await notices(page);await open.click();
   await page.getByRole('button',{name:'工艺路线与工厂',exact:true}).click();
   const annex=page.getByRole('region',{name:'工艺路线与工厂附表'});
   await annex.waitFor();
   await annex.screenshot({path:join(tmpdir(),'g2-annex.png')});
   const book=page.locator('.factory-book');
   for(const width of [1363,390]){
    await page.setViewportSize({width,height:960});
    if(width===390){
     await book.evaluate(el=>el.scrollIntoView({block:'start'}));
     await page.screenshot({path:join(h.evidence,'g2-annex-390.png')});
     await annex.locator('table').last().evaluate(el=>el.scrollIntoView({block:'center'}));
     await page.screenshot({path:join(h.evidence,'g2-annex-390-contacts.png')});
     expect(await annex.locator('td').evaluateAll(nodes=>nodes.every(node=>
      node.scrollHeight<=node.clientHeight+1&&node.clientWidth>=node.closest('table')!.clientWidth-2
     ))).toBe(true);
    }else await book.screenshot({path:join(h.evidence,'g2-annex-'+width+'.png')});
    expect(await book.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().width<=innerWidth)).toBe(true);
    expect(await annex.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   }

   const content=await annex.innerText();
   const approved=(await h.db.query('SELECT supplier_name_snapshot FROM sourcing_approval_snapshots WHERE sourcing_case_id=$1',[fixture.ready.caseId])).rows[0];
   expect(content).toContain(approved.supplier_name_snapshot);
   expect(content).toContain('本厂裁剪');
   expect(content).not.toMatch(/客户交期|到仓日/);
   expect(before.factoryAnnex?.allocations).toEqual(before.order.lines.map(line=>({
    factory:approved.supplier_name_snapshot,quantity:line.sizes.reduce((n,s)=>n+s.quantity,0),color:line.color,
    po:line.poNumber??line.formalStyleNo??null,factoryDate:line.factoryDeliveryDate??null})));
   const original=await h.f.runtime.run(scene,h.f.root,()=>service.read(h.f.root,orderId,h.db,before.publishedVersion!));
   expect(original.factoryAnnex).toBeDefined();
   expect(original.factoryAnnex?.allocations).toEqual([]);
   expect(original.factoryAnnex?.cutting).toBeNull();
  }finally{await context.close();}
 });
 it('edits the factory workbook in the original order, shares accessory and photo, previews A4 and reloads persisted values',async()=>{
  const f=h.f,fixture=await prepare(true),path='/api/digital-production/orders/'+fixture.orderId+'/instruction';
  const {page,context}=await h.open(fixture.before.order.primaryMerchandiserId!,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   // Wait for the actual granted bytes before closing their tab or iframe.
   // Playwright can cancel an outstanding intercepted response on navigation.
   const decoded=async (images:ReturnType<Page['locator']>)=>{
    await images.first().waitFor({state:'attached'});
    return images.evaluateAll(async nodes=>Promise.all(nodes.map(async node=>{
     const img=node as HTMLImageElement;await img.decode();return img.naturalWidth;
    })));
   };
   await serveImages(context);
   await context.route('https://private.example.test/**',async route=>{
    const request=route.request();
    if(request.method()!=='POST')return route.abort();
    const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
    expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
    expect(sha256).toBe(form.get('x-oss-meta-sha256'));await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   const open=async()=>{
    const button=page.getByRole('button',{name:'工厂十表',exact:true});await button.waitFor();await notices(page);await button.click();
   };
   const book=page.locator('.factory-book'),pick=(name:string)=>book.getByRole('button',{name,exact:true}).click();
   await open();expect(await book.locator('nav button[aria-pressed]').count()).toBe(10);
   await pick('订购辅料');expect(await book.getByRole('button',{name:'新增车缝辅料'}).count()).toBe(0);
   const row=book.locator('tbody tr').last();
   await row.locator('select').first().selectOption('包装');
   expect(await row.getByLabel(/辅料名称/).innerText()).toBe('TEST 吊牌');
   await book.locator('input[type=file]').last().setInputFiles({name:'TEST-packing.png',mimeType:'image/png',buffer:await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()});
   await book.getByAltText('包装说明').waitFor({timeout:12000});
   await pick('面料');expect(await book.getByLabel(/^面料颜色 .*?-1$/).last().innerText()).toBe('TEST 红');
   await pick('尺寸');expect(await book.getByRole('button',{name:'删除'}).count()).toBe(0);
   await book.getByRole('button',{name:'上移'}).last().click();
   await pick('客人面单');const note=book.getByLabel('工艺评语',{exact:true}).filter({visible:true}).first();
   const saved=page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='PUT'&&r.request().postData()?.includes('TEST 评语')===true);
   await note.fill('TEST 评语');expect((await saved).ok()).toBe(true);
   await page.waitForFunction(()=>!document.querySelector('.document-upload-previews'));
   await book.screenshot({path:join(h.evidence,'factory-notes.png')});
   await pick('A4 核对稿');const frame=page.frameLocator('iframe[title="工厂制单核对稿"]');
   await frame.locator('section[data-name="主单"]').first().waitFor();
   expect(await frame.locator('section[data-name="订购辅料"]').innerText()).toContain('TEST 吊牌');
   expect(await frame.locator('section[data-name="订购辅料"] img').first().evaluate(async el=>{const image=el as HTMLImageElement;await image.decode();return image.naturalWidth;})).toBe(20);
   expect(await decoded(frame.locator('img'))).toContain(20);
   await frame.locator('section[data-name="主单"]').first().screenshot({path:join(h.evidence,'factory-main.png')});
   await page.getByRole('dialog',{name:'A4 核对稿'}).getByRole('button',{name:'关闭'}).click();
   await page.reload();await open();await pick('订购辅料');
   expect(await decoded(book.getByAltText('包装说明'))).toEqual([20]);
   await page.waitForLoadState('networkidle');
   expect(await row.locator('select').first().inputValue()).toBe('包装');
   expect(await row.getByLabel(/辅料名称/).innerText()).toBe('TEST 吊牌');
   const read=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId));
   expect(read.document.factoryNotes?.craftNote).toBe('TEST 评语');expect(read.document.images.some(image=>image.placementOnly&&!image.proofOnly&&image.placements?.includes('packing'))).toBe(true);
   expect(read.document.measurements[0]?.name).toBe('TEST 胸围');
   expect(read.document.fabrics.at(-1)?.colors).toEqual(Object.fromEntries(read.order.lines.map(line=>[line.lineId,'TEST 红'])));
  }catch(error){console.error((await page.locator('body').innerText()).slice(-1200));throw error;}finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('two real merchandiser tabs merge different fields, resolve one conflict and leave the first published version intact',async()=>{
  const fixture=await prepare(),id=fixture.orderId,actor=fixture.before.order.primaryMerchandiserId!;
  const link='/ui/digital-production?instruction='+id,path='/api/digital-production/orders/'+id+'/instruction';
  const {context,page:first}=await h.open(actor,1165,{},link);
  const second=await context.newPage();second.setDefaultTimeout(18000);
  const style=(page:Page)=>page.locator('#instruction-styleName');
  const save=(page:Page)=>page.getByRole('button',{name:'保存草稿',exact:true}).click();
  const wrote=(page:Page)=>page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='PUT'&&r.status()===200);
  try{
   await second.goto(h.base+link);
   for(const page of [first,second]){await style(page).waitFor();await notices(page);}
   const firstWrite=wrote(first),secondWrite=wrote(second);
   await style(first).fill('TEST 甲款名');await second.locator('#instruction-season').fill('TEST 乙季度');
   await save(first);await firstWrite;
   await secondWrite;
   const read=async()=>h.f.runtime.run(fixture.scene,h.f.root,()=>fixture.service.read(h.f.root,id));
   const both=await read();expect(both.document).toMatchObject({styleName:'TEST 甲款名',season:'TEST 乙季度'});
   await first.waitForFunction(()=>document.querySelector<HTMLInputElement>('#instruction-season')?.value==='TEST 乙季度');
   const conflictWrite=wrote(first);
   await style(first).fill('TEST 对方修改');await style(second).fill('TEST 我的修改');
   await save(first);await conflictWrite;
   const changes=second.getByRole('region',{name:'核对最新制单'});await changes.waitFor();
   const confirm=changes.getByRole('button',{name:'核对后继续'});expect(await confirm.isDisabled()).toBe(true);
   expect(await changes.innerText()).toContain('TEST 对方修改');expect(await changes.innerText()).toContain('TEST 我的修改');
   await second.waitForTimeout(1350);expect((await read()).document.styleName).toBe('TEST 对方修改');
   await second.reload();await changes.waitFor();await notices(second);
   await changes.getByRole('radio',{name:/保留我的/}).check();
   const confirmed=wrote(second);await confirm.click();await confirmed;
   expect((await read()).document).toMatchObject({styleName:'TEST 我的修改',season:'TEST 乙季度'});
   const original=await second.request.get(h.base+path+'/original-versions/'+fixture.before.publishedVersion);
   expect(original.ok()).toBe(true);expect((await original.json()).document.styleName).toBe(fixture.before.document.styleName);
  }catch(error){console.error((await second.locator('body').innerText()).slice(0,1500));throw error;}finally{await context.close();}
 });
 it('preserves a sourced fabric moved between two existing rows when a concurrent edit reaches the original workbook',async()=>{
  const fixture=await prepare(true),f=h.f,{before,orderId,service,scene}=fixture;
  const save=(sheet:typeof before,fabrics:typeof before.document.fabrics)=>f.runtime.run(scene,f.root,()=>service.save(f.root,orderId,{
   expectedVersion:sheet.version,orderVersion:sheet.order.version,expectedSourceRevision:sheet.sourceRevision,
   expectedDevelopmentBasis:sheet.developmentBasis,document:{...sheet.document,fabrics}
  },randomUUID()));
  const pair=before.document.fabrics.slice(-3);
  const initial=before;
  const {page,context}=await h.open(before.order.primaryMerchandiserId!,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   const open=page.getByRole('button',{name:'工厂十表',exact:true});await open.waitFor();await notices(page);await open.click();
   const book=page.locator('.factory-book');
   await book.getByRole('button',{name:/^面料( · [0-9]+)?$/}).click();
   const changed=await save(initial,initial.document.fabrics.map(row=>row.id===pair[0]!.id?{...row,remarks:'TEST 对方备注'}:row));
   await notices(page);
   const incoming=page.waitForResponse(res=>res.url().endsWith('/orders/'+orderId+'/instruction')&&res.request().method()==='PUT'&&res.status()===200);
   expect(await book.getByRole('button',{name:'新增面料'}).count()).toBe(0);
   await book.getByRole('button',{name:'上移'}).last().click();
   await page.getByRole('button',{name:'核对更新',exact:true}).click();
   await incoming;
   const current=await f.runtime.run(scene,f.root,()=>service.read(f.root,orderId));
   const last=current.document.fabrics.slice(-3);
   expect(last.map(row=>row.name)).toEqual(['TEST A','TEST X','TEST B']);
   expect(last[0]?.remarks).toBe('TEST 对方备注');
   const local=structuredClone(initial.document);local.fabrics.splice(-1,0,local.fabrics.pop()!);
   const merged=mergeInstruction(initial.document,local,changed.document);
   expect(merged.conflicts).toEqual([]);expect(current.document.fabrics).toEqual(merged.document.fabrics);
  }finally{await context.close();}
 });
 it('09-G3 prints the original required style image exactly once after removing its last factory placement',async()=>{
  const {before,orderId,service,scene}=await prepare();
  const original=before.document.images.find(image=>!image.proofOnly&&!image.placementOnly&&image.kind==='款图')!;
  const {page,context}=await h.open(before.order.primaryMerchandiserId!,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   await serveImages(context);
   const open=page.getByRole('button',{name:'工厂十表',exact:true});await open.waitFor();await notices(page);await open.click();
   const slot=page.locator('.factory-pictures[aria-label="正面"]');
   const put=page.waitForResponse(r=>r.url().endsWith('/orders/'+orderId+'/instruction')&&r.request().method()==='PUT');
   await slot.getByRole('button',{name:'移除',exact:true}).first().click({timeout:8000});
   expect((await put).ok()).toBe(true);
   const saved=await h.f.runtime.run(scene,h.f.root,()=>service.read(h.f.root,orderId));
   expect(saved.document.images.find(image=>image.attachmentId===original.attachmentId)?.placements).toEqual([]);
   const render=(sheet:typeof saved)=>renderToStaticMarkup(createElement(FactorySheets,{sheet,official:true,url:id=>'/TEST/'+id}));
   for(const sheet of [before,saved]){
    const output=render(sheet);
    expect(output.match(new RegExp('<img [^>]*src="/TEST/'+original.attachmentId+'"','g'))??[]).toHaveLength(1);
   }
   await page.getByRole('button',{name:'A4 核对稿',exact:true}).click();
   const photo=page.frameLocator('iframe[title="工厂制单核对稿"]').locator('section[data-name="主单"] img');
   await photo.first().waitFor({timeout:8000});expect(await photo.count()).toBe(1);
   await photo.first().evaluate(img=>(img as HTMLImageElement).decode());
  }finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('09-G3 prints the saved workbook, a single form and an internal annex separately from the same authenticated page',async()=>{
  const fixture=await prepare(),{before,orderId}=fixture;
  const black=before.order.lines[0]!,blue={...black,lineId:randomUUID(),color:'TEST 蓝',poNumber:'TEST BLUE'};
  const lining={id:randomUUID(),name:'TEST 黑色专用配布',part:'里',remarks:'TEST 规格',colors:{[black.lineId]:'黑'}};
  const sheet={...before,order:{...before.order,lines:[black,blue]},document:{...before.document,fabrics:[lining]}};
  const fabric=(scope?:Record<string,string[]>)=>renderToStaticMarkup(createElement(FactorySheets,{
   sheet:{...sheet,...(scope?{fabricLineIds:scope}:{})},selection:'面料',official:true,url:()=>''}));
  const blackOnly=fabric({[lining.id]:[black.lineId]});
  expect(blackOnly).toContain('TEST 黑色专用配布');
  expect(blackOnly).toContain('TEST 规格');
  expect(blackOnly).not.toContain('TEST BLUE');
  expect(fabric().match(/TEST 黑色专用配布/g)).toHaveLength(2);
  const {page,context}=await h.open(before.order.primaryMerchandiserId!,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   await serveImages(context);
   await page.locator('#instruction-version').waitFor({timeout:45000});await notices(page);
   await page.locator('#instruction-version').selectOption(String(before.publishedVersion));
   await page.getByText('已发布制单版本 '+before.publishedVersion,{exact:true}).first().waitFor();
   await notices(page);
   await page.getByRole('button',{name:'打印 / 保存 PDF',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'A4 已发布制单'});
   const frame=page.frameLocator('iframe[title="工厂制单正式稿"]');
   const section=frame.locator('section[data-name]');
   await section.first().waitFor();
   const names=await section.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-name')));
   expect(names).toEqual(['客人面单','主单','辅料','尺寸','面料','订购辅料','烫唛','洗水唛吊牌']);
   const save=async(name:string)=>{
    const body=frame.locator('body');
    const html=await body.evaluate(async element=>{
     await Promise.all(Array.from(element.ownerDocument.images).map(img=>img.decode()));
     return element.ownerDocument.documentElement.outerHTML;
    });
    expect(await body.innerText()).not.toMatch(/客户交期|客户到仓日|合同交付期|2027-03-01|核对稿/);
    const copy=await context.newPage();
    try{
     // Print the actual iframe document in the authenticated origin. Do
     // not start a second app and tear it down during a signed image fetch.
     const paper=h.base+'/TEST-print-document.html';
     await copy.route(paper,route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html}));
     await copy.goto(paper);
     await copy.evaluate(async()=>Promise.all(Array.from(document.images).map(image=>image.decode())));
     const path=join(h.evidence,'g3-'+name+'.pdf');
     await copy.pdf({path,preferCSSPageSize:true});
     const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
     const job=pdf.getDocument({data:new Uint8Array(await readFile(path))});
     try{
      const result=await job.promise;
      expect(result.numPages).toBeGreaterThan(0);
      for(let i=1;i<=result.numPages;i++){
       const view=(await result.getPage(i)).getViewport({scale:1});
       expect(Math.abs(view.width-842)).toBeLessThan(2);
       expect(Math.abs(view.height-595)).toBeLessThan(2);
      }
      console.log('A4 landscape',name,result.numPages,path);
     }finally{await job.destroy();}
    }finally{await copy.close();}
   };
   expect(await frame.locator('body').innerText()).not.toMatch(/通讯录|内部用表/);
   await decodePublishedPreview(page);
   const nav=dialog.getByRole('navigation',{name:'预览目录'});
   expect(await nav.getByRole('button',{name:/印花/}).isDisabled()).toBe(true);
   expect(await nav.getByRole('button',{name:/工艺路线/}).count()).toBe(0);
   for(const width of [1363,390]){
    await page.setViewportSize({width,height:960});
    await nav.getByRole('button',{name:/主单/}).click();
    await page.waitForFunction(()=>document.querySelector('.factory-directory [aria-current]')?.textContent?.includes('主单'));
    await page.screenshot({path:join(h.evidence,'g3-reader-'+width+'.png')});
    if(width===1363){
     const offsets=await nav.locator('button>small:first-child').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().left));
     expect(new Set(offsets).size).toBe(1);
    }
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await frame.locator('body').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await dialog.getByRole('button',{name:'下一表'}).click();
    await nav.locator('[aria-current]').filter({hasText:'辅料'}).waitFor();
    await dialog.getByRole('button',{name:'整页',exact:true}).click();
    const fit=dialog.getByRole('button',{name:'适合页宽'});
    const zoom=await fit.innerText();
    await dialog.getByRole('button',{name:'放大'}).click();
    await expect.poll(async()=>await fit.innerText()).not.toBe(zoom);
    expect(await nav.locator('[aria-current]').innerText()).toContain('辅料');
    await fit.click();
    await dialog.getByRole('button',{name:'上一表'}).click();
    await nav.locator('[aria-current]').filter({hasText:'主单'}).waitFor();
   }
   await page.setViewportSize({width:1363,height:960});
   // Real print engine with repeated rows, using the same table, stylesheet and page margins.
   const multi=await context.newPage();
   try{
    const css=await frame.locator('style').first().textContent();
    const fabrics=Array.from({length:60},(_,i)=>({...lining,id:randomUUID(),name:'MATERIAL-'+String(i).padStart(3,'0')}));
    const extended=renderToStaticMarkup(createElement(FactorySheets,{
      sheet:{...sheet,document:{...sheet.document,fabrics}},selection:'面料',official:true,url:()=>''}));
    await multi.setContent('<!doctype html><style>'+css+'</style>'+extended);
    const bytes=await multi.pdf({preferCSSPageSize:true,path:join(h.evidence,'long-fabric.pdf')});
    const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const job=pdf.getDocument({data:new Uint8Array(bytes)});
    try{
     const result=await job.promise;expect(result.numPages).toBeGreaterThan(1);
     let all='';
     for(let i=1;i<=result.numPages;i++){
      const page=await result.getPage(i),text=await page.getTextContent();
      const content=text.items.map(item=>'str' in item?item.str:'').join('');
      expect(content).toContain('PO');all+=content;
     }
     expect(all.replace(/\s/g,'').match(/MATERIAL-\d{3}/g)).toHaveLength(120);
     console.log('工厂面料长表',result.numPages,'页');
    }finally{await job.destroy();}
   }finally{await multi.close();}
   await save('external');
   const choose=dialog.getByRole('combobox',{name:'打印范围'});
   await choose.selectOption('尺寸');
   expect(await section.count()).toBe(1);expect(await section.first().getAttribute('data-name')).toBe('尺寸');
   await save('size');
   await choose.selectOption('工艺路线与工厂');
   expect(await section.count()).toBe(1);expect(await section.innerText()).toContain('内部用表');
   await save('internal');
   await choose.selectOption('对外整套');
   await decodePublishedPreview(page);
   expect(await frame.locator('body').innerText()).not.toContain('工厂通讯录');
   await dialog.getByRole('button',{name:'关闭'}).click();
   await page.getByRole('button',{name:'打印 / 保存 PDF',exact:true}).click();
   expect(await choose.inputValue()).toBe('对外整套');
   await decodePublishedPreview(page);
   await dialog.getByRole('button',{name:'关闭'}).click();
  }finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('09-G1 keeps approved customer PO changes internal across both print formats, and rejects stale source writes without a side effect',async()=>{
  const fixture=await prepare(),f=h.f,{before,orderId,service,scene}=fixture;
  const primary=before.order.primaryMerchandiserId!,path='/api/digital-production/orders/'+orderId+'/instruction';
  const {page,context}=await h.open(primary,1165,{},'/ui/digital-production?instruction='+orderId);
  try{
   await serveImages(context);
   const open=page.getByRole('button',{name:'工厂十表',exact:true});await open.waitFor();await notices(page);
   expect(await page.locator('.instruction-summary').innerText()).toContain('2027-03-01');await open.click();
   expect(await page.locator('.factory-order').innerText()).not.toMatch(/客户交期|2027-03-01|2027-03-05/);
   await f.runtime.run(scene,f.root,async()=>{
    const reason='TEST workbook PO update',requested=await service.requestDate(f.root,orderId,{orderVersion:before.order.version,reason,
     changes:before.customerPoDates!.map(row=>({lineId:row.lineId,expectedVersion:row.version,date:'2027-03-05'}))},randomUUID());
    const request=requested.dateRequests.find(row=>row.reason===reason)!;
    await service.decideDate(f.root,orderId,request.requestId,true,randomUUID());
   });
   const reads:string[]=[];
   page.on('request',request=>{if(request.method()==='GET'&&request.url().endsWith(path))reads.push(request.url());});
   await page.evaluate(()=>{
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
   });
   await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   expect(reads).toHaveLength(0);
   expect(await page.locator('.factory-order').innerText()).not.toMatch(/客户交期|2027-03-01|2027-03-05/);
   await page.getByRole('button',{name:'核对更新',exact:true}).click();
   await page.getByRole('button',{name:'返回原制单',exact:true}).click();
   await page.locator('.instruction-summary').getByText(/2027-03-05/).first().waitFor();
   await open.click();
   expect(await page.locator('.factory-order').innerText()).not.toMatch(/客户交期|2027-03-01|2027-03-05/);
   expect(reads).toHaveLength(1);
   const current=await f.runtime.run(scene,f.root,()=>service.read(f.root,orderId));
   expect(current.sourceRevision).toMatch(/^[0-9a-f]{64}$/);expect(current.sourceRevision).not.toBe(before.sourceRevision);
   const data={expectedVersion:current.version,orderVersion:current.order.version,expectedSourceRevision:before.sourceRevision,
    expectedDevelopmentBasis:current.developmentBasis,document:{...current.document,remarks:'TEST stale source'}};
   const stale=await page.request.put(h.base+path,{data,headers:{'idempotency-key':randomUUID()}});
   expect(stale.status()).toBe(409);expect(await stale.text()).toContain('制单来源已更新');
   expect((await f.runtime.run(scene,f.root,()=>service.read(f.root,orderId))).version).toBe(current.version);
   const saved=await page.request.put(h.base+path,{data:{...data,document:{...current.document,remarks:'TEST current basis'},expectedSourceRevision:current.sourceRevision},headers:{'idempotency-key':randomUUID()}});
   expect(saved.ok()).toBe(true);
   const rejected=await page.request.post(h.base+path+'/publish',{data:{expectedVersion:current.version+1,orderVersion:current.order.version,
    expectedDevelopmentBasis:current.developmentBasis,expectedSourceRevision:before.sourceRevision,expectedReadinessRevision:current.readiness?.revision},headers:{'idempotency-key':randomUUID()}});
   expect(rejected.status()).toBe(409);expect(await rejected.text()).toContain('制单来源已更新');
   expect((await f.runtime.run(scene,f.root,()=>service.read(f.root,orderId))).publishedVersion).toBe(before.publishedVersion);
   await page.getByRole('button',{name:'返回原制单',exact:true}).click();
   await page.locator('#instruction-version').selectOption(String(before.publishedVersion));
   await page.getByText('已发布制单版本 '+before.publishedVersion,{exact:true}).first().waitFor();
   // Approval can deliver an actual toast on top of the workbook button.
   // Acknowledge it through the original control before opening history.
   await notices(page);
   await page.emulateMedia({media:'print'});
   const publishedImages=page.locator('.instruction-paper img');
   expect(await publishedImages.count()).toBeGreaterThan(0);
   await publishedImages.evaluateAll(nodes=>Promise.all(nodes.map(node=>(node as HTMLImageElement).decode())));
   const paper=await page.locator('.instruction-paper').innerText();
   expect(paper).toContain('工厂交期');
   expect(paper).not.toMatch(/客户交期|合同交付期|2027-03-01|2027-03-05/);
   await page.pdf({path:join(h.evidence,'g1-history.pdf'),preferCSSPageSize:true});
   await page.emulateMedia({media:'screen'});
   await open.click();
   expect(await page.locator('.factory-order').innerText()).not.toContain('2027-03-01');
   await page.locator('.factory-book').getByRole('button',{name:'打印本表 / 保存 PDF'}).click();
   await decodePublishedPreview(page);
   const preview=await page.frameLocator('iframe[title="工厂制单正式稿"]').locator('body').innerText();
   expect(preview).toContain('工厂交期');
   expect(preview).not.toMatch(/客户交期|合同交付期|2027-03-01|2027-03-05/);
   await page.getByRole('dialog',{name:'A4 已发布制单'}).getByRole('button',{name:'关闭'}).click();
   expect(await page.locator('.factory-order').innerText()).not.toContain('2027-03-05');
   expect(await page.getByRole('button',{name:'保存草稿',exact:true}).count()).toBe(0);
  }catch(error){console.error((await page.locator('body').innerText()).slice(-1250));throw error;}finally{await context.unrouteAll({behavior:'wait'});await context.close();}
 });
 it('restores raw unsaved instruction input after real reload and stays without writes beyond the original autosave delay',async()=>{
  const f=h.f,fixture=await prepare(),path='/api/digital-production/orders/'+fixture.orderId+'/instruction',tab=await h.open(f.root.actorId,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());const input=page.locator('#instruction-styleName');await input.waitFor();await notices(page);
   const raw='  TEST 未提交原字符串  ';await input.fill(raw);await page.reload();await input.waitFor();expect(await input.inputValue()).toBe(raw);await page.getByText('已恢复本页未提交修改；不会自动保存，请继续编辑或明确保存。',{exact:true}).waitFor();
   // This wait deliberately checks the existing1200ms autosave boundary.
   await page.waitForTimeout(1350);expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT')).toHaveLength(0);
   const untouched=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId));expect(untouched.version).toBe(fixture.before.version);expect(untouched.document).toEqual(fixture.before.document);
   await notices(page);const result=page.waitForResponse(response=>response.url().endsWith(path)&&response.request().method()==='PUT');await page.getByRole('button',{name:'保存草稿',exact:true}).click();expect((await result).status()).toBe(200);
   await expect.poll(()=>input.inputValue()).toBe(raw.trim());await page.reload();await input.waitFor();expect(await input.inputValue()).toBe(raw.trim());await page.waitForTimeout(1350);
   expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT')).toHaveLength(1);
  }catch(error){await writeFile(join(h.evidence,'raw-instruction-reload-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('recovers a committed PUT lost to503 by one original-key GET after actual reload, without replaying the PUT',async()=>{
  const f=h.f,fixture=await prepare(),path='/api/digital-production/orders/'+fixture.orderId+'/instruction',tab=await h.open(f.root.actorId,390,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());let lost=false;
   await page.route('**'+path,async route=>{
    if(route.request().method()==='PUT'&&!lost){lost=true;const original=await route.fetch();expect(original.status()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_COMMITTED_SAVE_RECEIPT_LOST',message:'TEST 原保存已提交，浏览器回执丢失'}})});}else await route.continue();
   });
   const input=page.locator('#instruction-styleName');await input.waitFor();await notices(page);const result=page.waitForResponse(response=>response.url().endsWith(path)&&response.request().method()==='PUT');const raw='  TEST 原保存结果未知  ';await input.fill(raw);expect((await result).status()).toBe(503);await page.getByRole('button',{name:'只读核对原制单保存结果',exact:true}).waitFor();
   const calls=h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT');expect(calls).toHaveLength(1);expect(calls[0]!.status).toBe(200);expect(calls[0]!.key).toBeTruthy();
   await page.reload();const check=page.getByRole('button',{name:'只读核对原制单保存结果',exact:true});await check.waitFor();expect(await page.locator('#instruction-styleName').textContent()).toBe(raw);await page.waitForTimeout(1350);expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT')).toHaveLength(1);
   await notices(page);await check.click();await page.getByText('原制单保存已确认成功。',{exact:true}).waitFor();await expect.poll(()=>page.locator('#instruction-styleName').inputValue()).toBe(raw.trim());
   const receipt=h.requests.filter(row=>row.session===tab.session&&row.method==='GET'&&row.path.startsWith(path+'/save-receipt?'));expect(receipt).toHaveLength(1);expect(new URL(receipt[0]!.path,h.base).searchParams.get('key')).toBe(calls[0]!.key);
   const commands=await h.db.query('SELECT payload_hash FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[f.root.actorId,`instruction:${fixture.orderId}:save`,calls[0]!.key]);expect(commands.rows).toHaveLength(1);expect(commands.rows[0]!.payload_hash).toBe(calls[0]!.bodyHash);
   const after=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId));expect(after.version).toBe(fixture.before.version+1);expect(after.document.styleName).toBe(raw.trim());expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT')).toHaveLength(1);
  }catch(error){await writeFile(join(h.evidence,'unknown-save-reload-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('keeps an independent PO approval envelope across actual reload and reads its receipt without another approval POST',async()=>{
  const f=h.f,fixture=await prepare();
  const requested=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.requestDate(f.root,fixture.orderId,{orderVersion:fixture.before.currentOrderVersion,changes:fixture.before.customerPoDates!.map(row=>({lineId:row.lineId,expectedVersion:row.version,date:'2027-03-05'})),reason:'TEST genuine PO approval response loss'},randomUUID()));
  const original=requested.dateRequests.find(row=>row.reason==='TEST genuine PO approval response loss')!,path=`/api/digital-production/orders/${fixture.orderId}/instruction/date-requests/${original.requestId}/decision`,tab=await h.open(f.root.actorId,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());let lost=false;
   await page.route('**'+path,async route=>{if(route.request().method()==='POST'&&!lost){lost=true;const response=await route.fetch();expect(response.status()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_COMMITTED_DECISION_LOST',message:'TEST 原批准已提交，浏览器回执丢失'}})});}else await route.continue();});
   const approve=page.getByRole('button',{name:'同意',exact:true});await approve.waitFor();await notices(page);const result=page.waitForResponse(response=>response.url().endsWith(path)&&response.request().method()==='POST');await approve.click();expect((await result).status()).toBe(503);
   await page.getByRole('button',{name:'只读核对原交期决定结果',exact:true}).waitFor();const writes=h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='POST');expect(writes).toHaveLength(1);
   await page.reload();const check=page.getByRole('button',{name:'只读核对原交期决定结果',exact:true});await check.waitFor();await page.waitForTimeout(1350);await notices(page);await check.click();await page.getByText('原客户交期决定已确认成功。',{exact:true}).waitFor();
   const reads=h.requests.filter(row=>row.session===tab.session&&row.path.startsWith(path+'-receipt?')&&row.method==='GET');expect(reads).toHaveLength(1);expect(new URL(reads[0]!.path,h.base).searchParams.get('key')).toBe(writes[0]!.key);expect(new URL(reads[0]!.path,h.base).searchParams.get('approved')).toBe('true');
   expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='POST')).toHaveLength(1);const after=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId));expect(after.dateRequests.find(row=>row.requestId===original.requestId)?.status).toBe('已批准');expect(after.customerPoDates!.map(row=>row.date)).toEqual(['2027-03-05']);
  }catch(error){await writeFile(join(h.evidence,'unknown-decision-reload-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('retains a later raw draft and durable known success when original receipt recovery is followed by a failed current-sheet read',async()=>{
  const f=h.f,fixture=await prepare(),path='/api/digital-production/orders/'+fixture.orderId+'/instruction',fault={readPath:path,failRead:false},tab=await h.open(f.root.actorId,1165,fault,'/ui/digital-production?instruction='+fixture.orderId);
  let release:(()=>void)|undefined;const held=new Promise<void>(resolve=>{release=resolve;});
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());let first=true;
   await page.route('**'+path,async route=>{
    if(route.request().method()==='PUT'&&first){first=false;const response=await route.fetch();expect(response.status()).toBe(200);await held;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_ORIGINAL_SAVE_LOST',message:'TEST 原保存回执丢失，较新编辑保留'}})});}else await route.continue();
   });
   const input=page.locator('#instruction-styleName');await input.waitFor();await notices(page);const old='  TEST 先提交的原稿  ',newer='  TEST 之后继续输入的稿  ';await input.fill(old);
   await expect.poll(()=>h.requests.filter(row=>row.session===tab.session&&row.method==='PUT'&&row.path===path).length,{timeout:5000}).toBe(1);expect(await input.isDisabled()).toBe(false);await input.fill(newer);release!();
   await page.getByRole('button',{name:'只读核对原制单保存结果',exact:true}).waitFor();await page.reload();const check=page.getByRole('button',{name:'只读核对原制单保存结果',exact:true});await check.waitFor();expect(await page.locator('#instruction-styleName').textContent()).toBe(newer);
   await notices(page);fault.failRead=true;await check.click();await page.getByText('原制单保存已确认成功。',{exact:true}).waitFor();await page.getByRole('alert').filter({hasText:'原提交已确认成功，最新资料尚未读取'}).waitFor();expect(await page.locator('#instruction-styleName').inputValue()).toBe(newer);
   await page.reload();await input.waitFor();expect(await input.inputValue()).toBe(newer);await page.getByText('原制单保存已确认成功。',{exact:true}).waitFor();await page.waitForTimeout(1350);
   expect(h.requests.filter(row=>row.session===tab.session&&row.method==='PUT'&&row.path===path)).toHaveLength(1);
   const saved=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId));expect(saved.document.styleName).toBe(old.trim());expect(saved.version).toBe(fixture.before.version+1);
   await notices(page);const response=page.waitForResponse(row=>row.url().endsWith(path)&&row.request().method()==='PUT');await page.getByRole('button',{name:'保存草稿',exact:true}).click();expect((await response).status()).toBe(200);await expect.poll(()=>input.inputValue()).toBe(newer.trim());
   const writes=h.requests.filter(row=>row.session===tab.session&&row.method==='PUT'&&row.path===path);expect(writes).toHaveLength(2);expect(writes[1]!.key).not.toBe(writes[0]!.key);expect((await f.runtime.run(fixture.scene,f.root,()=>fixture.service.read(f.root,fixture.orderId))).version).toBe(fixture.before.version+2);
  }catch(error){await writeFile(join(h.evidence,'later-draft-known-success-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{release?.();await tab.context.close();}
 });
 it('keeps the readonly receipt entry when the original sheet projection is temporarily unavailable after reload',async()=>{
  const f=h.f,fixture=await prepare(),path='/api/digital-production/orders/'+fixture.orderId+'/instruction',fault={readPath:path,failRead:false},tab=await h.open(f.root.actorId,1165,fault,'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());let first=true;
   await page.route('**'+path,async route=>{if(route.request().method()==='PUT'&&first){first=false;const response=await route.fetch();expect(response.status()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_SAVE_LOST_BEFORE_READ',message:'TEST 原保存结果未知'}})});}else await route.continue();});
   const input=page.locator('#instruction-styleName');await input.waitFor();await notices(page);await input.fill('TEST no current sheet but original receipt retained');await page.getByRole('button',{name:'只读核对原制单保存结果',exact:true}).waitFor();
   fault.failRead=true;await page.reload();const check=page.getByRole('button',{name:'只读核对原制单保存结果',exact:true});await check.waitFor();await page.getByRole('alert').filter({hasText:'TEST 设置读取暂时失败'}).waitFor();expect(await page.locator('#instruction-styleName').count()).toBe(0);await page.waitForTimeout(1350);
   await notices(page);await check.click();await page.getByText('原制单保存已确认成功。',{exact:true}).waitFor();await input.waitFor();expect(await input.inputValue()).toBe('TEST no current sheet but original receipt retained');
   expect(h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='PUT')).toHaveLength(1);expect(h.requests.filter(row=>row.session===tab.session&&row.method==='GET'&&row.path.startsWith(path+'/save-receipt?'))).toHaveLength(1);
  }catch(error){await writeFile(join(h.evidence,'missing-sheet-receipt-entry-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('reads only the current authorized actor fixed save command and leaves actual PG business evidence unchanged',async()=>{
  const f=h.f,fixture=await prepare(),path='/api/digital-production/orders/'+fixture.orderId+'/instruction',tab=await h.open(f.root.actorId,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;await page.locator('#instruction-styleName').waitFor();await notices(page);const key=randomUUID(),response=await page.request.put(h.base+path,{headers:{'idempotency-key':key},data:{expectedVersion:fixture.before.version,orderVersion:fixture.before.order.version,sourceRound:fixture.before.sourceRound,document:{...fixture.before.document,styleName:'TEST minimal original own save receipt'}}});expect(response.status()).toBe(200);
   const snapshot=async()=>(await h.db.query(`SELECT
    (SELECT version FROM digital_instruction_documents WHERE production_order_id=$1) AS version,
    (SELECT count(*)::int FROM digital_instruction_attachment_bindings WHERE production_order_id=$1) AS bindings,
    (SELECT count(*)::int FROM digital_preparation_instruction_events WHERE production_order_id=$1) AS work,
    (SELECT count(*)::int FROM audit_events WHERE entity_id=$1::text) AS audits,
    (SELECT count(*)::int FROM digital_production_commands WHERE command LIKE $2 OR command=$3) AS commands,
    (SELECT count(*)::int FROM digital_production_notification_events WHERE task_id IN(SELECT task_id FROM digital_production_task_access WHERE production_order_id=$1)) AS notifications`,[fixture.orderId,`instruction:${fixture.orderId}:%`,`po-customer:${fixture.orderId}:decision`])).rows[0];
   const before=await snapshot(),read=await page.request.get(h.base+path+'/save-receipt?key='+key);expect(read.status()).toBe(200);const receipt=await read.json();expect(receipt).toMatchObject({status:'completed',action:'save',actorId:f.root.actorId,orderId:fixture.orderId,key,savedVersion:fixture.before.version+1,sourceRound:fixture.before.sourceRound});expect(Object.keys(receipt).sort()).toEqual(['status','action','actorId','orderId','key','payloadHash','savedVersion','orderVersion','sourceRound'].sort());
   const missing=await page.request.get(h.base+path+'/save-receipt?key='+randomUUID());expect(missing.status()).toBe(200);expect(await missing.json()).toMatchObject({status:'unconfirmed',action:'save',actorId:f.root.actorId,orderId:fixture.orderId});
   const published=(await h.db.query('SELECT actor_id,key FROM digital_production_commands WHERE command=$1 LIMIT 1',[`instruction:${fixture.orderId}:publish`])).rows[0]!;expect(published).toBeTruthy();const other=await h.open(published.actor_id,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
   try{
    await other.page.locator('#instruction-styleName').waitFor();const wrongActor=await other.page.request.get(h.base+path+'/save-receipt?key='+key),wrongCommand=await other.page.request.get(h.base+path+'/save-receipt?key='+published.key);expect(wrongActor.status()).toBe(200);expect(wrongCommand.status()).toBe(200);
    expect(await wrongActor.json()).toEqual({status:'unconfirmed',action:'save',actorId:published.actor_id,orderId:fixture.orderId,key});expect(await wrongCommand.json()).toEqual({status:'unconfirmed',action:'save',actorId:published.actor_id,orderId:fixture.orderId,key:published.key});
   }finally{await other.context.close();}
   const stranger=await h.dedicated('worker','TEST unrelated receipt reader '+randomUUID()),denied=await h.open(stranger.id,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
   try{const rejected=await denied.page.request.get(h.base+path+'/save-receipt?key='+key);expect([403,404]).toContain(rejected.status());expect(await rejected.text()).not.toContain(receipt.payloadHash);}finally{await denied.context.close();}
   expect(await snapshot()).toEqual(before);
  }finally{await tab.context.close();}
 });
 it('keeps a real original decision receipt readable after approval is revoked in the same authenticated session, and denies it after object read is revoked',async()=>{
  const f=h.f,manager=await h.dedicated('owner_group','TEST dedicated original PO approver '+randomUUID());
  const technical=await f.access.assignRole(h.admin,{userId:manager.id,roleCode:'pmc',reason:'TEST retain original technical read after approval revoked'});
  await f.access.assignRole(h.admin,{userId:manager.id,roleCode:'finance_read',reason:'TEST retain authenticated identity after object access revoked'});
  const fixture=await prepare(),requested=await f.runtime.run(fixture.scene,f.root,()=>fixture.service.requestDate(f.root,fixture.orderId,{orderVersion:fixture.before.currentOrderVersion,changes:fixture.before.customerPoDates!.map(row=>({lineId:row.lineId,expectedVersion:row.version,date:'2027-03-06'})),reason:'TEST original approver current read only receipt'},randomUUID()));
  const original=requested.dateRequests.find(row=>row.reason==='TEST original approver current read only receipt')!,path=`/api/digital-production/orders/${fixture.orderId}/instruction/date-requests/${original.requestId}/decision`,key=randomUUID(),tab=await h.open(manager.id,1165,{},'/ui/digital-production?instruction='+fixture.orderId);
  try{
   const page=tab.page;await page.locator('#instruction-styleName').waitFor();await notices(page);
   const decision=await page.request.post(h.base+path,{headers:{'idempotency-key':key},data:{approved:false}});expect(decision.status(),await decision.text()).toBe(200);
   await f.access.revokeRole(h.admin,manager.assignmentId,'TEST revoke only approval authority, original read remains');
   const me=await page.request.get(h.base+'/api/auth/me');expect(me.status()).toBe(200);expect((await me.json()).user.businessRoles).not.toContain('owner_group');
   const sheet=await page.request.get(h.base+`/api/digital-production/orders/${fixture.orderId}/instruction`);expect(sheet.status()).toBe(200);expect((await sheet.json()).canApproveDate).toBe(false);
   const snapshot=async()=>(await h.db.query(`SELECT (SELECT count(*)::int FROM digital_po_customer_decisions WHERE request_id=$1) AS decisions,(SELECT count(*)::int FROM digital_production_commands WHERE actor_id=$2 AND command=$3) AS commands,(SELECT count(*)::int FROM audit_events WHERE entity_id=$4::text) AS audit`,[original.requestId,manager.id,`po-customer:${fixture.orderId}:decision`,fixture.orderId])).rows[0];
   const before=await snapshot(),read=await page.request.get(h.base+path+'-receipt?key='+key+'&approved=false');expect(read.status()).toBe(200);const receipt=await read.json();expect(receipt).toMatchObject({status:'completed',actorId:manager.id,orderId:fixture.orderId,requestId:original.requestId,approved:false,key});expect(Object.keys(receipt).sort()).toEqual(['status','action','actorId','orderId','requestId','approved','key','payloadHash'].sort());
   const refused=await page.request.post(h.base+path,{headers:{'idempotency-key':randomUUID()},data:{approved:false}});expect(refused.status()).toBe(403);expect(await snapshot()).toEqual(before);
   await f.access.revokeRole(h.admin,technical.assignmentId,'TEST revoke original object read, retain login');expect((await page.request.get(h.base+'/api/auth/me')).status()).toBe(200);
   const denied=await page.request.get(h.base+path+'-receipt?key='+key+'&approved=false');expect([403,404]).toContain(denied.status());expect(await denied.text()).not.toContain(receipt.payloadHash);expect(await snapshot()).toEqual(before);
  }catch(error){await writeFile(join(h.evidence,'same-session-decision-receipt-permissions-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('uses order accessory purposes for the merchandiser workbook and both factory sheets',async()=>{
  const {db,f,evidence}=h,designer=f.people['sample-designer']!,merch=f.people.merchandiser!,warehouse=f.people.warehouse!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),instructions=new ProductionInstructionService(db,true);
  h.setCollectionScene(undefined);
  const style='TEST-041-'+randomUUID().slice(0,8),today=beijingCalendarDate(new Date());
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const main={materialId:randomUUID(),category:'主布',fabricType:'梭织',label:'主布',supplier:'TEST',name:'TEST 棉布',width:'150',weight:'200',composition:'棉',consumption:'1',color:'黑',specification:'测试',quantity:'10',requiredThisRound:true,available:true,expectedDate:null,quantityUnit:'米',pricingUnit:'米',unitPrice:'12.5'};
  const trim=(name:string,expense?:string,samplePurpose?:string)=>({...main,materialId:randomUUID(),category:'辅料',fabricType:undefined,name,label:name,available:false,expectedDate:today,quantityUnit:'个',pricingUnit:'个',unitPrice:'0.35',designerUsage:'1',expense,samplePurpose});
  const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
    measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图'}],
    materials:[main,trim('TEST 滑扣','车缝辅料'),trim('TEST 纽扣','尾部辅料','车缝'),trim('TEST 吊牌','车缝辅料','吊牌'),trim('TEST 旧袋','尾部辅料'),trim('TEST 旧扣','车缝辅料'),trim('TEST 旧料')]});
  await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
  const design=await h.open(designer.actorId,1363,{},'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
  try{
   const {page}=design;
   await page.getByRole('navigation',{name:'单据章节'}).getByRole('button',{name:'面辅料',exact:true}).click();
   const usage=page.getByRole('combobox',{name:/滑扣.*用途/}).first();
   await usage.click();await page.getByRole('option',{name:'包装',exact:true}).click();
   const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/sources/'+sourceId+'/development'));
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const response=await saved;expect(response.status(),response.url()).toBe(200);
  }finally{await design.close();}
  const draft=await forms.read(designer,sourceId);
  expect(draft.document!.materials[1]).toMatchObject({samplePurpose:'包装',expense:'车缝辅料'});
  await forms.publish(designer,sourceId,draft.version,randomUUID());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',requiresColorMatching:false,designStyleNo:style,orderDate:today,primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:true},
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:addCalendarDays(today,180),sizes:[{size:'M',quantity:10}]}]}),randomUUID(),sourceId);
  const id=order.productionOrderId;
  // Only production prerequisites are prepared by the existing technical and fabric fixture.
  await productionReadinessFixture(db,f.root,id,f.people['pattern-room-worker']!.actorId,warehouse,{leaveAccessoriesForReceipt:true});
  const tab=await h.open(merch.actorId,1363,{},'/ui/digital-production?instruction='+id);
  const {page}=tab;
  try{
   await serveImages(tab.context);
   const book=page.locator('.factory-book'),pick=(name:string)=>book.getByRole('button',{name,exact:true}).click();
   const open=async()=>{
    const button=page.getByRole('button',{name:'工厂十表',exact:true});
    await button.waitFor();await notices(page);await button.click();
    await book.getByRole('button',{name:/^辅料/}).first().click();
   };
   await open();
   const choices=book.locator('select[aria-label^="分类 "]');
   const groups=()=>choices.evaluateAll(nodes=>nodes.map(node=>(node as HTMLSelectElement).value));
   const expected=['包装','车缝','包装','包装','车缝','待分类'];
   await book.screenshot({path:join(evidence,'accessory-groups.png')});
   expect(await groups()).toEqual(expected);
   await pick('订购辅料');expect(await groups()).toEqual(expected);
   // One manual override and one previously unclassified row must survive saving and publishing.
   await choices.nth(4).selectOption('包装');
   await choices.nth(5).selectOption('车缝');
   await pick('主单');
   await book.getByLabel('款名',{exact:true}).fill('TEST 041');
   await book.getByLabel('类型',{exact:true}).fill('上衣');
   const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/instruction')&&!!r.request().postDataJSON().document.date);
   await book.getByLabel('制单日期').fill(beijingCalendarDate(new Date()));
   const response=await saved;expect(response.status(),response.url()).toBe(200);
   await page.reload();await open();
   const after=['包装','车缝','包装','包装','包装','车缝'];
   expect(await groups()).toEqual(after);
   const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/instruction/publish'));
   await page.getByRole('button',{name:'发布有效制单',exact:true}).click();
   const receipt=await submitted;
   expect(receipt.status(),receipt.url()).toBe(200);
   const frozen=await instructions.read(merch,id,db,(await receipt.json()).publishedVersion);
   expect(frozen.isPublishedSnapshot).toBe(true);
   expect(frozen.document.accessories.map(r=>r.group)).toEqual(after);
   await page.getByRole('button',{name:'返回原制单',exact:true}).click();
   await page.locator('#instruction-version').selectOption(String(frozen.version));
   await page.getByText('已发布制单版本 '+frozen.version,{exact:true}).first().waitFor();
   await page.getByRole('button',{name:'打印 / 保存 PDF',exact:true}).click();
   await decodePublishedPreview(page);
   const frame=page.frameLocator('iframe[title="工厂制单正式稿"]');
   for(const name of ['辅料','订购辅料']){
    const section=frame.locator('section[data-name="'+name+'"]');
    const contents=async(part:string)=>section.locator('table').filter({hasText:part+'辅料区'}).innerText();
    const sewing=await contents('车缝'),packing=await contents('包装');
    expect(sewing).toContain('TEST 纽扣');expect(sewing).not.toContain('TEST 滑扣');
    expect(packing).toContain('TEST 滑扣');expect(packing).not.toContain('TEST 纽扣');
    expect(packing).toContain('TEST 吊牌');
    await section.screenshot({path:join(evidence,name+'.png')});
   }

   await writeFile(join(evidence,'accessory-groups.json'),JSON.stringify({sourceId,id,expected,after,version:frozen.version,rows:frozen.document.accessories}));
  }catch(error){await writeFile(join(evidence,'accessory-failure.txt'),await page.locator('body').innerText());throw error;}finally{await tab.close();}
 });
});

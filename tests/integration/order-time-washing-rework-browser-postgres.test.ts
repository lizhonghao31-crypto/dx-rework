import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import {pendingReceivingView} from '../../apps/api/src/receiving/pending-receiving-view.js';
import {OrderTimePlanRepository} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {reviseOrderTimePlan} from '@dx-rework/contracts/order-time-plan';
import {prepareTimeFrameworkConfiguration} from '@dx-rework/contracts/order-time-settings';
import {randomUUID} from 'node:crypto';
import {r5OneHourConfiguration} from '../helpers/r5-order-time-fixture.js';
import {OrderTimeSettingsService} from '../../apps/api/src/production-platform/order-time-settings-service.js';
import {factoryReturnLogistics} from '../../apps/api/src/production-platform/factory-return-logistics.js'
import {receivingForecast} from '../../apps/api/src/production-platform/receiving-forecast.js'
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js'
import {join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {admittedFrameworkProductionFixture,nativeReturnedFactoryFixture,failedFrameworkWashingFixture,prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('original authenticated App manager rewash plan and assigned logistics',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{
  h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-rewash-app-evidence-')),{fullApp:true,orderTimeFlow:true});
  await prepareRewashSettings(h.f);
 });
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 it.each([['after_receipt',1165],['factory',390]] as const)('arranges independent %s P through the original page before logistics at width %s',async(mode,width)=>{
  const {scene,orderId,inspectionId,washing,repo,resource}=await failedFrameworkWashingFixture(h.f,mode);
  const before=await h.f.runtime.run(scene,h.f.root,()=>repo.current(resource()));
  const manager=await h.open(h.f.root.actorId,width,{},'/ui/digital-production?timeOrder='+orderId);
  let intentId='';
  try{
   const page=manager.page;await page.getByRole('heading',{name:'本单时效调整',exact:false}).waitFor();
   await page.getByText('新增返洗计划',{exact:true}).click();
   const fields=page.locator('.r5-time-washing').filter({has:page.getByText('新增返洗计划',{exact:true})});
   await fields.getByLabel('安排本次返洗',{exact:true}).check();
   const quantity=fields.getByLabel('本次计划数量',{exact:true});
   await quantity.fill('');await page.getByRole('alert').filter({hasText:'有效的本轮返洗计划数量'}).waitFor();
   await fields.getByLabel('安排本次返洗',{exact:true}).uncheck();
   expect(await quantity.isDisabled()).toBe(true);
   await fields.getByLabel('安排本次返洗',{exact:true}).check();
   expect(await quantity.isEnabled()).toBe(true);expect(await quantity.inputValue()).toBe('1');
   await quantity.fill('2');await page.getByRole('alert').filter({hasText:'有效的本轮返洗计划数量'}).waitFor();
   expect(await page.getByRole('button',{name:'提交',exact:true}).isDisabled()).toBe(true);
   const preview=page.waitForResponse(response=>response.url().endsWith('/order-time/preview')&&response.request().method()==='POST');
   await quantity.fill('1');const responsePreview=await preview;expect(responsePreview.status()).toBe(200);
   const proposal=await responsePreview.json();
   // The verified inspection starts the original preshrink window. A rewash adds
   // work without moving the adopted return target or acknowledging a risk for the manager.
   if(mode==='factory'){
    const returnWork=before!.input.work.find(work=>work.parameterKey==='return_logistics')!;
    const planned=Object.values(before!.input.frameworkPlans!)[0]!.arranged.find(target=>target.id===returnWork.id)!.end.at;
    expect(proposal).toMatchObject({feasibility:'insufficient',factoryCommitments:[{status:'insufficient',plannedReceipt:planned}]});
    expect(proposal.factoryCommitments[0].lateMinutes).toBeGreaterThan(0);
   }else expect(proposal.feasibility).toBe('sufficient');
   await expect.poll(()=>page.getByRole('button',{name:'提交',exact:true}).isEnabled()).toBe(true);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   await page.screenshot({path:join(h.evidence,`rewash-arrange-${mode}-${width}.png`),fullPage:true});
   const arranged=page.waitForResponse(response=>response.url().endsWith('/order-time/arrange')&&response.request().method()==='POST');
   await page.getByRole('button',{name:'提交',exact:true}).scrollIntoViewIfNeeded();
   await page.getByRole('button',{name:'提交',exact:true}).click();
   if(mode==='factory'){
    const risk=page.getByRole('dialog',{name:'提交本单时效',exact:true});await risk.waitFor();
    expect(await risk.innerText()).toContain('工厂交货晚');
    expect(h.requests.some(call=>call.session===manager.session&&call.method==='POST'&&call.path.endsWith('/order-time/arrange'))).toBe(false);
    await risk.getByRole('button',{name:'确认',exact:true}).click();
   }
   const response=await arranged;expect(response.status()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({fingerprint:proposal.fingerprint,acceptLate:mode==='factory'});
   await page.getByText('本单新安排已生效。',{exact:true}).waitFor();
   const saved=await h.f.runtime.run(scene,h.f.root,()=>repo.current(resource()));
   expect(saved!.revision).toBe(before!.revision+1);expect(saved!.input.rewashing).toHaveLength(1);
   const row=saved!.input.rewashing![0]!;intentId=row.intentId;expect(row.inspectionId).toBe(inspectionId);
   expect(h.requests.filter(call=>call.session===manager.session&&call.method==='POST'&&call.path.endsWith('/order-time/arrange'))).toHaveLength(1);
  }catch(error){await writeFile(join(h.evidence,`manager-failure-${mode}.txt`),await manager.page.locator('body').innerText());await manager.page.screenshot({path:join(h.evidence,`manager-failure-${mode}.png`),fullPage:true});throw error;}finally{await manager.context.close();}
  await h.f.advance(scene,'2026-11-17T08:10:00.000Z');
  const logistics=await h.open(h.f.people['embroidery-washing-merchandiser']!.actorId,width,{},`/ui/digital-production?factory=${orderId}&factoryAction=washing`);
  try{
   const page=logistics.page,panel=page.locator('#factory-washing');
   await panel.locator('details > summary').first().waitFor();await panel.locator('details > summary').first().click();
   await panel.getByLabel('办理',{exact:true}).selectOption('rework');
   await panel.getByLabel('对应不合格检查',{exact:true}).selectOption(inspectionId);
   await panel.getByLabel('本轮正式计划',{exact:true}).selectOption(intentId);
   await panel.getByLabel('本次数量',{exact:true}).fill('1');
   expect(await panel.getByLabel('实际发生时间（北京时间，未知留空）',{exact:true}).count()).toBe(0);
   const started=page.waitForResponse(response=>response.url().endsWith(`/orders/${orderId}/bulk-washing`)&&response.request().method()==='POST');
   await panel.getByRole('button',{name:'保存',exact:true}).click();expect((await started).status()).toBe(200);
   await expect.poll(()=>panel.getByText(/返洗发出／开始 1/).count()).toBe(1);
   const scope=(await h.f.runtime.run(scene,h.f.root,()=>washing.read(h.f.root,orderId))).scopes[0]!;
   const start=scope.facts.find(fact=>(fact.kind==='send'||fact.kind==='factory_start')&&fact.rewashWorkId===intentId)!;
   expect(start).toMatchObject({kind:mode==='factory'?'factory_start':'send',reworkOfInspectionId:inspectionId,quantity:1});
   expect(scope.windows.find(window=>window.id===start.id)).toMatchObject({startedAt:'2026-11-17T08:10:00.000Z',dueAt:'2026-11-17T09:10:00.000Z'});
   expect(scope.facts.find(fact=>fact.id===inspectionId)).toMatchObject({qualifiedQuantity:1,voided:false});
   expect(await panel.getByText(/洗水费用：/).count()).toBe(0);
   expect(h.requests.filter(call=>call.session===logistics.session&&call.method==='POST'&&call.path.endsWith('/bulk-washing'))).toHaveLength(1);
   expect(h.errors).toEqual([]);
   await page.screenshot({path:join(h.evidence,`rewash-logistics-${mode}-${width}.png`),fullPage:true});
  }finally{await logistics.context.close();}
 });
 it('rechecks the original empty input after removing the last previewed rewash and submits once without a false concurrency conflict',async()=>{
  const {scene,orderId,repo,resource}=await failedFrameworkWashingFixture(h.f,'after_receipt');
  const before=await h.f.runtime.run(scene,h.f.root,()=>repo.current(resource()));
  const tab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-production?timeOrder='+orderId);
  try{
   const page=tab.page;await page.getByRole('heading',{name:'本单时效调整',exact:false}).waitFor();
   await page.getByText('新增返洗计划',{exact:true}).click();const checkbox=page.getByLabel('安排本次返洗',{exact:true});
   const selected=page.waitForResponse(response=>response.url().endsWith('/order-time/preview')&&response.request().method()==='POST');
   await checkbox.check();expect((await selected).status()).toBe(200);
   await expect.poll(()=>page.getByRole('button',{name:'提交',exact:true}).isEnabled()).toBe(true);
   const cleared=page.waitForResponse(response=>response.url().endsWith('/order-time/preview')&&response.request().method()==='POST'&&response.request().postDataJSON().rewashing.length===0);
   await checkbox.uncheck();const empty=await cleared;expect(empty.status()).toBe(200);const check=await empty.json();
   await expect.poll(()=>page.getByRole('button',{name:'提交',exact:true}).isEnabled()).toBe(true);
   const arranged=page.waitForResponse(response=>response.url().endsWith('/order-time/arrange')&&response.request().method()==='POST');
   await page.getByRole('button',{name:'提交',exact:true}).click();const response=await arranged;
   expect(response.request().postDataJSON()).toMatchObject({rewashing:[],fingerprint:check.fingerprint});expect(response.status()).toBe(200);
   await page.getByText('本单新安排已生效。',{exact:true}).waitFor();
   const after=await h.f.runtime.run(scene,h.f.root,()=>repo.current(resource()));
   expect(after!.revision).toBe(before!.revision+1);expect(after!.input.rewashing??[]).toEqual([]);expect(after!.input.work.map(work=>work.id)).toEqual(before!.input.work.map(work=>work.id));
   expect(h.requests.filter(call=>call.session===tab.session&&call.method==='POST'&&call.path.endsWith('/order-time/arrange'))).toHaveLength(1);
  }finally{await tab.context.close();}
 });
 it('uses the adopted return duration at actual factory shipment without moving the batch on later edits',async()=>{
  const f=h.f,manager=f.people['production-management']!;
  const cfg=new OrderTimeSettingsService(f.db,true,true),std=await cfg.read(f.root),v=r5OneHourConfiguration();
  v.nodes.factory_production_work={kind:'forecast',minutes:240,calendar:'continuous',reminder:{enabled:true,percent:70}};
  v.nodes.return_logistics={kind:'forecast',minutes:2880,calendar:'continuous',reminder:{enabled:true,percent:70}};
  await cfg.save(f.root,{expectedVersion:std.version,values:prepareTimeFrameworkConfiguration(v)},randomUUID());
  const {scene,orderId,lineId,ready,requests,resource}=await admittedFrameworkProductionFixture(f);
  h.setCollectionScene(scene);
  const tab=await h.open(manager.actorId,1363,{},'/ui/digital-production?timeOrder='+orderId);
  try{
   const p=tab.page;
   await p.getByRole('navigation',{name:'本单时效阶段'}).getByRole('button',{name:/回货与装箱/}).click();
   const value=p.getByLabel('工厂回仓物流预计本次用时',{exact:true});
   expect(await value.inputValue()).toBe('2');
   const wait=p.waitForResponse(res=>res.url().endsWith('/preview')&&res.request().postDataJSON()?.overrides?.return_logistics?.minutes===4320);
   await value.fill('3');await value.blur();const preview=await (await wait).json();
   const send=p.waitForResponse(res=>res.url().endsWith('/arrange')&&res.request().method()==='POST');
   await p.getByRole('button',{name:'提交',exact:true}).first().click();
   if(preview.feasibility==='insufficient')await p.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   expect((await send).status()).toBe(200);
  }finally{await tab.close();}
  const range={fromInclusive:'2026-11-19T16:00:00.000Z',toExclusive:'2026-11-20T16:00:00.000Z'};
  const warehouse=async()=>(await pendingReceivingView(f.db,[orderId],{page:1,search:'',status:'all'})).items;
  const journey=new DigitalJourneyQuery(f.db);
  const po=async()=> (await journey.read(manager,orderId,undefined,true)).fixedSchedule!.scopes.find(scope=>scope.lineId===lineId)!;
  const arrived={earliest:range.fromInclusive,latest:'2026-11-20T15:59:59.999Z'};
  const estimate={factoryShippedOn:'2026-11-17',expectedFactoryReturnDate:'2026-11-20',expectedFactoryReturnThrough:'2026-11-20',estimateExpired:false};
  const {receiver,service,productionId,cut}=await f.runtime.run(scene,f.root,async()=>{
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0].cutting_order_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:2,attachmentIds:[await f.image(cutter)]},randomUUID());
   const shipped=await nativeReturnedFactoryFixture(f,{orderId,lineId,caseId:ready.caseId});
   expect(await factoryReturnLogistics(f.db,orderId,businessNow())).toMatchObject([{shippedOn:'2026-11-17',estimatedMinutes:4320,arrivalRange:range,actualDispatchedAt:null}]);
   expect(await receivingForecast(f.db,orderId,2,0,businessNow())).toMatchObject({state:'estimated',range,netExpected:2});
   expect(await warehouse()).toMatchObject([{...estimate,balance:{remaining:2}}]);
   return {...shipped,cut};
  });
  const dest=await h.open(f.people.merchandiser!.actorId,1363,{},'/ui/digital-production?factory='+orderId);
  try{
   const panel=dest.page.getByText('工厂发回仓物流预计',{exact:true});await panel.click();
   expect(await panel.locator('..').innerText()).toContain('2026/11/20');
  }finally{await dest.close();}
  await f.advance(scene,'2026-11-17T09:00:00.000Z');
  const single=await f.runtime.run(scene,f.root,async()=>{
   const overrides={return_logistics:{...v.nodes.return_logistics!,minutes:5760}};
   const preview=await requests.check(manager,{kind:'arrangement',resource:resource()},overrides);
   await requests.arrange(manager,{resource:resource(),fingerprint:preview.fingerprint,overrides,acceptLate:true},randomUUID());
   expect(await factoryReturnLogistics(f.db,orderId,businessNow())).toMatchObject([{estimatedMinutes:4320,arrivalRange:range}]);
   expect(await warehouse()).toMatchObject([{...estimate,balance:{remaining:2}}]);
   // Check the value the cockpit actually displays, not just the raw shipment.
   const current=await po();
   expect(current.nodes.find(n=>n.id==='return_logistics:'+lineId)).toMatchObject({businessCompleted:false,availabilityBound:arrived});
   // Early logistics cannot cancel the independent readiness of inspection
   // and packing. Check each stage against its approved start and prior work.
   const inspection=current.nodes.find(n=>n.id==='garment_inspection:'+lineId)!;
   const packing=current.nodes.find(n=>n.id==='garment_packing:'+lineId)!;
   expect(inspection.availabilityBound?.earliest).toBe('2026-11-19T17:00:00.000Z');
   expect(packing.availabilityBound?.earliest).toBe('2026-11-21T11:00:00.000Z');
   expect(current.completionEstimate?.earliest).toBe(packing.availabilityBound!.earliest);
   await new JourneyFactRepository(f.db).buildOne(resource());
   return current;
  });
  // The manager's list contains multiple orders. Resolve their own clocks,
  // outside the single order's guarded arrangement transaction.
  const list=await journey.list(manager,JourneyFilterSchema.parse({scope:'production'}));
  const summary=list.items.find(item=>item.orderId===orderId)!.fixedSchedule!.scopes.find(scope=>scope.lineId===lineId)!;
  expect(summary.nodes.find(n=>n.id==='return_logistics:'+lineId)?.availabilityBound).toEqual(arrived);
  expect(summary.completionEstimate).toEqual(single.completionEstimate);
  const cockpit=await h.open(manager.actorId,1363,{},'/ui/digital-cockpit?selected='+orderId);
  try{
   await cockpit.page.getByRole('button',{name:'回货与装箱节点明细',exact:true}).first().click();
   const text=cockpit.page.locator('.cockpit-node-forecast').filter({hasText:'2026-11-20 00:00:00 至 2026-11-20 23:59:59.999'});
   await text.first().waitFor();
  }finally{await cockpit.close();}
  await f.advance(scene,range.toExclusive);
  await f.runtime.run(scene,f.root,async()=>{
   const late=await po();
   expect(late.nodes.find(n=>n.id==='return_logistics:'+lineId)).toMatchObject({businessCompleted:false,estimateKind:'lower_bound',availabilityBound:{earliest:range.toExclusive}});
   expect(late.completionEstimate).toMatchObject({kind:'lower_bound',earliest:'2026-11-21T11:00:00.000Z',latest:null});
   expect(await warehouse()).toMatchObject([{...estimate,estimateExpired:true,balance:{remaining:2}}]);
   await service.create(receiver,{cuttingOrderId:cut,productionOrderId:productionId,factoryDecisionId:null,documentQuantity:2,actualQuantity:2,attachmentIds:[await f.image(receiver)]},randomUUID());
   expect(await warehouse()).toMatchObject([{...estimate,balance:{remaining:0}}]);
   expect((await po()).nodes.find(n=>n.id==='return_logistics:'+lineId)).toMatchObject({businessCompleted:true,estimateKind:'actual',availabilityBound:{earliest:range.toExclusive,latest:range.toExclusive}});
   expect(await receivingForecast(f.db,orderId,2,2,businessNow())).toMatchObject({state:'collected',remaining:0});
   expect(await factoryReturnLogistics(f.db,orderId,businessNow())).toMatchObject([{hasReceived:true,estimatedMinutes:4320}]);
  });
 });
 it('keeps an unconfirmed calendar unknown and ignores an earlier transaction adopting a later plan after shipment',async()=>{
  const f=h.f,{scene,orderId,ready,lineId,repo,resource}=await admittedFrameworkProductionFixture(f);
  await f.runtime.run(scene,f.root,async()=>{
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0].cutting_order_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:2,attachmentIds:[await f.image(cutter)]},randomUUID());
   const adopt=async(store:OrderTimePlanRepository)=>{
    const old=(await store.current(resource()))!;
    const plan=reviseOrderTimePlan(old.input.plan,{return_logistics:{kind:'forecast',minutes:5760,calendar:'continuous',reminder:{enabled:true,percent:70}}});
    return store.confirm({resource:resource(),expectedRevision:old.revision,actorId:f.root.actorId,time:old.time,
     eventRef:'test:'+randomUUID(),requestKey:randomUUID(),value:{...old.input,plan}},async()=>({updates:{},value:old.input}));
   };
   const atShipment=(await repo.current(resource()))!;
   const pending=await f.db.connect();
   try{
    await pending.query('BEGIN');
    await nativeReturnedFactoryFixture(f,{orderId,lineId,caseId:ready.caseId});
    // The current editor requires a calendar. Exercise only the reader for
    // historical data where the stored rule schema permits null.
    const historical=await repo.shipmentPlans(orderId);
    const prior=[...historical.values()][0]!;
    prior.input.plan=reviseOrderTimePlan(prior.input.plan,{return_logistics:{kind:'forecast',minutes:2880,calendar:null,reminder:{enabled:true,percent:70}}});
    const read=vi.spyOn(OrderTimePlanRepository.prototype,'shipmentPlans').mockResolvedValue(historical);
    try{
     expect.soft((await factoryReturnLogistics(f.db,orderId,businessNow()))[0]?.arrivalRange).toBeNull();
     expect((await pendingReceivingView(f.db,[orderId],{page:1,search:'',status:'open'})).items).toMatchObject([{factoryShippedOn:'2026-11-17',expectedFactoryReturnDate:null,expectedFactoryReturnThrough:null}]);
     expect.soft((await receivingForecast(f.db,orderId,2,0,businessNow())).state).toBe('unknown');
    }finally{read.mockRestore();}
    const later=await adopt(new OrderTimePlanRepository(pending));
    await pending.query('COMMIT');
    expect((await repo.current(resource()))?.id).toBe(later.id);
   }catch(error){await pending.query('ROLLBACK');throw error;}finally{pending.release();}
   expect(await factoryReturnLogistics(f.db,orderId,businessNow())).toMatchObject([{snapshotId:atShipment.id}]);
  });
 });
});

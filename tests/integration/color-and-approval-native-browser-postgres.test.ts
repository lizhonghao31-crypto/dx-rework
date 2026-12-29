import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {beijingCalendarDate,DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {SeriesPlanService} from '../../apps/api/src/production-platform/series-plan-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {pendingReviews} from '../../apps/api/src/production-platform/cost-review.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('original signed material and approval actions',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{
  h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-preparation-actions-')),
   {fullApp:true,orderTimeFlow:true,merchandiserWorkbench:true});
  console.log('Original action evidence',h.evidence);
  await prepareRewashSettings(h.f);
 });
 afterAll(async()=>{if(h)try{await h.writeEvidence();}finally{await h.dispose();}});

 it('keeps the real QC record but rejects stale assignments and corrections after design selects no color matching',async()=>{
  const {db,f}=h,leader=f.people['production-management']!,designer=f.people['sample-designer']!,qc=f.people.qc!;
  const identity=new DigitalProductionIdentityService(db,true),plans=new SeriesPlanService(db),service=new ProductionReadinessService(db);
  const style='TEST-COLOR-'+randomUUID();
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(new Date()),requiresColorMatching:true,
   primaryMerchandiserId:f.people.merchandiser!.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:style,color:'黑',customerDeliveryDate:beijingCalendarDate(new Date(Date.now()+180*86_400_000)),sizes:[{size:'M',quantity:1}]}],
  }),randomUUID());
  const target={kind:'order' as const,id:order.productionOrderId},path='/ui/digital-production?materialOrder='+target.id;
  const manager=await h.open(leader.actorId,1165,{},path);
  try{
   const page=manager.page;
   await page.getByText('指定对色确认人',{exact:true}).click();
   await page.locator('select[aria-label="对色确认人"]').selectOption(qc.actorId);
   await page.getByLabel('其现有岗位').selectOption('quality_control');
   const assign=async(reason:string)=>{
    await page.getByLabel('安排原因',{exact:true}).fill(reason);
    const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/production-readiness/responsibility')),
     page.getByRole('button',{name:'保存人员安排',exact:true}).click()]);
    return res;
   };
   expect((await assign('TEST 需要对色')).status()).toBe(200);
   const inspector=await h.open(qc.actorId,1165,{},path);
   try{
    const p=inspector.page,panel=p.locator('.preparation-readiness');
    await panel.locator('[data-preparation-kind="color_confirmation"]').getByRole('button',{name:'登记',exact:true}).click();
    expect(await panel.locator('input[type="datetime-local"]').count()).toBe(0);
    const record=async(note:string)=>{
     await panel.getByLabel('本次情况 / 订正原因').fill(note);
     const [res]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials')),
      panel.getByRole('button',{name:'保存本项记录'}).click()]);
     return res;
    };
    const saved=await record('TEST 原对色实绩');
    expect(saved.status(),await saved.text()).toBe(200);
    const original=(await service.read(qc,target)).facts.find(row=>row.kind==='color_confirmation')!;
    expect(original).toMatchObject({recordedBy:qc.actorId,note:'TEST 原对色实绩',state:'ready',valid:true});
    expect(original.occurredAt).toBeTruthy();
    const corrected=await record('TEST 仅补对色备注');
    expect(corrected.status(),await corrected.text()).toBe(200);
    const before=await service.read(qc,target);
    const current=before.facts.find(row=>row.kind==='color_confirmation')!;
    expect(current).toMatchObject({recordId:original.recordId,version:original.version+1,occurredAt:original.occurredAt,note:'TEST 仅补对色备注'});
    expect(before.history.filter(r=>r.kind==='color_confirmation')).toHaveLength(2);
    const milestones=(await db.query(`SELECT occurred_at,source_version,reason FROM digital_series_source_events
      WHERE production_order_id=$1 AND node_key='color_confirmation' AND scope_ref='whole' AND source_record_id=$2 ORDER BY source_version`,
      [target.id,original.recordId])).rows;
    expect(milestones.map(row=>[row.source_version,new Date(row.occurred_at).toISOString(),row.reason])).toEqual([
     [original.version,original.occurredAt,original.note],[current.version,original.occurredAt,current.note]]);
    const update=async(requiresColorMatching:boolean|null)=>plans.context(designer,target.id,{
     expectedOrderVersion:(await identity.read(designer,target.id)).version,salesSeries:null,salesYear:null,
     requiresColorMatching,reason:'TEST 更正路线'},randomUUID());
    await update(false);
    const stale=await assign('TEST 旧页重新安排');
    expect(stale.status(),await stale.text()).toBe(409);
    expect(await stale.text()).toContain('无需对色');
    const correction=await record('TEST 旧页订正');
    expect(correction.status(),await correction.text()).toBe(409);
    expect(await correction.text()).toContain('无需对色');
    // Replaying the original successful write must not reopen its old edit action.
    const replay=await service.record(qc,target,saved.request().postDataJSON(),saved.request().headers()['idempotency-key']!);
    expect(replay.canRecord).not.toContain('color_confirmation');
    const after=await service.read(qc,target);
    expect(after.history).toEqual(before.history);
    expect(after.responsibility).toEqual(before.responsibility);
    expect(after.canRecord).not.toContain('color_confirmation');
    const root=await service.read(f.root,target);
    expect(root.canRecord).not.toContain('color_confirmation');
    expect(root.canAssign).toBe(false);
    for(const tab of [manager,inspector]){
     await tab.page.goto(h.base+path+'&materialKind=color_confirmation');
     const area=tab.page.locator('.preparation-readiness');
     await area.getByText('刷新物料记录').waitFor();
     expect(await area.getByText('指定对色确认人').count()).toBe(0);
     expect(await area.locator('[data-preparation-kind="color_confirmation"]').count()).toBe(0);
     await area.getByText(/原记录与历史版本/).click();
     await area.getByText(/TEST 原对色实绩/).waitFor();
    }
    const todos=await h.open(qc.actorId,1165,{},'/ui/my-tasks?q='+style);
    try{
     await todos.page.locator('.my-todos-workspace').waitFor();
     expect(await todos.page.locator('.my-todo-row').filter({hasText:style}).filter({hasText:'对色'}).count()).toBe(0);
    }finally{await todos.close();}
    await update(null);
    expect((await service.read(leader,target)).canAssign).toBe(true);
    expect((await service.read(qc,target)).canRecord).toContain('color_confirmation');
    const resubmission=saved.request().postDataJSON();
    const withdrawn=await service.record(qc,target,{...resubmission,state:'withdrawn',expectedVersion:current.version,
     occurredAt:null,note:'TEST 撤回原对色'},randomUUID());
    expect(withdrawn.facts.find(row=>row.kind==='color_confirmation')?.occurredAt).toBeNull();
    const redone=await service.record(qc,target,{...resubmission,expectedVersion:current.version+1,note:'TEST 实际重新对色'},randomUUID());
    const completion=redone.facts.find(row=>row.kind==='color_confirmation')!;
    expect(Date.parse(completion.occurredAt!)).toBeGreaterThan(Date.parse(original.occurredAt!));
   }finally{await inspector.close();}
  }finally{await manager.close();}
 });

 it('keeps finance and final review actions reachable beside a visible reminder, including returns',async()=>{
  const {f,db}=h;
  const {id,source,designer,order}=await f.costReady('无',2,{legacyCaseBeforeCostReview:true,poQuantities:[40,60],poColors:['黑','蓝'],
   orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false}}});
  const quotes=new DigitalQuotationService(db,true),resource={kind:'source' as const,id:source.sourceId};
  const finance=await h.dedicated('finance_director'),owner=await bindFixtureCraftApprover(f);
  const resubmit=async()=>{
   const q=await quotes.read(designer,resource),previous=q.costReviews![0]!;
   expect(previous.status).toBe('returned');
   const sent=await quotes.sendCosts(designer,resource,{expectedVersion:q.version,confirmationVersion:q.confirmedVersion!,
    round:1,documentVersion:q.presentation!.sourceVersion!,previousReview:previous.id},randomUUID());
   return sent.costReviews![0]!.id;
  };
  const act=async(reviewId:string,final:boolean,sendBack:boolean,commitWidth:number)=>{
   const actor=final?owner.actorId:finance.id,endpoint=final?'final-decision':'decision';
   const name=sendBack?'退回设计师':final?'终审通过':'初审通过';
   const tab=await h.open(actor,390,{},'/ui/my-tasks');
   try{
    const p=tab.page,task=p.locator('.my-todo-row').filter({hasText:order.designStyleNo}).filter({hasText:'成本核价单'});
    await task.waitFor();expect(await task.count()).toBe(1);
    await task.getByText(/成本核价单/).first().click();
    const action=p.getByRole('button',{name,exact:true});
    await action.waitFor();
    // Only the interrupting notice is synthetic. Both role sessions, todos and decisions use the native application.
    const notice={eventId:randomUUID(),title:'TEST 核价审核待处理',actionable:true,
     context:{styleNo:order.designStyleNo,orderId:id,colors:['黑','蓝'],poNumbers:['TEST-1','TEST-2']},
     createdAt:new Date().toISOString(),route:{routeName:'cost_review',entityId:reviewId,todoId:reviewId}};
    await p.route('**/digital-production/notifications/**',r=>r.fulfill({headers:{'x-dx-rework-actor-id':actor},
     json:{notification:notice,remainingCount:1}}));
    await p.evaluate(()=>window.dispatchEvent(new Event('dx-rework:todo-refresh')));
    const reminder=p.getByRole('region',{name:'站内提醒'});
    await reminder.getByText(notice.title).waitFor();
    if(sendBack){
     await p.getByLabel('退回明细').selectOption({index:1});
     const reason=p.getByLabel('退回原因');
     await reason.fill('TEST 请核对首项');await reason.blur();
    }
    for(const width of [1363,1024,390].filter(w=>w!==commitWidth).concat(commitWidth)){
     await p.setViewportSize({width,height:width===390?844:850});
     await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
     await action.scrollIntoViewIfNeeded();
     await expect.poll(()=>action.evaluate(button=>{
      const rect=button.getBoundingClientRect(),toast=document.querySelector('.digital-notification-toast')!;
      const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
      return {visible:getComputedStyle(toast).visibility==='visible',uncovered:button.contains(hit),above:toast.getBoundingClientRect().bottom<=rect.top};
     }),{message:name+' at '+width,timeout:3000}).toEqual({visible:true,uncovered:true,above:true});
     await action.click({trial:true});
     await p.screenshot({path:join(h.evidence,endpoint+'-'+(sendBack?'return':'approve')+'-'+width+'.png')});
    }
    const [response]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/'+reviewId+'/'+endpoint)),action.click()]);
    expect(response.ok(),await response.text()).toBe(true);
    expect((await response.json()).status).toBe(sendBack?'returned':final?'approved':'pending');
    expect(h.requests.filter(r=>r.session===tab.session&&r.path.endsWith('/'+reviewId+'/'+endpoint))).toHaveLength(1);
    expect((await pendingReviews(db,owner,reviewId)).length).toBe(!final&&!sendBack?1:0);
   }finally{await tab.close();}
  };
  await act(await resubmit(),false,true,1363);
  let approved='';
  for(const width of [1363,1024,390]){
   const review=await resubmit();
   await act(review,false,false,width);
   await act(review,true,width!==390,width);
   approved=review;
  }
  expect((await db.query('SELECT approved_by,decided_by FROM digital_cost_finance_approvals JOIN digital_cost_decisions USING(review_id) WHERE review_id=$1',[approved])).rows)
   .toEqual([{approved_by:finance.id,decided_by:owner.actorId}]);
  expect((await quotes.read(designer,resource)).costReviews![0]).toMatchObject({id:approved,status:'approved'});
 });
});

import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {beijingCalendarDate,DigitalOrderCreateSchema,type InitialCustomerOrderDraft} from '@dx-rework/contracts/digital-production';
import {DevelopmentRevisionSchema} from '@dx-rework/contracts/digital-development-rounds';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import type {NumberedDraftInput,OrderNumberContext} from '@dx-rework/contracts/digital-order-number';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {activateDevelopmentDraft} from '../../apps/api/src/production-platform/development-source-lifecycle.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {OrderNumberRepository} from '../../apps/api/src/production-platform/order-number-repository.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {DigitalProductionNotificationService} from '../../apps/api/src/production-platform/notification-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {createIndependentDevelopmentRevision} from '../../apps/api/src/production-platform/development-revision-source.js';
import {observedBusinessTime} from '../../apps/api/src/acceptance-clock/business-time.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {r5RoleFixture} from '../helpers/r5-role-fixture.js';
import {numberedDevelopmentSheetFixture} from '../helpers/numbered-development-document-fixture.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {OrderTimeRequestService} from '../../apps/api/src/production-platform/order-time-request-service.js';
import {orderTimeNativeExecutor} from '../../apps/api/src/production-platform/order-time-native-commands.js';
import {orderTimeCreated} from '../../apps/api/src/production-platform/order-time-created.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {PatternRoomPriceService} from '../../apps/api/src/pattern-room/price-service.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
const day=new Date('2026-11-24T08:00:00Z');
const context=(changes:Partial<OrderNumberContext>={}):OrderNumberContext=>({
  kind:'development',customerCode:'BO',productGroup:'女装',salesYear:2027,salesSeries:'P05',...changes,
});
const draft=(changes:Partial<OrderNumberContext>={}):NumberedDraftInput=>({
  developmentType:'头版',temporaryStyleNo:null,numbering:context(changes),
});

(url?describe.sequential:describe.skip)('X1 original durable workbench order identity',()=>{
  let f:Awaited<ReturnType<typeof businessAnchorFixture>>,service:DigitalProductionIdentityService;
  let designer:Awaited<ReturnType<typeof businessAnchorFixture>>['root'];
  const draftDocument=async(numbering:OrderNumberContext)=>{
    const sheet=numberedDevelopmentSheetFixture('TEST 原编号开发',true);
    const order:InitialCustomerOrderDraft={customerCode:numbering.customerCode??'',designStyleNo:'',temporaryStyleNo:null,
      productGroup:numbering.productGroup!,salesYear:numbering.salesYear,salesSeries:numbering.salesSeries,requiresColorMatching:false,
      orderDate:beijingCalendarDate(day),contractDeliveryDate:null,lines:[{poNumber:null,formalStyleNo:null,temporaryStyleNo:null,color:'',colorForeign:null,deliveryDate:null,sizes:[{size:'',quantity:''}]}]};
    return {...initialDevelopmentDocument(),workbenchSheet:sheet,quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],
      measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图' as const}],
      customerOrderDraft:{withOrder:false,order,stage:'formal' as const}};
  };
  beforeAll(async()=>{
    f=await businessAnchorFixture(url!);
    service=new DigitalProductionIdentityService(f.db,true,undefined,()=>day);
    designer=f.people['sample-designer']!;
    await f.db.query("UPDATE app_users SET display_name='李辉' WHERE id=$1",[designer.actorId]);
    await f.db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('BO','TEST BO',ARRAY['男装','女装','男童']),('BOM','TEST BOM',ARRAY['女装'])");
  },60_000);
  afterAll(async()=>{await f?.dispose();});

  const prepareDesignerNumbering=async()=>{
    const settings=await service.orderNumberSettings(f.root);
    if(settings.values.designers.some(entry=>entry.userId===designer.actorId&&entry.code==='LH'))return;
    await service.saveOrderNumberSettings(f.root,{...settings.values,expectedVersion:settings.version,
      designers:[...settings.values.designers.filter(entry=>entry.userId!==designer.actorId),{userId:designer.actorId,code:'LH'}]},randomUUID());
  };

  it('authorizes only current settings administrators and validates normalized, unambiguous code maps',async()=>{
    const root=f.root,manager=f.people['production-management']!;
    const read=await service.orderNumberSettings(root);
    expect(read.designers).toContainEqual({userId:designer.actorId,name:'李辉',suggestion:'LH',needsReview:false});
    expect(await service.orderNumberSettings(manager)).toEqual(read);
    await expect(service.orderNumberSettings(designer)).rejects.toMatchObject({statusCode:403});
    await expect(service.orderNumberSettings(f.people.owner!)).rejects.toMatchObject({statusCode:403});
    const values={boys:'B',girls:'G',designers:[{userId:designer.actorId,code:'LH'}]};
    await expect(service.saveOrderNumberSettings(root,{expectedVersion:0,...values,boys:'M'},randomUUID())).rejects.toThrow('产品分类代码必须互不重复');
    await expect(service.saveOrderNumberSettings(root,{expectedVersion:0,...values,boys:'MW'},randomUUID())).rejects.toThrow('相同前缀');
    await expect(service.saveOrderNumberSettings(root,{expectedVersion:0,...values,designers:[...values.designers,values.designers[0]!]},randomUUID())).rejects.toThrow('必须唯一');
    await f.db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('bo','TEST duplicate normalized',ARRAY['女装'])");
    await expect(service.saveOrderNumberSettings(root,{expectedVersion:0,...values},randomUUID())).rejects.toThrow('相同前缀');
    await f.db.query("UPDATE digital_production_customers SET enabled=false WHERE code='bo'");
    const body={expectedVersion:0,...values},key=randomUUID();
    const saved=await service.saveOrderNumberSettings(manager,body,key);
    expect(saved.version).toBe(1);
    expect(await service.saveOrderNumberSettings(manager,body,key)).toEqual(saved);
    await expect(service.saveOrderNumberSettings(root,body,randomUUID())).rejects.toThrow('设置已更新');
    await expect(service.saveOrderNumberSettings(designer,{...body,expectedVersion:1},randomUUID())).rejects.toMatchObject({statusCode:403});
    const mapCases=[
      [context(),'BOWLH2027P05-001'],[context({productGroup:'男装'}),'BOMLH2027P05-001'],
      [context({salesSeries:null}),'BOWLH2027P00-001'],
      [context({customerCode:null}),'DEVWLH2027P05-001'],
      [context({customerCode:null,salesSeries:null}),'DEVWLH2027P00-001'],
    ] as const;
    for(const [input,example] of mapCases)expect(await service.previewOrderNumber(root,{...input,designerId:designer.actorId})).toMatchObject({example});
    expect(await service.previewOrderNumber(root,{...context({kind:'preorder',customerCode:null,salesSeries:null,salesYear:null}),designerId:designer.actorId}))
      .toEqual({missing:['销售年份','客户','销售系列']});
    expect((await f.db.query('SELECT count(*)::int AS count FROM digital_order_number_series')).rows[0].count).toBe(0);
  });

  it('resumes the same unnumbered original draft, cannot publish it, and allocates two different numbers in concurrent original transactions',async()=>{
    const incomplete=draft({salesYear:null}),firstKey=randomUUID();
    const first=await service.reserveNumberedDraft(designer,incomplete,firstKey);
    expect(first.orderNumber).toBeNull();
    expect(await service.reserveNumberedDraft(designer,incomplete,firstKey)).toEqual(first);
    expect((await service.developmentDrafts(designer,1,'')).items).toContainEqual(expect.objectContaining({sourceId:first.sourceId,designStyleNo:null}));
    const db=await f.db.connect();
    try {
      await db.query('BEGIN');
      await expect(activateDevelopmentDraft(db,designer,first.sourceId,observedBusinessTime(()=>day))).rejects.toThrow('订单ID生成后才能发布');
    } finally {
      await db.query('ROLLBACK');
      db.release();
    }
    const second=await service.reserveNumberedDraft(designer,incomplete,randomUUID());
    const historical=await service.createSource(designer,{developmentType:'头版',designStyleNo:'BOWLH2027P05-001',temporaryStyleNo:null,customerCode:'BO'},randomUUID(),true);
    const forms=new DigitalDevelopmentService(f.db,true,undefined,()=>day),publishKey=randomUUID();
    await expect(service.bindDraftNumber(designer,first.sourceId,context(),randomUUID())).rejects.toThrow('由正式发布生成');
    const drafts=await Promise.all([first,second].map(async ({sourceId})=>forms.save(designer,sourceId,{expectedVersion:0,document:await draftDocument(context())},randomUUID())));
    expect((await f.db.query('SELECT count(*)::int AS n FROM digital_order_number_claims WHERE source_id=ANY($1::uuid[])',[[first.sourceId,second.sourceId]])).rows[0].n).toBe(0);
    const interrupted=await f.db.connect();
    try {
      await interrupted.query('BEGIN');
      await interrupted.query('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[first.sourceId]);
      await expect(new OrderNumberRepository(interrupted).bind(first.sourceId,{...context(),designerId:designer.actorId},true)).resolves.toBe('BOWLH2027P05-002');
      await expect(interrupted.query('COMMIT')).rejects.toMatchObject({code:'23514',message:expect.stringContaining('first native publication')});
    }finally{await interrupted.query('ROLLBACK');interrupted.release();}
    expect(await forms.read(designer,first.sourceId)).toMatchObject({status:'draft',numberedIdentity:{orderNumber:null},customerCode:null,version:drafts[0]!.version});
    const [a,b]=await Promise.all([
      forms.publish(designer,first.sourceId,drafts[0]!.version,publishKey),
      forms.publish(designer,second.sourceId,drafts[1]!.version,randomUUID()),
    ]);
    expect([a.designStyleNo,b.designStyleNo].sort()).toEqual(['BOWLH2027P05-002','BOWLH2027P05-003']);
    expect(a.sourceId).toBe(first.sourceId);
    expect(b.sourceId).toBe(second.sourceId);
    expect(await forms.publish(designer,first.sourceId,drafts[0]!.version,publishKey)).toEqual(a);
    expect(await service.bindDraftNumber(designer,a.sourceId,context({customerCode:'PD',salesYear:2028,salesSeries:'P03'}),randomUUID()))
      .toEqual({sourceId:a.sourceId,orderNumber:a.designStyleNo});
    expect((await service.developmentDrafts(designer,1,a.designStyleNo)).items).toEqual([]);
    const versions=(await f.db.query('SELECT source_id,design_style_no FROM digital_production_sources WHERE source_id=ANY($1::uuid[])',
      [[historical.sourceId,a.sourceId,b.sourceId]])).rows;
    expect(versions).toContainEqual({source_id:historical.sourceId,design_style_no:'BOWLH2027P05-001'});
    expect((await f.db.query('SELECT count(*)::int AS count FROM digital_order_number_claims WHERE source_id=ANY($1::uuid[])',[[a.sourceId,b.sourceId]])).rows[0].count).toBe(2);
    await expect(f.db.query("UPDATE digital_production_sources SET design_style_no='NEW' WHERE source_id=$1",[a.sourceId])).rejects.toMatchObject({code:'55000'});
    await expect(f.db.query('DELETE FROM digital_order_number_claims WHERE source_id=$1',[a.sourceId])).rejects.toMatchObject({code:'55000'});
    const deletion=await service.deletions().preview(f.root,{ids:[a.sourceId]});
    expect((await service.deletions().remove(f.root,{orders:deletion.orders.map(({id,revision})=>({id,revision}))},randomUUID())).results)
      .toEqual([{id:a.sourceId,status:'deleted'}]);
    const next=await service.reserveNumberedDraft(designer,draft(),randomUUID());
    expect(next.orderNumber).toBeNull();
    const nextDraft=await forms.save(designer,next.sourceId,{expectedVersion:0,document:await draftDocument(context())},randomUUID());
    expect((await forms.publish(designer,next.sourceId,nextDraft.version,randomUUID())).designStyleNo).toBe('BOWLH2027P05-004');
  });

  it('retains the pure development identity and formal PO identity under real publication and confirmation',async()=>{
    await prepareDesignerNumbering();
    const input=draft({customerCode:null,salesSeries:'P07'}),key=randomUUID();
    const saved=await service.reserveNumberedDraft(designer,input,key);
    expect(saved.orderNumber).toBeNull();
    expect(await service.reserveNumberedDraft(designer,input,key)).toEqual(saved);
    const forms=new DigitalDevelopmentService(f.db,true,undefined,()=>day);
    const document=await draftDocument(input.numbering);
    const original=await forms.save(designer,saved.sourceId,{expectedVersion:0,document},randomUUID());
    const published=await forms.publish(designer,saved.sourceId,original.version,randomUUID()),orderNumber=published.designStyleNo;
    expect(orderNumber).toBe('DEVWLH2027P07-001');
    const orderInput=DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'女装',designStyleNo:orderNumber,requiresColorMatching:false,
      salesYear:2028,salesSeries:'P03',orderDate:beijingCalendarDate(day),lines:[
        {formalPoNo:'TEST-X1-WHITE',color:'白',customerWarehouseArrivalDate:'2027-03-01',sizes:[{size:'M',quantity:6}]},
        {formalPoNo:'TEST-X1-BLACK',color:'黑',customerWarehouseArrivalDate:'2027-03-02',sizes:[{size:'M',quantity:4}]},
      ]});
    await expect(service.createOrder(designer,orderInput,randomUUID())).rejects.toMatchObject({code:'23505'});
    const missingLastDate={...orderInput,lines:[orderInput.lines[0]!,{...orderInput.lines[1]!,customerWarehouseArrivalDate:null}]};
    await expect(service.createOrder(designer,missingLastDate,randomUUID(),saved.sourceId)).rejects.toMatchObject({statusCode:400,message:expect.stringContaining('PO 2')});
    expect((await f.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[saved.sourceId])).rowCount).toBe(0);
    const order=await service.createOrder(designer,orderInput,randomUUID(),saved.sourceId);
    expect(order).toMatchObject({sourceId:saved.sourceId,customerCode:'PD',designStyleNo:orderNumber,salesYear:2028,salesSeries:'P03'});
    expect(order.lines.map(line=>line.formalPoNo)).toEqual(['TEST-X1-WHITE','TEST-X1-BLACK']);
    expect(await service.orders(designer,1,orderNumber)).toMatchObject({total:1,items:[{productionOrderId:order.productionOrderId}]});
    expect(await service.orders(designer,2,orderNumber)).toMatchObject({total:1,items:[]});
    expect(await service.sources(designer,1,orderNumber)).toMatchObject({total:1,items:[{sourceId:saved.sourceId,customerCode:null}]});
    const journeys=new DigitalJourneyQuery(f.db);
    const journey=await journeys.read(designer,saved.sourceId);
    const identity={kind:'production',businessNumber:orderNumber,reason:null};
    expect(journey).toMatchObject({sourceId:saved.sourceId,orderId:order.productionOrderId,designStyleNo:orderNumber,identity});
    expect(journey.lines.map(line=>line.formalStyleNo)).toEqual(['TEST-X1-WHITE','TEST-X1-BLACK']);
    const exported=await journeys.export(f.root,JourneyFilterSchema.parse({search:orderNumber}));
    expect(exported).toMatchObject({total:1,items:[{orderId:order.productionOrderId,identity}]});
    expect((await forms.publishedVersion(designer,saved.sourceId,1,original.version+1)).designStyleNo).toBe(orderNumber);
    const client=await f.db.connect();
    let revision,task;
    try {
      await client.query('BEGIN');
      revision=await createIndependentDevelopmentRevision(client,designer,saved.sourceId,DevelopmentRevisionSchema.parse({
        basedOnRound:1,document:published.document!,origin:'客户新增要求',customerComment:'TEST 新版',internalProblem:'',
        explanation:'TEST 保留母单编号',categories:['版型'],affectedNodes:['纸样'],outputKind:'整件样板',
      }));
      task=await new DigitalProductionTaskService(f.db).createWithClient(client,f.root,{
        resource:{kind:'order',id:order.productionOrderId},kind:'budget',routeId:randomUUID(),
        routeVersion:1,occurrence:1,assigneeId:designer.actorId,
      });
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
    expect(revision.sourceId).not.toBe(saved.sourceId);
    expect(await journeys.read(designer,revision.sourceId)).toMatchObject({
      designStyleNo:orderNumber+' · 复版1',identity:{kind:'development',businessNumber:orderNumber,reason:null},
    });
    const notices=new DigitalProductionNotificationService(f.db);
    await notices.runOnce();
    let claimed;
    for(let index=0;index<12;index++){
      const earlier=(await notices.claim(designer,true)).notification;
      if(!earlier)break;
      if(earlier.route.entityId===task.taskId){claimed=earlier;break;}
      await notices.acknowledge(designer,earlier.eventId);
    }
    expect(claimed).toMatchObject({route:{entityId:task.taskId},context:{
      orderId:order.productionOrderId,businessNumber:orderNumber,poNumbers:['TEST-X1-WHITE','TEST-X1-BLACK'],
    }});
    expect(await service.bindDraftNumber(designer,saved.sourceId,context({customerCode:'PD',salesYear:2028,salesSeries:'P03'}),randomUUID()))
      .toEqual({sourceId:saved.sourceId,orderNumber});
  });

  it('does not bind a number after the original delete command wins the source lock',async()=>{
    const current=await service.orderNumberSettings(f.root);
    if(!current.version)await service.saveOrderNumberSettings(f.root,{
      expectedVersion:0,boys:null,girls:null,designers:[{userId:designer.actorId,code:'LH'}],
    },randomUUID());
    const {sourceId}=await service.reserveNumberedDraft(designer,draft({salesYear:null}),randomUUID());
    const plan=await service.deletions().preview(f.root,{ids:[sourceId]});
    const blocker=await f.db.connect();
    const awaiting=(query:string)=>expect.poll(async()=>Boolean((await f.db.query(`SELECT 1 FROM pg_stat_activity
      WHERE application_name=current_setting('application_name') AND wait_event_type='Lock' AND btrim(query)=$1`,[query])).rowCount),
      {timeout:2000}).toBe(true);
    let deletion:Promise<unknown>|undefined;
    let bind:Promise<unknown>|undefined;
    try{
      await blocker.query('BEGIN');
      await blocker.query('SELECT * FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[sourceId]);
      deletion=service.deletions().remove(f.root,{orders:plan.orders.map(({id,revision})=>({id,revision}))},randomUUID()).catch(error=>error);
      await awaiting('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE');
      bind=service.bindDraftNumber(designer,sourceId,context(),randomUUID()).catch(error=>error);
      await awaiting('SELECT * FROM digital_production_sources WHERE source_id=$1 FOR UPDATE');
    }finally{await blocker.query('ROLLBACK');blocker.release();}
    expect(await deletion).toEqual({results:[{id:sourceId,status:'deleted'}]});
    expect(await bind).toMatchObject({statusCode:410});
    expect((await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows)
      .toEqual([{design_style_no:null}]);
    expect((await f.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
  });

  it('expands to 1000, keeps counter history monotonic and refuses reusing an issued stem for another account',async()=>{
    const input=draft({customerCode:null,salesSeries:'P08',productGroup:'男装'});
    const prefix='DEVMLH2027P08';
    // Isolated large-prefix state for the serialization boundary; first issue below is native.
    await f.db.query('INSERT INTO digital_order_number_series(prefix,components,last_number) VALUES($1,$2,999)',[prefix,{
      customerCode:null,productGroup:'男装',designerId:designer.actorId,salesYear:2027,salesSeries:'P08',
    }]);
    const reserved=await service.reserveNumberedDraft(designer,input,randomUUID());
    expect(reserved.orderNumber).toBeNull();
    const forms=new DigitalDevelopmentService(f.db,true,undefined,()=>day);
    const ready=await forms.save(designer,reserved.sourceId,{expectedVersion:0,document:await draftDocument(input.numbering)},randomUUID());
    expect((await forms.publish(designer,reserved.sourceId,ready.version,randomUUID())).designStyleNo).toBe(prefix+'-1000');
    await expect(f.db.query('UPDATE digital_order_number_series SET last_number=1 WHERE prefix=$1',[prefix])).rejects.toMatchObject({code:'55000'});
    const before=await service.orderNumberSettings(f.root);
    const {actor:alternate}=await r5RoleFixture(f.db,f.access,f.root,'sample_designer');
    await f.db.query("UPDATE app_users SET display_name='单乐' WHERE id=$1",[alternate.actorId]);
    expect((await service.orderNumberSettings(f.root)).designers).toContainEqual({
      userId:alternate.actorId,name:'单乐',suggestion:'SL',needsReview:true,
    });
    await expect(service.bindDraftNumber(alternate,(await service.sources(designer,1,'DEVWLH2027P07-001')).items[0]!.sourceId,context(),randomUUID()))
      .rejects.toMatchObject({statusCode:404});
    await expect(service.saveOrderNumberSettings(f.root,{
      expectedVersion:before.version,...before.values,designers:[{userId:alternate.actorId,code:'LH'}],
    },randomUUID())).rejects.toThrow('已用于其他资料组合');
  });

  it('uses the published time standard to preview and approve an unnumbered formal draft through both native writes',async()=>{
    await prepareDesignerNumbering();
    await prepareRewashSettings(f);
    const scene=await f.scene('2026-11-19T01:30:00.000Z'),manager=f.root;
    const native=new PatternRoomOrderService(f.db,new TodoProjectionService(new TodoService(f.db)),{ordersEnabled:true});
    const forms=new DigitalDevelopmentService(f.db,true,native),requests=new OrderTimeRequestService(f.db,orderTimeNativeExecutor(f.db,true,native,undefined,true));
    const {sourceId,pending}=await f.runtime.run(scene,designer,async()=>{
      const reservation=draft({kind:'formal',customerCode:'PD',productGroup:'男装',salesSeries:'P03'});
      const {sourceId,orderNumber}=await service.reserveNumberedDraft(designer,reservation,randomUUID());
      expect(orderNumber).toBeNull();
      const category=(await f.db.query('SELECT price_id FROM pattern_room_prices WHERE kind=$1 AND enabled ORDER BY price_id LIMIT 1',['category'])).rows[0]!.price_id;
      const price=await new PatternRoomPriceService(f.db).quote(manager,'category',category);
      const document=await draftDocument(reservation.numbering);
      const order={...document.customerOrderDraft.order,orderDate:'2026-11-19',
        lines:[{formalPoNo:'TEST-DEFERRED-APPROVAL-PO',color:'黑',customerWarehouseArrivalDate:'2026-11-20',sizes:[{size:'M',quantity:'2'}]}]};
      const sheet=await forms.save(designer,sourceId,{expectedVersion:0,document:{...document,patternCategoryId:category,
        customerOrderDraft:{withOrder:true,stage:'formal',order},productionPlanning:{craftSteps:[],preshrink:false}}},randomUUID());
      expect(sheet).toMatchObject({firstPublishNumbering:true,orderTimeEnabled:true,numberedIdentity:{orderNumber:null}});
      const operation={kind:'development_publish' as const,sourceId,input:{expectedVersion:sheet.version,patternOrder:{categoryId:category,priceVersion:price.version}}};
      const preview=await requests.check(designer,operation);
      expect(preview.fingerprint).toHaveLength(64);
      const pending=await requests.submit(designer,{operation,fingerprint:preview.fingerprint,reason:'TEST 短交期原申请后发号'},randomUUID());
      expect(pending.state).toBe('pending');
      expect(await orderTimeCreated(f.db,{kind:'source',id:sourceId})).toBeNull();
      expect((await f.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
      return {sourceId,pending};
    });
    const approvedAt='2026-11-19T04:15:25.555Z';
    await f.advance(scene,approvedAt);
    await f.runtime.run(scene,manager,async()=>{
      const request=await requests.read(manager,pending.requestId),key=randomUUID();
      const input={expectedVersion:request.version,fingerprint:request.check.fingerprint,overrides:{},acceptLate:true};
      const applied=await requests.apply(manager,pending.requestId,input,key);
      expect(applied).toMatchObject({state:'applied',result:{orderId:expect.any(String)}});
      expect(await requests.apply(manager,pending.requestId,input,key)).toEqual(applied);
      const order=await service.read(manager,applied.result!.orderId!);
      expect(order).toMatchObject({sourceId,customerCode:'PD',designStyleNo:expect.stringMatching(/^PDMLH2027P03-\d+$/),lines:[{formalPoNo:'TEST-DEFERRED-APPROVAL-PO',customerWarehouseArrivalDate:'2026-11-20'}]});
      expect(await forms.read(manager,sourceId)).toMatchObject({status:'published',numberedIdentity:{orderNumber:order.designStyleNo}});
      expect(await orderTimeCreated(f.db,{kind:'source',id:sourceId})).toMatchObject({at:approvedAt});
      expect(await orderTimeCreated(f.db,{kind:'order',id:order.productionOrderId})).toMatchObject({at:approvedAt});
      expect((await f.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(1);
    });
  });
});

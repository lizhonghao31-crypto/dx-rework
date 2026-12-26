import {vi as correctnessBudget} from 'vitest';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
// Scoped to this heavy PG correctness file; global ordinary/performance defaults stay strict.
correctnessBudget.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
import {exerciseAcceptanceSourcingApproval} from '../helpers/acceptance-sourcing-approval-fixture.js';
import {digitalTaskTiming} from '@dx-rework/domain/digital-task-deadline';
import {DigitalCockpitQuery} from '../../apps/api/src/production-platform/cockpit-query.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {loadConfig} from '@dx-rework/config';
import {buildApp} from '../../apps/api/src/app.js';
import {AttachmentService} from '../../apps/api/src/tools/attachments.js';
import {DisabledObjectStorage} from '../../apps/api/src/tools/storage.js';
import {DigitalProductionAccessService} from '../../apps/api/src/production-platform/access-service.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {PatternRoomPriceService} from '../../apps/api/src/pattern-room/price-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {DigitalProductionNotificationService} from '../../apps/api/src/production-platform/notification-service.js';
import {DigitalOrderCreateSchema,beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {SlaOrderService} from '../../apps/api/src/production-platform/sla-order-service.js';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {WorkerAwareAccessMasterDataService} from '../../apps/api/src/access/worker-aware-access-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import Fastify from 'fastify';
import {AuthService} from '../../apps/api/src/auth/service.js';
import {PostgresAuthStore} from '../../apps/api/src/auth/postgres-store.js';
import {AcceptanceDingTalkProvider} from '../../apps/api/src/auth/acceptance-provider.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {registerAcceptanceClockRoutes} from '../../apps/api/src/acceptance-clock/routes.js';
import {registerDigitalIdentityRoutes} from '../../apps/api/src/production-platform/identity-routes.js';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {AcceptanceClockControlService} from '../../apps/api/src/acceptance-clock/control-service.js';
import {acceptanceClockLockKey,withScenarioLock} from '../../apps/api/src/acceptance-clock/scenario-lock.js';
import {clockRoots} from '../../apps/api/src/acceptance-clock/scope.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {migrationExecutionSql} from '../../scripts/deploy/migration-execution-compatibility.mjs';
import {assertTestDatabaseTarget} from '../../scripts/test-database-safety.mjs';
import {ownedPostgresSchema,createOwnedPostgresSchema,releaseOwnedPostgresSchema} from '../helpers/owned-postgres-schema.js';
import {verifyAcceptanceClockServer} from '../../apps/api/src/acceptance-clock/guard.js';
import {AcceptanceClockRuntime} from '../../apps/api/src/acceptance-clock/runtime.js';
import {assertBusinessClocksUnchanged,businessNow,businessScopeKey,ContextBusinessClock,registerAcceptanceCreated} from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {SlaConfigurationRepository} from '../../apps/api/src/production-platform/sla-configuration-repository.js';
import {mintAcceptanceControlCode,AcceptanceControlAuthority} from '../../apps/api/src/auth/acceptance-control.js';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';

const databaseUrl=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(databaseUrl?describe:describe.skip)('isolated Acceptance SLA business clock',()=>{
 const schema=ownedPostgresSchema('business_anchors',process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL?'acceptance-clock':'default'),admin=new pg.Pool({connectionString:databaseUrl}),db=new pg.Pool({connectionString:databaseUrl,options:`-c search_path=${schema}`});
 const rootId=randomUUID(),designerId=randomUUID(),realId=randomUUID(),workerId=randomUUID(),clerkId=randomUUID(),corp='clock-test',secret='TEST-only-clock-secret-'.repeat(3);
 const actor=(id=rootId):TrustedActorContext=>({actorId:id,actorRoles:id===rootId?['root_superuser','owner_group']:['sample_designer'],authorizationCapability:'digital_production:view',authorizationCapabilities:['digital_production:view','pattern_room:orders:create'],requestId:randomUUID()});
 const environment={NODE_ENV:'test',ACCEPTANCE_LAB_ENABLED:'true',DINGTALK_CORP_ID:corp,ROOT_DINGTALK_USER_ID:'uat-root'};
 let runtime:AcceptanceClockRuntime;
 beforeAll(async()=>{
  await assertTestDatabaseTarget(databaseUrl);
  await createOwnedPostgresSchema(admin,schema);
  const manifest=JSON.parse(await readFile(new URL('../../apps/api/src/platform/migration-manifest.json',import.meta.url),'utf8')) as {migrations:Array<{version:string;checksum:string}>};
  const serverVersion=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);
  await db.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const migration of manifest.migrations){const sql=await readFile(new URL(`../../apps/api/migrations/${migration.version}.sql`,import.meta.url),'utf8');await db.query(migrationExecutionSql({...migration,sql},serverVersion));await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[migration.version,migration.checksum]);}
  for(const [id,name,role] of [[rootId,'root','owner_group'],[designerId,'designer','sample_designer'],[realId,'real-person','sample_designer'],[workerId,'worker','pattern_room_worker'],[clerkId,'clerk','development_clerk'],[randomUUID(),'supervisor','pattern_room_supervisor'],[randomUUID(),'tail','pattern_room_tail_inspector']]){
   await db.query('INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)',[id,`TEST clock ${name}`]);
   await db.query("INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at) VALUES($1,$2,'dingtalk',$3,$4,$5,true,true,CURRENT_TIMESTAMP)",[randomUUID(),id,corp,id===realId?'real-person':`uat-${name}`,id===realId?'real-union':`uat-union-${name}`]);
   await db.query('ALTER TABLE user_role_assignments DISABLE TRIGGER user_role_assignments_guard_creation');
   try{await db.query("INSERT INTO user_role_assignments(assignment_id,user_id,role_code,granted_by,grant_reason) VALUES($1,$2,$3,$4,'TEST isolated clock identities')",[randomUUID(),id,role,rootId]);}finally{await db.query('ALTER TABLE user_role_assignments ENABLE TRIGGER user_role_assignments_guard_creation');}
  }
  await db.query("INSERT INTO owner_bootstrap_consumptions(singleton,user_id,provider_user_id,corp_id) VALUES(true,$1,'uat-root',$2)",[rootId,corp]);
  await new WorkerAwareAccessMasterDataService(db,corp).ensureOrganizationPolicy();
  runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
 },120000);
 afterAll(async()=>{await db.end();await releaseOwnedPostgresSchema(admin,schema);await admin.end();});
 it('admits a different scene ahead of same-scene followers and removes a cancelled follower',async()=>{
  const a=randomUUID(),b=randomUUID(),entered=Promise.withResolvers<void>(),finish=Promise.withResolvers<void>();
  const hold=runtime.repository.withLock(a,async()=>{entered.resolve();await finish.promise;});
  await entered.promise;
  const abort=new AbortController();
  let cancelledRan=false;
  const followers=Array.from({length:4},(_,i)=>runtime.repository.withLock(a,async()=>{if(i===0)cancelledRan=true;},i===0?abort.signal:undefined).then(()=>'ran',()=>'cancelled'));
  const other=runtime.repository.withLock(b,async()=>'other');
  abort.abort();
  try{
   await expect(Promise.race([other,new Promise(resolve=>setTimeout(()=>resolve('blocked'),500))])).resolves.toBe('other');
   await expect(followers[0]).resolves.toBe('cancelled');
  }finally{finish.resolve();await Promise.all([hold,other,...followers]);}
  expect(cancelledRan).toBe(false);
 });
 it('bounds the database wait, cancels a waiter on another process lock and reuses the scene',async()=>{
  const id=randomUUID(),key=acceptanceClockLockKey(id),blocker=await db.connect(),ran=vi.fn(async()=>true);
  try{
   await blocker.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[key]);
   await expect(withScenarioLock(db,id,ran,undefined,120)).rejects.toMatchObject({statusCode:503});
   const controller=new AbortController(),waiting=withScenarioLock(db,id,ran,controller.signal);
   controller.abort();
   await expect(waiting).rejects.toThrow();
   expect(ran).not.toHaveBeenCalled();
  }finally{await blocker.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]);blocker.release();}
  await expect(runtime.repository.withLock(id,ran)).resolves.toBe(true);
  expect(ran).toHaveBeenCalledTimes(1);
 });
 it('never enters business if the database grants the lock as the acquisition deadline expires',async()=>{
  const id=randomUUID(),key=acceptanceClockLockKey(id),ran=vi.fn(async()=>true);
  // Move only the monotonic admission clock, immediately after PostgreSQL has
  // returned the acquisition result. The real backend lock must be released.
  const now=performance.now.bind(performance);
  let reads=0;
  const clock=vi.spyOn(performance,'now').mockImplementation(()=>now()+(++reads>=3?20000:0));
  try{await expect(runtime.repository.withLock(id,ran)).rejects.toMatchObject({statusCode:503});}
  finally{clock.mockRestore();}
  expect(ran).not.toHaveBeenCalled();
  const probe=await admin.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS free',[key]);
  expect(probe.rows[0].free).toBe(true);
 });
 it('retires the dedicated PostgreSQL connection when release cannot confirm ownership',async()=>{
  const pool=new pg.Pool({connectionString:databaseUrl,max:3}),id=randomUUID();
  let owner:pg.PoolClient|undefined;
  pool.once('acquire',client=>{owner=client;});
  try{
   await expect(withScenarioLock(pool,id,async()=>{
    const result=await owner!.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS released',[acceptanceClockLockKey(id)]);
    expect(result.rows[0].released).toBe(true);
   })).rejects.toThrow('release was not confirmed');
   const next=await pool.connect();
   try{expect(next).not.toBe(owner);}finally{next.release();}
   await expect(withScenarioLock(pool,id,async()=>true)).resolves.toBe(true);
  }finally{await pool.end();}
 });
 it('refuses disabled/production runtime and forged runtime proofs without querying business data',async()=>{
  await expect(verifyAcceptanceClockServer(db,databaseUrl!,{...environment,NODE_ENV:'production'})).rejects.toThrow(/refuses/);
  expect(()=>new AcceptanceClockRuntime(db,{} as never,secret,true)).toThrow(/verified/);
  // Restore only through the same genuine database/uat-root startup guard.
  runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
 });
 it('creates only a new UAT source, freezes its actual standard reference and retries creation idempotently',async()=>{
  const input={name:'TEST完整开发链',requestKey:randomUUID()};
  const scene=await runtime.create(actor(designerId),input),retry=await runtime.create(actor(designerId),input);
  expect(retry.scenarioId).toBe(scene.scenarioId);expect(retry.sourceIds).toEqual(scene.sourceIds);expect(scene.sourceIds).toHaveLength(1);expect(scene.orderIds).toEqual([]);
  const source=(await db.query('SELECT * FROM digital_production_sources WHERE source_id=$1',[scene.sourceIds[0]])).rows[0];
  expect(source.created_by).toBe(designerId);
  const initial=(await db.query('SELECT * FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision',[scene.sourceIds[0]])).rows;
  expect(initial).toHaveLength(1);expect(initial[0].configuration_id).toBe(scene.configurationId);expect(initial[0].business_time).toMatchObject({scenarioId:scene.scenarioId,revision:scene.version,now:scene.now});
  await expect(runtime.create(actor(realId),{name:'TEST拒绝真实身份',requestKey:randomUUID()})).rejects.toMatchObject({statusCode:403});
  await expect(runtime.create(actor(rootId),input)).rejects.toMatchObject({statusCode:409});
 });
 it('denies original creation permissions before persisting any scenario, and permits a safe same-key retry',async()=>{
  const input={name:'TEST-no-unauthorized-residue',requestKey:randomUUID()};
  const counts=async()=> (await db.query(`SELECT
   (SELECT count(*) FROM acceptance_sla_clock_scenarios)::int AS scenarios,
   (SELECT count(*) FROM acceptance_sla_clock_resources)::int AS resources,
   (SELECT count(*) FROM digital_production_sources)::int AS sources,
   (SELECT count(*) FROM digital_development_sla_plans)::int AS plans`)).rows[0];
  const before=await counts();
  const clerk={...actor(clerkId),actorRoles:['development_clerk']};
  const noCapability={...actor(designerId),authorizationCapabilities:['digital_production:view']};
  for(const denied of [clerk,noCapability]){
   await expect(runtime.create(denied,input)).rejects.toMatchObject({statusCode:403});
   expect(await counts()).toEqual(before);
  }
  const disabled=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,false);
  await expect(disabled.create(actor(designerId),input)).rejects.toMatchObject({statusCode:403});
  expect(await counts()).toEqual(before);
  // Each boot proof supersedes the previous runtime for this pool.
  runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
  const [first,retry]=await Promise.all([runtime.create(actor(designerId),input),runtime.create(actor(designerId),input)]);
  expect(first.sourceIds).toHaveLength(1);expect(retry).toEqual(first);
 });
 it.each(['before','after'] as const)('recovers source creation interrupted %s commit with one initialized source',async(failure)=>{
  const input={name:`TEST-source-interruption-${failure}`,requestKey:randomUUID()},create=DigitalProductionIdentityService.prototype.createSource;
  const interrupted=vi.spyOn(DigitalProductionIdentityService.prototype,'createSource').mockImplementationOnce(async function(this:DigitalProductionIdentityService,...args){
   if(failure==='after')await create.apply(this,args);
   throw new Error('TEST source interruption');
  });
  try{await expect(runtime.create(actor(designerId),input)).rejects.toThrow('TEST source interruption');}finally{interrupted.mockRestore();}
  runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
  const results=await Promise.all([runtime.create(actor(designerId),input),runtime.create(actor(designerId),input)]);
  expect(results[0]).toEqual(results[1]);expect(results[0]!.sourceIds).toHaveLength(1);
  const sourceId=results[0]!.sourceIds[0]!;
  expect((await db.query('SELECT count(*)::int n FROM digital_development_sla_plans WHERE source_id=$1',[sourceId])).rows[0].n).toBe(1);
  expect((await db.query("SELECT count(*)::int n FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0].n).toBe(1);
 });
 it('rejects existing or cross-scenario bindings and keeps ordinary source history intact',async()=>{
  const old=await new DigitalProductionIdentityService(db,true).createSource(actor(realId),{developmentType:'头版',designStyleNo:`TEST-old-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID());
  const a=await runtime.create(actor(),{name:'TEST-A',requestKey:randomUUID()}),b=await runtime.create(actor(),{name:'TEST-B',requestKey:randomUUID()});
  await expect(runtime.run(a.scenarioId,actor(),()=>new ContextBusinessClock().read({kind:'source',id:b.sourceIds[0]!}))).rejects.toMatchObject({statusCode:409});
  await expect(runtime.run(a.scenarioId,actor(),()=>runtime.repository.transaction(async client=>{
   const auditId=randomUUID();await client.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id) VALUES($1,'TEST-forged-bind',$2,'digital_source_created','digital_production',$3)",[auditId,rootId,old.sourceId]);
   await registerAcceptanceCreated(client,{kind:'source',id:old.sourceId},rootId,auditId);
  }))).rejects.toThrow(/newly created UAT/);
  expect((await db.query("SELECT count(*)::int n FROM acceptance_sla_clock_resources WHERE resource_kind='source' AND resource_id=$1",[old.sourceId])).rows[0].n).toBe(0);
  expect((await db.query('SELECT business_time FROM digital_development_sla_plans WHERE source_id=$1',[old.sourceId])).rows[0].business_time.scenarioId).toBeNull();
 });
 it('batch reads original native clocks in one owned transaction, keeps ordinary fallback and rejects mixed guarded scopes',async()=>{
  const a=await runtime.create(actor(),{name:'TEST-batch-clock-A',requestKey:randomUUID()}),b=await runtime.create(actor(),{name:'TEST-batch-clock-B',requestKey:randomUUID()});
  const {effect:observedA}=await runtime.run(a.scenarioId,actor(),()=>runtime.repository.change(a.scenarioId,rootId,{expectedVersion:a.version,requestKey:randomUUID(),at:new Date(Date.parse(a.now)+86400000).toISOString()}));
  const {effect:observedB}=await runtime.run(b.scenarioId,actor(),()=>runtime.repository.change(b.scenarioId,rootId,{expectedVersion:b.version,requestKey:randomUUID(),at:new Date(Date.parse(b.now)+2*86400000).toISOString()}));
  const ordinary=await new DigitalProductionIdentityService(db,true).createSource(actor(realId),{developmentType:'头版',designStyleNo:`TEST-batch-ordinary-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID());
  const scopes=[{kind:'source' as const,id:a.sourceIds[0]!},{kind:'source' as const,id:b.sourceIds[0]!},{kind:'source' as const,id:ordinary.sourceId}];
  const connection=await db.connect();let committed=false;
  try{
   await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const asOf=new Date((await connection.query('SELECT CURRENT_TIMESTAMP AS observed')).rows[0].observed).toISOString(),spy=vi.spyOn(connection,'query');
   try{
    const clocks=await new ContextBusinessClock(db,connection).readMany([...scopes,scopes[0]!],()=>new Date(asOf));
    expect(clocks.size).toBe(3);
    expect(clocks.get(businessScopeKey(scopes[0]!))).toEqual({now:observedA.now,scenarioId:a.scenarioId,revision:observedA.version});
    expect(clocks.get(businessScopeKey(scopes[1]!))).toEqual({now:observedB.now,scenarioId:b.scenarioId,revision:observedB.version});
    expect(clocks.get(businessScopeKey(scopes[2]!))).toEqual({now:asOf,scenarioId:null,revision:0});
    expect(spy.mock.calls.filter(call=>String(call[0]).includes('FROM unnest'))).toHaveLength(1);
   }finally{spy.mockRestore();}
   await connection.query('COMMIT');committed=true;
  }finally{if(!committed)await connection.query('ROLLBACK');connection.release();}
  await expect(runtime.run(a.scenarioId,actor(),()=>new ContextBusinessClock(db).readMany(scopes))).rejects.toMatchObject({statusCode:409});
  const observation={scope:scopes[0]!,time:{now:observedA.now,scenarioId:a.scenarioId,revision:observedA.version}};
  await expect(assertBusinessClocksUnchanged(new ContextBusinessClock(db),[observation])).resolves.toBeUndefined();
  await runtime.run(a.scenarioId,actor(),()=>runtime.repository.change(a.scenarioId,rootId,{expectedVersion:observedA.version,requestKey:randomUUID(),at:new Date(Date.parse(observedA.now)+3600000).toISOString()}));
  await expect(assertBusinessClocksUnchanged(new ContextBusinessClock(db),[observation])).rejects.toMatchObject({statusCode:409});
 });
 it('advances once, rejects backwards/concurrent commands and persists across runtime recreation',async()=>{
  const scene=await runtime.create(actor(),{name:'TEST-monotonic',requestKey:randomUUID()}),key=randomUUID(),at=new Date(Date.parse(scene.now)+201*3600000).toISOString();
  const input={expectedVersion:scene.version,requestKey:key,at};
  const first=await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,input));
  const retry=await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,input));
  expect(first.replayed).toBe(false);expect(retry.replayed).toBe(true);expect(retry.effect).toEqual(first.effect);
  await expect(runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:scene.version+1,requestKey:randomUUID(),at:scene.now}))).rejects.toMatchObject({statusCode:409});
  const concurrent=await Promise.allSettled([1,2].map(n=>runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:scene.version+1,requestKey:randomUUID(),at:new Date(Date.parse(at)+n*3600000).toISOString()}))));
  expect(concurrent.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(concurrent.filter(r=>r.status==='rejected')).toHaveLength(1);
  const restored=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
  runtime=restored;
  const after=await restored.repository.view(scene.scenarioId);expect(after.version).toBe(scene.version+2);expect(Date.parse(after.now)).toBeGreaterThan(Date.parse(at));
  expect((await db.query('SELECT count(*)::int n FROM acceptance_sla_clock_events WHERE scenario_id=$1',[scene.scenarioId])).rows[0].n).toBe(2);
 });
 it('keeps authentication and audit time real while business time is virtual, and isolates concurrent scenes',async()=>{
  const scenes=await Promise.all(['A','B'].map(name=>runtime.create(actor(),{name:`TEST-scope-${name}`,requestKey:randomUUID()})));
  for(const [n,scene] of scenes.entries())await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:scene.version,requestKey:randomUUID(),at:new Date(Date.parse(scene.now)+(n+1)*86400000).toISOString()}));
  const realBefore=Date.now(),code=mintAcceptanceControlCode(secret),authority=new AcceptanceControlAuthority(db,corp,secret);
  const times=await Promise.all(scenes.map(scene=>runtime.run(scene.scenarioId,actor(),async()=>{
   const token=await authority.begin(mintAcceptanceControlCode(secret));expect(token.length).toBeGreaterThan(20);
   const business=await new ContextBusinessClock().read({kind:'source',id:scene.sourceIds[0]!});
   expect(businessNow().toISOString()).toBe(business.now);expect(Date.now()-realBefore).toBeLessThan(10000);return business;
  })));
  expect(times[0]!.scenarioId).not.toBe(times[1]!.scenarioId);expect(times[0]!.now).not.toBe(times[1]!.now);
  await expect(authority.begin(code)).resolves.toEqual(expect.any(String));
  const recorded=(await db.query('SELECT max(recorded_at) AS recorded_at FROM acceptance_sla_clock_events')).rows[0].recorded_at as Date;
  expect(recorded.getTime()).toBeLessThan(Date.parse(times[0]!.now));
 });
 it('selects only an existing published reference for new test inputs and never publishes a global default from the scene',async()=>{
  const scene=await runtime.create(actor(),{name:'TEST-standard',requestKey:randomUUID()}),original=(await db.query('SELECT configuration_id FROM digital_development_sla_plans WHERE source_id=$1',[scene.sourceIds[0]])).rows[0].configuration_id;
  const next=await runtime.repository.transaction(async client=>{
   const repo=new SlaConfigurationRepository(client),current=(await repo.current())!;
   return repo.publish({expectedVersion:current.version,values:{...current.values,development_sewing:{kind:'duration',minutes:1200}},actorId:rootId,reason:'TEST fixture independent prior publication',requestKey:randomUUID()});
  });
  await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:scene.version,requestKey:randomUUID(),configurationId:next.configurationId}));
  await expect(runtime.run(scene.scenarioId,actor(),()=>runtime.repository.transaction(async client=>new SlaConfigurationRepository(client).publish({expectedVersion:next.version,values:next.values,actorId:rootId,reason:'TEST refused global change',requestKey:randomUUID()})))).rejects.toThrow(/不能发布全局/);
  const source=await runtime.run(scene.scenarioId,actor(),()=>new DigitalProductionIdentityService(db,true).createSource(actor(),{developmentType:'头版',designStyleNo:`TEST-new-standard-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID()));
  expect((await db.query('SELECT configuration_id FROM digital_development_sla_plans WHERE source_id=$1',[scene.sourceIds[0]])).rows[0].configuration_id).toBe(original);
  expect((await db.query('SELECT configuration_id FROM digital_development_sla_plans WHERE source_id=$1',[source.sourceId])).rows[0].configuration_id).toBe(next.configurationId);
  expect((await db.query('SELECT max(version)::int n FROM digital_sla_configurations')).rows[0].n).toBe(next.version);
 });
 it('resolves native scope, uses persisted scene time outside a request and scans only test receipts idempotently',async()=>{
  const scene=await runtime.create(actor(),{name:'TEST-native-scan',requestKey:randomUUID()}),control=new AcceptanceClockControlService(runtime);
  expect(await clockRoots(db,scene.sourceIds[0]!)).toEqual([{kind:'source',id:scene.sourceIds[0],scenarioId:scene.scenarioId}]);
  const at=new Date(Date.parse(scene.now)+3600000).toISOString(),key=randomUUID();
  const result=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:key,at});
  expect(result.scan.status).toBe('completed');
  expect(await new ContextBusinessClock(db).read({kind:'source',id:scene.sourceIds[0]!})).toMatchObject({now:at,scenarioId:scene.scenarioId});
  const retry=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:key,at});
  expect(retry.effect.replayed).toBe(true);expect(retry.scan).toMatchObject({status:'completed'});
  expect((await db.query('SELECT count(*)::int n FROM acceptance_sla_clock_scans WHERE scenario_id=$1',[scene.scenarioId])).rows[0].n).toBe(1);
  expect((await runtime.repository.view(scene.scenarioId)).lastScan?.status).toBe('completed');
  const later=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version+1,requestKey:randomUUID(),at:new Date(Date.parse(at)+3600000).toISOString()});
  const delayedRetry=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:key,at});
  expect(delayedRetry.effect.replayed).toBe(true);expect(delayedRetry.effect.effect.now).toBe(at);expect(delayedRetry.scene.now).toBe(later.scene.now);

 });

 it('keeps the original 4h business window, jumps exact thresholds, invalidates stale previews and never auto-completes work',async()=>{
  const scene=await runtime.create(actor(),{name:'TEST-clerk-boundaries',requestKey:randomUUID()}),control=new AcceptanceClockControlService(runtime),sourceId=scene.sourceIds[0]!,fileId=randomUUID();
  await db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,'TEST.png','image/png',100,$3,$4,'ready',CURRENT_TIMESTAMP)",[fileId,`TEST-clock/${fileId}`,'a'.repeat(64),rootId]);
  const document=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[1],template:'上衣',quantity:1,sampleSize:'M',orderDate:null,returnDate:null,unit:'cm',sizes:['M'],measurements:[{name:'胸围',values:['50']}],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'',craft:'无',washing:'免洗',materials:[],files:[{attachmentId:fileId,kind:'款图'}]});
  const forms=new DigitalDevelopmentService(db,true);
  const published=await runtime.run(scene.scenarioId,actor(),async()=>{const draft=await forms.save(actor(),sourceId,{expectedVersion:0,document},randomUUID());return forms.publish(actor(),sourceId,draft.version,randomUUID());});
  const target=(await control.targets(scene.scenarioId,actor())).find(t=>t.id===published.taskId)!;
  expect(Date.parse(target.dueAt)-Date.parse(published.publishedAt!)).toBe(4*3600000);
  const preview=await control.preview(scene.scenarioId,actor(),{nodeId:target.id,boundary:'warning_before'});
  const jumped=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:randomUUID(),at:preview.at,previewToken:preview.token});
  expect(jumped.scan.status).toBe('completed');
  const old=await control.preview(scene.scenarioId,actor(),{nodeId:target.id,boundary:'warning'});
  await runtime.run(scene.scenarioId,actor(),()=>new DigitalProductionTaskService(db).prioritize(actor(),target.id,'urgent',randomUUID()));
  await expect(control.advance(scene.scenarioId,actor(),{expectedVersion:jumped.scene.version,requestKey:randomUUID(),at:old.at,previewToken:old.token})).rejects.toMatchObject({statusCode:409});
  const warning=await control.preview(scene.scenarioId,actor(),{nodeId:target.id,boundary:'warning'});
  const warned=await control.advance(scene.scenarioId,actor(),{expectedVersion:jumped.scene.version,requestKey:randomUUID(),at:warning.at,previewToken:warning.token});
  expect((await db.query("SELECT count(*)::int n FROM digital_production_notification_events WHERE task_id=$1 AND event_kind='warning'",[target.id])).rows[0].n).toBe(1);
  const due=await control.preview(scene.scenarioId,actor(),{nodeId:target.id,boundary:'due'});
  const atDue=await control.advance(scene.scenarioId,actor(),{expectedVersion:warned.scene.version,requestKey:randomUUID(),at:due.at,previewToken:due.token});
  const dueTask=await new DigitalProductionTaskService(db).read(actor(),target.id);
  expect(digitalTaskTiming({...dueTask,terminal:false},new Date(dueTask.acceptanceBusinessNow!)).state).not.toBe('overdue');
  const dueSummary=await new DigitalCockpitQuery(db).list(actor(),{page:1,search:published.designStyleNo,stage:'development'});
  expect(dueSummary.summary.overdue).toBe(0);

  expect((await db.query("SELECT count(*)::int n FROM digital_production_notification_events WHERE task_id=$1 AND event_kind='overdue'",[target.id])).rows[0].n).toBe(0);
  const after=await control.preview(scene.scenarioId,actor(),{nodeId:target.id,boundary:'due_after'});
  await control.advance(scene.scenarioId,actor(),{expectedVersion:atDue.scene.version,requestKey:randomUUID(),at:after.at,previewToken:after.token});
  expect((await db.query("SELECT count(*)::int n FROM digital_production_notification_events WHERE task_id=$1 AND event_kind='overdue'",[target.id])).rows[0].n).toBe(1);
  expect((await db.query('SELECT state FROM digital_production_tasks WHERE task_id=$1',[target.id])).rows[0].state).not.toBe('completed');
  await control.scan(scene.scenarioId,actor(),randomUUID());
  expect((await db.query("SELECT count(*)::int n FROM digital_production_notification_events WHERE task_id=$1 AND event_kind='overdue'",[target.id])).rows[0].n).toBe(1);
  const receipts=(await db.query('SELECT * FROM acceptance_sla_clock_receipts WHERE scenario_id=$1',[scene.scenarioId])).rows;
  expect(receipts.length).toBeGreaterThan(0);expect(receipts.every(r=>r.recipient_id!==realId)).toBe(true);
  const cockpit=await new DigitalCockpitQuery(db).list(actor(),{page:1,search:'',stage:'development'});
  expect(cockpit.summary.overdue).toBeGreaterThanOrEqual(1);

 });

 it('uses original control/business authentication, propagates HTTP context, and rejects mixed/ordinary resources',async()=>{
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret);
  const controlToken=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(controlToken,'root');
  const app=Fastify({logger:false});
  app.setErrorHandler((error,_request,reply)=>reply.code((error as {statusCode?:number}).statusCode??401).send({error:{message:error.message}}));
  registerAcceptanceClockRoutes(app,runtime,auth,new RootAuthority(db,corp,'uat-root'));
  registerDigitalIdentityRoutes(app,{service:new DigitalProductionIdentityService(db,true),creationEnabled:true,authenticate:token=>auth.authenticate(token),root:new RootAuthority(db,corp,'uat-root')});
  const cookie=`dx_acceptance_control=${controlToken}; dx_rework_session=${login.token}`;
  try{
   expect((await app.inject({method:'GET',url:'/acceptance/clock/scenarios'})).statusCode).toBe(401);
   const created=await app.inject({method:'POST',url:'/acceptance/clock/scenarios',headers:{cookie},payload:{name:'TEST-HTTP',requestKey:randomUUID()}});
   expect(created.statusCode,created.body).toBe(200);const scene=created.json();
   const advanced=await app.inject({method:'POST',url:`/acceptance/clock/scenarios/${scene.scenarioId}/advance`,headers:{cookie},payload:{expectedVersion:scene.version,requestKey:randomUUID(),at:new Date(Date.parse(scene.now)+86400000).toISOString()}});
   expect(advanced.statusCode,advanced.body).toBe(200);
   const source=await app.inject({method:'POST',url:'/digital-production/sources',headers:{cookie,'x-acceptance-scenario':scene.scenarioId,'idempotency-key':randomUUID()},payload:{developmentType:'头版',designStyleNo:`TEST-HTTP-created-${randomUUID()}`,temporaryStyleNo:null,customerCode:null}});
   expect(source.statusCode,source.body).toBe(200);const sourceId=source.json().sourceId;
   expect((await db.query('SELECT business_time FROM digital_development_sla_plans WHERE source_id=$1',[sourceId])).rows[0].business_time).toMatchObject({scenarioId:scene.scenarioId,now:advanced.json().scene.now});
   const other=await runtime.create(actor(),{name:'TEST-HTTP-other',requestKey:randomUUID()});
   const cross=await app.inject({method:'POST',url:`/digital-production/sources/${sourceId}/confirm`,headers:{cookie,'x-acceptance-scenario':other.scenarioId},payload:{}});
   expect(cross.statusCode).toBe(409);
   const plain=await new DigitalProductionIdentityService(db,true).createSource(actor(),{developmentType:'头版',designStyleNo:`TEST-plain-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID());
   expect((await app.inject({method:'POST',url:`/digital-production/sources/${plain.sourceId}/confirm`,headers:{cookie,'x-acceptance-scenario':scene.scenarioId},payload:{}})).statusCode).toBe(409);
   const ordinary=await app.inject({method:'GET',url:'/digital-production/sources',headers:{cookie}});
   expect(ordinary.statusCode,ordinary.body).toBe(200);expect(ordinary.headers['x-acceptance-clock']).toBeUndefined();
  }finally{await app.close();}
 });

 it('executes all four original craft/washing native chains in a future scene without faking prerequisites or timestamps',async()=>{
  const access=new WorkerAwareAccessMasterDataService(db,corp);
  await access.createPerson({...actor(),authorizationCapability:'master_data:manage'},{personType:'internal',appUserId:workerId,displayName:'TEST时钟师傅',aliases:[],reason:'TEST isolated native execution'});
  const scene=await runtime.create(actor(),{name:'TEST-native-future',requestKey:randomUUID()}),control=new AcceptanceClockControlService(runtime);
  const first=(await db.query('SELECT configuration_id FROM digital_sla_configurations ORDER BY version LIMIT 1')).rows[0].configuration_id;
  await control.standard(scene.scenarioId,actor(),{expectedVersion:scene.version,configurationId:first,requestKey:randomUUID()});
  const current=await runtime.repository.view(scene.scenarioId);
  await control.advance(scene.scenarioId,actor(),{expectedVersion:current.version,requestKey:randomUUID(),at:new Date(Date.parse(scene.now)+201*3600000).toISOString()});
  await runtime.run(scene.scenarioId,actor(),()=>exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),actor(),workerId,new ContextBusinessClock(db)));
  const roots=await runtime.repository.view(scene.scenarioId);expect(roots.sourceIds).toHaveLength(5);
  const nodes=(await db.query('SELECT entered_at,exited_at FROM pattern_room_node_times')).rows;
  expect(nodes.length).toBeGreaterThan(0);expect(nodes.every(n=>!n.exited_at||n.exited_at>=n.entered_at)).toBe(true);
  expect((await db.query("SELECT count(*)::int n FROM message_outbox WHERE topic='todo.delivery'")).rows[0].n).toBe(0);
  const native=new PatternRoomOrderService(db,new TodoProjectionService(new TodoService(db)),{ordersEnabled:true});
  const linked=(await db.query('SELECT o.order_id,o.current_round_id FROM pattern_room_orders o ORDER BY o.submitted_at DESC LIMIT 1')).rows[0],lateFile=randomUUID();
  await db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at,entity_type,entity_id) VALUES($1::uuid,$2,'TEST-late.png','image/png',100,$3,$4,'ready',CURRENT_TIMESTAMP,'pattern_room_attachment',$1::text)",[lateFile,`TEST-clock-late/${lateFile}`,'b'.repeat(64),rootId]);
  await db.query("INSERT INTO pattern_room_attachment_bindings(order_id,round_id,attachment_id,bound_by,reason,bound_at) VALUES($1,$2,$3,$4,'TEST later audit binding',CURRENT_TIMESTAMP+interval '1 second')",[linked.order_id,linked.current_round_id,lateFile,rootId]);
  const worker={...actor(workerId),actorRoles:['pattern_room_worker'],authorizationCapability:'pattern_room:orders:view',authorizationCapabilities:['pattern_room:orders:view','pattern_room:orders:complete','digital_production:view']};
  const detail=await runtime.run(scene.scenarioId,actor(),()=>native.get(worker,linked.order_id));
  expect(detail.attachments.some(file=>file.attachmentId===lateFile)).toBe(false);
  expect((await runtime.run(scene.scenarioId,actor(),()=>native.get(actor(),linked.order_id))).attachments.some(file=>file.attachmentId===lateFile)).toBe(true);

 },testExecutionConfig.correctnessTimeoutMs);

 it('retains the original frozen source when confirming a mother and creates an independent same-scene revision',async()=>{
  const row=(await db.query("SELECT s.source_id,s.design_style_no,m.scenario_id FROM digital_production_sources s JOIN acceptance_sla_clock_resources m ON m.resource_kind='source' AND m.resource_id=s.source_id JOIN digital_development_documents d USING(source_id) WHERE d.status='published' ORDER BY s.created_at DESC LIMIT 1")).rows[0];
  const scene=await runtime.repository.view(row.scenario_id),service=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),rounds=new DevelopmentRoundService(db,true);
  const before=(await db.query('SELECT configuration_id,plan_json FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision DESC LIMIT 1',[row.source_id])).rows[0];
  const order=await runtime.run(scene.scenarioId,actor(),()=>service.createOrder(actor(),DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:row.design_style_no,temporaryStyleNo:null,orderDate:beijingCalendarDate(new Date(scene.now)),lines:[{color:'黑',sizes:[{size:'M',quantity:20}],deliveryDate:'2027-03-01'}]}),randomUUID(),row.source_id));
  expect((await runtime.repository.view(scene.scenarioId)).orderIds).toContain(order.productionOrderId);
  const read=await new SlaOrderService(db).read(actor(),order.productionOrderId);
  expect(read.status).toBe('planned');if(read.status!=='planned')throw new Error('missing original mother plan');
  expect(read.time).toMatchObject({scenarioId:scene.scenarioId,now:scene.now});
  expect((await db.query('SELECT configuration_id FROM digital_sla_order_snapshots WHERE production_order_id=$1',[order.productionOrderId])).rows[0].configuration_id).toBe(before.configuration_id);
  expect((await db.query('SELECT plan_json FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision DESC LIMIT 1',[row.source_id])).rows[0].plan_json).toEqual(before.plan_json);
  const fresh=await runtime.run(scene.scenarioId,actor(),async()=>{
   const original=await forms.read(actor(),row.source_id);
   const draft=await rounds.save(actor(),row.source_id,{expectedDraftVersion:0,revision:{basedOnRound:1,document:original.document!,origin:'客户新增要求',customerComment:'TEST新场景复版',internalProblem:'',explanation:'TEST实际新轮次',categories:['尺寸'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'}},randomUUID());
   return rounds.publish(actor(),row.source_id,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  });
  expect(fresh.sourceId).not.toBe(row.source_id);
  expect((await runtime.repository.view(scene.scenarioId)).sourceIds).toContain(fresh.sourceId);
  expect((await forms.read(actor(),fresh.sourceId)).publishedAt).toBeNull();
  expect((await db.query('SELECT count(*)::int n FROM digital_production_task_access WHERE source_id=$1',[fresh.sourceId])).rows[0].n).toBe(0);
 });
 it('copies inputs to a fresh scene without old actual facts and avoids pool starvation under queued requests',async()=>{
  const original=(await db.query("SELECT m.scenario_id FROM acceptance_sla_clock_resources m JOIN digital_development_documents d ON d.source_id=m.resource_id WHERE m.resource_kind='source' AND d.status='published' GROUP BY m.scenario_id HAVING count(*)=1 LIMIT 1")).rows[0];
  const before=await runtime.repository.view(original.scenario_id);
  const copied=await runtime.create(actor(),{name:'TEST-copy-reset',requestKey:randomUUID(),copyScenarioId:before.scenarioId});
  expect(copied.scenarioId).not.toBe(before.scenarioId);expect(Date.parse(copied.now)).toBeLessThan(Date.parse(before.now));
  expect(copied.orderIds).toEqual([]);
  const document=await new DigitalDevelopmentService(db,true).read(actor(),copied.sourceIds[0]!);
  expect(document.status).toBe('draft');expect(document.document?.files).toEqual([]);expect(document.publishedAt).toBeNull();
  expect((await db.query('SELECT count(*)::int n FROM digital_production_task_access WHERE source_id=$1',[copied.sourceIds[0]])).rows[0].n).toBe(0);
  const times=await Promise.all(Array.from({length:12},()=>runtime.run(copied.scenarioId,actor(),()=>new ContextBusinessClock(db).read({kind:'source',id:copied.sourceIds[0]!}))));
  expect(times.every(t=>t.now===copied.now&&t.scenarioId===copied.scenarioId)).toBe(true);
 },10000);

 it('resumes interrupted copied documents on the same request without duplicating or overwriting native inputs',async()=>{
  const forms=new DigitalDevelopmentService(db,true),original=await runtime.create(actor(),{name:'TEST-copy-recovery-original',requestKey:randomUUID()});
  const document=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[1],template:'上衣',quantity:1,sampleSize:'M',orderDate:null,returnDate:null,unit:'cm',sizes:['M'],measurements:[{name:'胸围',values:['50']}],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'TEST必须实际复制的输入',craft:'无',washing:'免洗',materials:[{materialId:randomUUID(),category:'主布',fabricType:'梭织' as const,label:'TEST主布',supplier:'TEST供应商',name:'TEST棉布',width:'',weight:'',composition:'',consumption:'',color:'',specification:'',quantity:'1',requiredThisRound:true,available:true,expectedDate:'2027-01-01'}],files:[]});
  await runtime.run(original.scenarioId,actor(),()=>forms.save(actor(),original.sourceIds[0]!,{expectedVersion:0,document},randomUUID()));
  for(const failure of ['before','after'] as const){
   const input={name:`TEST-copy-${failure}-commit`,requestKey:randomUUID(),copyScenarioId:original.scenarioId},save=DigitalDevelopmentService.prototype.save;
   const interrupted=vi.spyOn(DigitalDevelopmentService.prototype,'save').mockImplementationOnce(async function(this:DigitalDevelopmentService,...args){
    if(failure==='after')await save.apply(this,args);
    throw new Error(`TEST interrupted ${failure} document commit`);
   });
   try{await expect(runtime.create(actor(),input)).rejects.toThrow(`TEST interrupted ${failure}`);}finally{interrupted.mockRestore();}
   const row=(await db.query('SELECT scenario_id FROM acceptance_sla_clock_scenarios WHERE request_key=$1',[input.requestKey])).rows[0];
   const pending=await runtime.repository.view(row.scenario_id);expect(pending.sourceIds).toHaveLength(1);
   const beforeRetry=await forms.read(actor(),pending.sourceIds[0]!);expect(Boolean(beforeRetry.document)).toBe(failure==='after');
   // Recreate the runtime to prove recovery does not depend on process memory.
   runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,databaseUrl!,environment),secret,true);
   const copies=await Promise.all([runtime.create(actor(),input),runtime.create(actor(),input)]);
   expect(copies.every(copy=>copy.scenarioId===pending.scenarioId&&copy.sourceIds[0]===pending.sourceIds[0])).toBe(true);
   const copied=await forms.read(actor(),pending.sourceIds[0]!);
   expect(copied.version).toBe(1);expect(copied.status).toBe('draft');expect(copied.publishedAt).toBeNull();
   expect(copied.document).toMatchObject({instructions:document.instructions,measurements:document.measurements,files:[],materials:[{name:'TEST棉布',available:false,expectedDate:null}]});
   expect(copied.document!.materials[0]!.materialId).not.toBe(document.materials[0]!.materialId);
   expect((await db.query('SELECT count(*)::int n FROM digital_development_sla_plans WHERE source_id=$1',[copied.sourceId])).rows[0].n).toBe(1);
   expect((await db.query('SELECT count(*)::int n FROM digital_production_task_access WHERE source_id=$1',[copied.sourceId])).rows[0].n).toBe(0);
   const edited=await runtime.run(pending.scenarioId,actor(),()=>forms.save(actor(),copied.sourceId,{expectedVersion:copied.version,document:{...copied.document!,instructions:'TEST后续编辑必须保留'}},randomUUID()));
   await runtime.create(actor(),input);
   expect(await forms.read(actor(),copied.sourceId)).toMatchObject({version:edited.version,document:{instructions:'TEST后续编辑必须保留'}});
  }
 },testExecutionConfig.correctnessTimeoutMs);

 it('persists scan failure without rolling back time and recovers interrupted scans without duplicate effects',async()=>{
  const scene=await runtime.create(actor(),{name:'TEST-failed-scan',requestKey:randomUUID()}),control=new AcceptanceClockControlService(runtime),at=new Date(Date.parse(scene.now)+1800000).toISOString(),key=randomUUID();
  const fault=vi.spyOn(DigitalProductionNotificationService.prototype,'runOnce').mockRejectedValueOnce(new Error('TEST deterministic interrupted scan'));
  try{await expect(control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:key,at})).rejects.toThrow('TEST deterministic interrupted scan');}finally{fault.mockRestore();}
  const failed=await runtime.repository.view(scene.scenarioId);expect(failed.now).toBe(at);expect(failed.lastScan?.status).toBe('failed');
  const replay=await control.advance(scene.scenarioId,actor(),{expectedVersion:scene.version,requestKey:key,at});expect(replay.effect.replayed).toBe(true);expect(replay.scan.status).toBe('failed');
  await db.query("INSERT INTO acceptance_sla_clock_scans(scan_id,scenario_id,request_key,clock_version,business_time,actor_id,status) VALUES($1,$2,$3,$4,$5,$6,'pending')",[randomUUID(),scene.scenarioId,randomUUID(),failed.version,failed.now,rootId]);
  expect((await control.scan(scene.scenarioId,actor(),randomUUID())).status).toBe('completed');
  expect((await db.query("SELECT count(*)::int n FROM acceptance_sla_clock_scans WHERE scenario_id=$1 AND status='pending'",[scene.scenarioId])).rows[0].n).toBe(0);
  await expect(control.standard(scene.scenarioId,actor(designerId),{expectedVersion:failed.version,configurationId:scene.configurationId,requestKey:randomUUID()})).rejects.toMatchObject({statusCode:403});
 });

 it.each([-2*3600000,0,2*3600000])('uses frozen business time through native receipt, automatic activation and completion at wall offset %s',async(offset)=>{
  // Freeze Date only while creating a fresh isolated fixture at the reference wall
  // offset. Restore it before exercising native receipt/activation/completion;
  // the persisted scene remains frozen while JS and PostgreSQL use real time.
  const reference=new Date(Date.now()+offset);
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(reference);
  const scene=await runtime.create(actor(),{name:`TEST-native-wall-offset-${offset}`,requestKey:randomUUID()}).finally(()=>vi.useRealTimers());
  const at=scene.now;
  const configurationId=(await db.query('SELECT configuration_id FROM digital_sla_configurations ORDER BY version LIMIT 1')).rows[0].configuration_id;
  await new AcceptanceClockControlService(runtime).standard(scene.scenarioId,actor(),{expectedVersion:scene.version,configurationId,requestKey:randomUUID()});
  await runtime.run(scene.scenarioId,actor(),()=>exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),actor(),workerId,new ContextBusinessClock(db)));
  const rows=(await db.query(`SELECT t.entered_at,t.completed_at,c.occurred_at FROM acceptance_sla_clock_resources r
   JOIN digital_production_task_access a ON a.source_id=r.resource_id JOIN digital_production_tasks t USING(task_id)
   JOIN digital_production_task_conditions c USING(task_id)
   WHERE r.scenario_id=$1 AND a.task_kind='development_sewing' AND c.condition_key='pattern_assignment_ready'`,[scene.scenarioId])).rows;
  expect(rows).toHaveLength(4);
  for(const row of rows)expect([row.entered_at,row.completed_at,row.occurred_at].map(d=>d.toISOString())).toEqual([at,at,at]);
  const receipts=(await db.query(`SELECT c.occurred_at FROM acceptance_sla_clock_resources r
   JOIN digital_production_task_access a ON a.source_id=r.resource_id JOIN digital_production_task_conditions c USING(task_id)
   WHERE r.scenario_id=$1 AND a.task_kind='development_sewing' AND c.condition_key='handover_received'`,[scene.scenarioId])).rows;
  expect(receipts).toHaveLength(4);expect(receipts.every(r=>r.occurred_at.toISOString()===at)).toBe(true);
  const audits=(await db.query(`SELECT e.recorded_at FROM digital_production_task_events e
   JOIN acceptance_sla_clock_resources r ON r.resource_id=e.resource_id AND r.resource_kind=e.resource_kind WHERE r.scenario_id=$1`,[scene.scenarioId])).rows;
  expect(audits.length).toBeGreaterThan(0);expect(audits.every(r=>Math.abs(r.recorded_at.getTime()-Date.now())<60000)).toBe(true);
 },testExecutionConfig.correctnessTimeoutMs);
 it('keeps ordinary source receipt, activation and completion on real time without scenario registration',async()=>{
  const before=new Date(),tasks=new DigitalProductionTaskService(db);
  const source=await new DigitalProductionIdentityService(db,true).createSource(actor(),{developmentType:'头版',designStyleNo:`TEST-ordinary-clock-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID());
  const client=await db.connect();let taskId:string;
  try{
   await client.query('BEGIN');
   taskId=(await tasks.createWithClient(client,actor(),{resource:{kind:'source',id:source.sourceId},kind:'budget',routeId:randomUUID(),routeVersion:1,occurrence:1,assigneeId:null,conditions:['handover_received']})).taskId;
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  await tasks.handover(actor(),taskId!,{note:'TEST真实接收'},randomUUID());
  const completing=await db.connect();
  try{await completing.query('BEGIN');await tasks.setConditionWithClient(completing,actor(),taskId!,'business_recorded',true);await tasks.completeWithClient(completing,actor(),taskId!,{note:'TEST完成'},randomUUID());await completing.query('COMMIT');}
  catch(error){await completing.query('ROLLBACK');throw error;}finally{completing.release();}
  const row=(await db.query('SELECT entered_at,completed_at FROM digital_production_tasks WHERE task_id=$1',[taskId!])).rows[0];
  expect(row.entered_at.getTime()).toBeGreaterThanOrEqual(before.getTime());expect(row.completed_at.getTime()).toBeGreaterThanOrEqual(row.entered_at.getTime());expect(row.completed_at.getTime()).toBeLessThanOrEqual(Date.now());
  expect((await db.query("SELECT 1 FROM acceptance_sla_clock_resources WHERE resource_kind='source' AND resource_id=$1",[source.sourceId])).rowCount).toBe(0);
 },testExecutionConfig.correctnessTimeoutMs);

 it.each(['scene-change','scene-same','scene-rollback','ordinary'] as const)('preserves clock scope through native owner factory-date approval and customer-date approval (%s)',async mode=>{await exerciseAcceptanceSourcingApproval(db,runtime,actor(),corp,mode);},testExecutionConfig.correctnessTimeoutMs);

 (process.env.ACCEPTANCE_CLOCK_BROWSER_URL?it:it.skip)('runs the original browser detail and persisted clock through real isolated HTTP services',async()=>{
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret),root=new RootAuthority(db,corp,'uat-root');
  const control=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(control,'root'),scene=await runtime.create(actor(),{name:'TEST真实页面时钟',requestKey:randomUUID()});
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:databaseUrl!,DINGTALK_CORP_ID:corp,DINGTALK_H5_APP_KEY:'acceptance-disabled',DINGTALK_H5_APP_SECRET:'acceptance-disabled',DINGTALK_WEB_CLIENT_ID:'acceptance-disabled',DINGTALK_WEB_CLIENT_SECRET:'acceptance-disabled',DINGTALK_QR_REDIRECT_URI:`${process.env.ACCEPTANCE_CLOCK_BROWSER_URL}/auth/qr/callback`,SESSION_SECRET:secret,ROOT_DINGTALK_USER_ID:'uat-root',ACCEPTANCE_LAB_ENABLED:'true',ACCEPTANCE_LAB_SECRET:secret,DIGITAL_PRODUCTION_ENABLED:'true',DIGITAL_PRODUCTION_CREATION_ENABLED:'true'});
  const authenticate=(token:string|undefined)=>auth.authenticate(token),access=new WorkerAwareAccessMasterDataService(db,corp),attachments=new AttachmentService(db,new DisabledObjectStorage(),{prefix:'TEST',ttlSeconds:60,maxUploadBytes:1024*1024});
  const app=buildApp({config,auth,acceptanceClock:runtime,checkDatabase:async()=>{},getAppliedSchemaHistory:async()=>null,access:{authenticate,root,service:access},digitalIdentity:{authenticate,root,creationEnabled:true,service:new DigitalProductionIdentityService(db,true),taskService:new DigitalProductionTaskService(db),accessService:new DigitalProductionAccessService(db),developmentService:new DigitalDevelopmentService(db,true),developmentExecution:new DevelopmentExecutionService(db,true),developmentRounds:new DevelopmentRoundService(db,true),developmentAttachments:attachments},patternRoomPrices:{authenticate,root,service:new PatternRoomPriceService(db)}});
  try{
   await app.listen({port:3201,host:'127.0.0.1'});
   const result=await promisify(execFile)(process.execPath,['tests/acceptance/acceptance-sla-clock-live-browser.mjs'],{cwd:process.cwd(),env:{...process.env,CLOCK_CONTROL_TOKEN:control,CLOCK_BUSINESS_TOKEN:login.token,CLOCK_SOURCE_ID:scene.sourceIds[0]!},timeout:30000});
   process.stdout.write(result.stdout);
  }finally{await app.close();}
 },testExecutionConfig.correctnessTimeoutMs);

 it.each(['source','order'] as const)('uses the original lifecycle HTTP %s route with scene business time and real registration time',async kind=>{
  const scene=await runtime.create(actor(),{name:'TEST-lifecycle-'+kind,requestKey:randomUUID()}),sourceId=scene.sourceIds[0]!,identity=new DigitalProductionIdentityService(db,true);
  const at='2035-04-05T16:00:00.123Z';
  await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:scene.version,requestKey:randomUUID(),at}));
  const source=(await db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0];
  const resourceId=kind==='source'?sourceId:(await runtime.run(scene.scenarioId,actor(),()=>identity.createOrder(actor(),DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:source.design_style_no,orderDate:'2035-04-06',lines:[{color:'黑',sizes:[{size:'M',quantity:1}],deliveryDate:'2036-03-01'}]}),randomUUID()))).productionOrderId;
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret),root=new RootAuthority(db,corp,'uat-root');
  const control=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(control,'root'),cookie=`dx_acceptance_control=${control}; dx_rework_session=${login.token}`;
  const app=Fastify({logger:false});app.setErrorHandler((error,_request,reply)=>reply.code((error as {statusCode?:number}).statusCode??500).send({error:{message:error.message}}));
  registerAcceptanceClockRoutes(app,runtime,auth,root);
  registerDigitalIdentityRoutes(app,{service:identity,creationEnabled:true,authenticate:token=>auth.authenticate(token),root,taskService:new DigitalProductionTaskService(db)});
  const request=(action:string,headers:Record<string,string>={},body:Record<string,unknown>={})=>app.inject({method:'POST',url:`/digital-production/lifecycle/${kind}/${resourceId}`,headers:{cookie,'idempotency-key':randomUUID(),...headers},payload:{action,reason:'TEST original lifecycle occurrence',...body}});
  try{
   const other=await runtime.create(actor(),{name:'TEST-lifecycle-other',requestKey:randomUUID()});
   expect((await request('cancel',{'x-acceptance-scenario':other.scenarioId})).statusCode).toBe(409);
   expect((await request('cancel',{}, {orderId:other.sourceIds[0]})).statusCode).toBe(409);
   const wrong=await app.inject({method:'POST',url:`/digital-production/lifecycle/${kind==='source'?'order':'source'}/${resourceId}`,headers:{cookie,'idempotency-key':randomUUID()},payload:{action:'cancel',reason:'TEST wrong kind'}});expect(wrong.statusCode,wrong.body).toBe(400);
   expect((await db.query('SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind=$1 AND resource_id=$2',[kind,resourceId])).rowCount).toBe(0);
   const before=Date.now();
   for(const action of ['pause','resume','cancel']){
    const response=await request(action);expect(response.statusCode,response.body).toBe(200);expect(response.headers['x-acceptance-clock']).toBe('scenario');
    expect(response.json().state).toBe(action==='resume'?'active':action==='pause'?'paused':'cancelled');
    const event=(await db.query('SELECT occurred_at,recorded_at FROM digital_production_task_events WHERE resource_kind=$1 AND resource_id=$2 AND event_kind=$3 ORDER BY recorded_at DESC LIMIT 1',[kind,resourceId,action])).rows[0];
    expect(event.occurred_at.toISOString()).toBe(at);expect(event.recorded_at.getTime()).toBeGreaterThanOrEqual(before);expect(event.recorded_at.getTime()).toBeLessThanOrEqual(Date.now());
   }
   const events=(await db.query("SELECT event_id,occurred_at FROM digital_production_task_events WHERE resource_kind=$1 AND resource_id=$2 AND event_kind IN('pause','resume','cancel') ORDER BY event_id",[kind,resourceId])).rows;
   const current=await runtime.repository.row(scene.scenarioId);await runtime.run(scene.scenarioId,actor(),()=>runtime.repository.change(scene.scenarioId,rootId,{expectedVersion:current.version,requestKey:randomUUID(),at:'2035-04-06T16:00:00.123Z'}));
   expect((await db.query("SELECT event_id,occurred_at FROM digital_production_task_events WHERE resource_kind=$1 AND resource_id=$2 AND event_kind IN('pause','resume','cancel') ORDER BY event_id",[kind,resourceId])).rows).toEqual(events);
  }finally{await app.close();}
 });

 it.each(['local queue','external lock'] as const)('disconnect cancels the original clock advance in the %s before releasing its predecessor',async mode=>{
  const scene=await runtime.create(actor(),{name:'TEST-cancel-control',requestKey:randomUUID()});
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret);
  const control=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(control,'root');
  const app=Fastify({logger:false});
  registerAcceptanceClockRoutes(app,runtime,auth,new RootAuthority(db,corp,'uat-root'));
  const address=await app.listen({port:0,host:'127.0.0.1'}),blocker=await db.connect(),key=acceptanceClockLockKey(scene.scenarioId);
  const ready=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  const hold=mode==='local queue'?runtime.repository.withLock(scene.scenarioId,async()=>{ready.resolve();await release.promise;}):
    blocker.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[key]).then(()=>ready.resolve());
  await ready.promise;
  const entered=Promise.withResolvers<void>(),settled=Promise.withResolvers<void>();
  const original=runtime.repository.withLock.bind(runtime.repository);
  const spy=vi.spyOn(runtime.repository,'withLock').mockImplementation((id,action,signal)=>{
   const result=original(id,action,signal);
   entered.resolve();
   return result.finally(settled.resolve);
  });
  const requestKey=randomUUID(),controller=new AbortController();
  const payload={requestKey,expectedVersion:scene.version,at:new Date(Date.parse(scene.now)+60000).toISOString()};
  try{
   const request=fetch(address+'/acceptance/clock/scenarios/'+scene.scenarioId+'/advance',{
    method:'POST',headers:{cookie:`dx_acceptance_control=${control}; dx_rework_session=${login.token}`,'content-type':'application/json'},
    body:JSON.stringify(payload),signal:controller.signal,
   }).catch(error=>error);
   await entered.promise;
   controller.abort();
   await request;
   const outcome=await Promise.race([settled.promise.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),1500))]);
   expect(outcome).toBe(true);
  }finally{
   spy.mockRestore();controller.abort();release.resolve();await hold;
   if(mode==='external lock')await blocker.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]);
   blocker.release();await app.close();
  }
  const after=await runtime.repository.view(scene.scenarioId);
  expect([after.version,after.now]).toEqual([scene.version,scene.now]);
  expect((await db.query('SELECT 1 FROM acceptance_sla_clock_events WHERE request_key=$1',[requestKey])).rowCount).toBe(0);
 });
 it.each(['reading','commit','rollback'] as const)('disconnect on the original lifecycle route during %s cleans up at the transaction boundary',async phase=>{
  const scene=await runtime.create(actor(),{name:'TEST-HTTP-close-'+phase,requestKey:randomUUID()});
  const id=scene.sourceIds[0]!,key=randomUUID();
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret);
  const control=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(control,'root');
  const headers={cookie:`dx_acceptance_control=${control}; dx_rework_session=${login.token}`,'idempotency-key':key,'content-type':'application/json'};
  const app=Fastify({logger:false});
  const closed=Promise.withResolvers<void>(),reading=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  app.addHook('onRequest',(req,reply,done)=>{reply.raw.once('close',closed.resolve);done();});
  registerAcceptanceClockRoutes(app,runtime,auth,new RootAuthority(db,corp,'uat-root'));
  const tasks=new DigitalProductionTaskService(db);
  registerDigitalIdentityRoutes(app,{service:new DigitalProductionIdentityService(db,true),creationEnabled:true,authenticate:token=>auth.authenticate(token),root:new RootAuthority(db,corp,'uat-root'),taskService:tasks});
  const address=await app.listen({port:0,host:'127.0.0.1'}),client=await db.connect();
  const context=runtime.context.bind(runtime),method=vi.spyOn(tasks,'controlResource');
  if(phase==='reading')vi.spyOn(runtime,'context').mockImplementationOnce(async row=>{
   reading.resolve();await resume.promise;return context(row);
  });
  const before=Number((await runtime.repository.row(scene.scenarioId)).business_revision);
  const controller=new AbortController(),url='/digital-production/lifecycle/source/'+id;
  const payload={action:phase==='rollback'?'resume':'pause',reason:'TEST socket disconnect during original action'};
  const sceneAvailable=async()=>Boolean((await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS free',['acceptance-sla-clock:'+scene.scenarioId])).rows[0].free);
  try{
   await client.query('BEGIN');
   await client.query('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[id]);
   const pid=(await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
   const call=fetch(address+url,{method:'POST',headers,body:JSON.stringify(payload),signal:controller.signal}).catch(error=>error);
   if(phase==='reading')await reading.promise;
   else await vi.waitFor(async()=>expect((await db.query('SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',[pid])).rowCount).toBeGreaterThan(0),{timeout:5000});
   controller.abort();
   await Promise.all([closed.promise,call]);
   if(phase==='reading'){
    // No writes have begun. Dropping the socket while the context read is paused
    // must make this slot reusable without ever invoking the detached handler.
    await vi.waitFor(async()=>expect(await sceneAvailable()).toBe(true));
    resume.resolve();
   }else{
    expect(await sceneAvailable()).toBe(false);
   }
   await client.query('ROLLBACK');
   const after=await runtime.repository.withLock(scene.scenarioId,()=>runtime.repository.row(scene.scenarioId));
   expect(Number(after.business_revision)-before).toBe(phase==='commit'?1:0);
   expect(method).toHaveBeenCalledTimes(phase==='reading'?0:1);
   const events=()=>db.query("SELECT event_id FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='pause'",[id]);
   const saved=(await events()).rows;
   expect(saved).toHaveLength(phase==='commit'?1:0);
   if(phase==='commit'){
    const replay=await app.inject({method:'POST',url,headers,payload});
    expect(replay.statusCode,replay.body).toBe(200);
    expect((await events()).rows).toEqual(saved);
   }
  }finally{
   resume.resolve();controller.abort();await client.query('ROLLBACK');client.release();
   vi.restoreAllMocks();await app.close();
  }
 });

 it.each([true,false])('keeps an ordinary lifecycle on real time, guarded server=%s',async guarded=>{
  const identity=new DigitalProductionIdentityService(db,true),source=await identity.createSource(actor(),{developmentType:'头版',designStyleNo:'TEST-ordinary-lifecycle-'+randomUUID(),temporaryStyleNo:null,customerCode:null},randomUUID());
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,secret),new PostgresAuthStore(db,corp,'uat-root'),corp,3600000,secret),root=new RootAuthority(db,corp,'uat-root');
  const control=await auth.beginAcceptanceControl(mintAcceptanceControlCode(secret)),login=await auth.switchAcceptanceIdentity(control,'root');
  const app=Fastify({logger:false});if(guarded)registerAcceptanceClockRoutes(app,runtime,auth,root);
  registerDigitalIdentityRoutes(app,{service:identity,creationEnabled:true,authenticate:token=>auth.authenticate(token),root,taskService:new DigitalProductionTaskService(db)});
  try{
   const before=Date.now(),response=await app.inject({method:'POST',url:`/digital-production/lifecycle/source/${source.sourceId}`,headers:{cookie:`dx_acceptance_control=${control}; dx_rework_session=${login.token}`,'idempotency-key':randomUUID()},payload:{action:'cancel',reason:'TEST ordinary real-time lifecycle'}});
   expect(response.statusCode,response.body).toBe(200);expect(response.headers['x-acceptance-clock']).toBeUndefined();
   const event=(await db.query("SELECT occurred_at,recorded_at FROM digital_production_task_events WHERE resource_kind='source' AND resource_id=$1 AND event_kind='cancel'",[source.sourceId])).rows[0];
   for(const at of [event.occurred_at,event.recorded_at]){expect(at.getTime()).toBeGreaterThanOrEqual(before);expect(at.getTime()).toBeLessThanOrEqual(Date.now());}
  }finally{await app.close();}
 });

});

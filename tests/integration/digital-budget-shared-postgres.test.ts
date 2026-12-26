import {randomUUID} from 'node:crypto';
import type pg from 'pg';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {OperationEventRepository} from '../../apps/api/src/tools/repositories.js';
import {AttachmentService} from '../../apps/api/src/tools/attachments.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('reviewed cost handoff and frozen images PostgreSQL',()=>{
 let fixture:Awaited<ReturnType<typeof businessAnchorFixture>>,database:pg.Pool,budget:DigitalBudgetService;
 beforeAll(async()=>{
  fixture=await businessAnchorFixture(url!);database=fixture.db;budget=new DigitalBudgetService(database,true);
 });
 afterAll(async()=>{await fixture?.dispose();});
 const publishedImages=async(count=1)=>{
  const {id,primary,photos}=await fixture.costReady('无',1,{imageCount:count});
  return {id,sourceIds:photos,storage:fixture.storage,owner:primary,version:1,attachments:fixture.attachments};
 };

 it('shares the single approved version, rejects outsiders and prevents both designers and merchandisers publishing a parallel draft',async()=>{
  const f=await publishedImages();
  const sheet=await budget.read(f.owner,f.id);
  expect(sheet).toMatchObject({version:1,canEdit:false,canPublish:false,canSubmitSourcing:true});
  expect(await budget.read(fixture.root,f.id)).toMatchObject({version:1,reviewId:sheet.reviewId,canEdit:false,canPublish:false});
  await expect(budget.read(fixture.people.warehouse!,f.id)).rejects.toMatchObject({statusCode:404});
  await expect(budget.prepareSourcing(fixture.people['sample-designer']!,f.id,1,f.attachments)).rejects.toMatchObject({statusCode:403});
  expect((await database.query('SELECT * FROM digital_budget_documents WHERE production_order_id=$1',[f.id])).rows).toHaveLength(0);
  expect('publish' in budget||'save' in budget).toBe(false);
 });

 it('concurrent approval changes and stale preparation cannot overwrite a frozen version',async()=>{
  const f=await publishedImages(),sheet=await budget.read(f.owner,f.id);
  const results=await Promise.allSettled([database.query("UPDATE digital_cost_reviews SET snapshot='{}' WHERE review_id=$1",[sheet.reviewId]),
   budget.prepareSourcing(f.owner,f.id,2,f.attachments),budget.prepareSourcing(f.owner,f.id,1,f.attachments)]);
  expect(results.map(r=>r.status)).toEqual(['rejected','rejected','fulfilled']);
  expect(await budget.read(f.owner,f.id)).toEqual(sheet);
 });

 it('A: retains a truly committed image after a simulated lost PostgreSQL COMMIT acknowledgement and reuses its exact mapping',async()=>{
  const f=await publishedImages();let injected=false,destroyed=false;
  // Real PostgreSQL executes COMMIT first. Only the client acknowledgement is
  // faulted; this is not a claim of a real network or OSS outage.
  const faultPool={connect:async()=>{
   const client=await database.connect();
   return {query:async(sql:string,values?:unknown[])=>{
    const result=await client.query(sql,values);
    if(sql==='COMMIT'&&!injected){injected=true;throw Error('TEST lost COMMIT acknowledgement');}
    return result;
   },release:(error?:Error|boolean)=>{destroyed=error===true;client.release(error);}};
  }} as unknown as pg.Pool;
  const faulted=new AttachmentService(faultPool,f.storage,{prefix:'TEST-budget-copy',ttlSeconds:60,maxUploadBytes:1000});
  await expect(faulted.copyDigitalBudgetImage(f.owner,f.id,f.version,f.sourceIds[0]!)).rejects.toThrow('TEST lost COMMIT acknowledgement');
  expect(destroyed).toBe(true);
  const committed=(await database.query(`SELECT a.* FROM digital_cost_image_copies c JOIN attachments a USING(attachment_id)
   WHERE c.production_order_id=$1`,[f.id])).rows;
  expect(committed).toHaveLength(1);expect(f.storage.deleted).toEqual([]);
  expect(await f.storage.head(committed[0].object_key)).toMatchObject({sha256:committed[0].sha256});
  const retry=await f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,f.sourceIds[0]!);
  expect(retry.attachmentId).toBe(committed[0].attachment_id);
  expect((await database.query("SELECT count(*)::int n FROM operation_events WHERE entity_id=$1 AND action='attachment.budget_sourcing_copy'",[retry.attachmentId])).rows[0].n).toBe(1);
  expect((await database.query('SELECT count(*)::int n FROM digital_cost_image_copies WHERE production_order_id=$1',[f.id])).rows[0].n).toBe(1);
 });

 it('A: serializes exact retries while preserving different source and actor mappings, and rejects revoked access',async()=>{
  const f=await publishedImages(2),sourceId=f.sourceIds[0]!;
  const same=await Promise.all([f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,sourceId),f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,sourceId)]);
  expect(same[0].attachmentId).toBe(same[1].attachmentId);
  const different=await Promise.all([
   f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,f.sourceIds[1]!),
   f.attachments.copyDigitalBudgetImage(fixture.root,f.id,f.version,sourceId),
  ]);
  expect(new Set([...same,...different].map(row=>row.attachmentId)).size).toBe(3);
  expect((await database.query('SELECT count(*)::int n FROM digital_cost_image_copies WHERE production_order_id=$1',[f.id])).rows[0].n).toBe(3);
  await expect(f.attachments.copyDigitalBudgetImage(fixture.people.warehouse!,f.id,f.version,sourceId)).rejects.toMatchObject({statusCode:404});
  await expect(f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version+1,sourceId)).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  await expect(f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,randomUUID())).rejects.toMatchObject({code:'BUDGET_CONFLICT'});
  const merch=f.owner.actorId;
  const assignment=(await database.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='order_merchandiser' AND revoked_at IS NULL",[merch])).rows[0];
  await fixture.access.revokeRole({...fixture.root,requestId:randomUUID()},assignment.assignment_id,'TEST 撤销原跟单');
  try{await expect(f.attachments.copyDigitalBudgetImage(f.owner,f.id,f.version,sourceId)).rejects.toMatchObject({statusCode:404});}
  finally{await fixture.access.assignRole({...fixture.root,requestId:randomUUID()},{userId:merch,roleCode:'order_merchandiser',reason:'TEST 恢复原跟单'});}
 });

 it('A: rolls back image, mapping and audit together before COMMIT, then cleans only the uncommitted copy',async()=>{
  const f=await publishedImages(),prior=f.storage.objects.size,events=new OperationEventRepository(),requestId=randomUUID();
  const attachments=new AttachmentService(database,f.storage,{prefix:'TEST-budget-copy',ttlSeconds:60,maxUploadBytes:1000},{
   append:async(...args:Parameters<OperationEventRepository['append']>)=>{await events.append(...args);throw Error('TEST after native audit');},
  } as OperationEventRepository);
  await expect(attachments.copyDigitalBudgetImage({...f.owner,requestId},f.id,f.version,f.sourceIds[0]!)).rejects.toThrow('TEST after native audit');
  expect((await database.query('SELECT count(*)::int n FROM digital_cost_image_copies WHERE production_order_id=$1',[f.id])).rows[0].n).toBe(0);
  expect((await database.query("SELECT count(*)::int n FROM operation_events WHERE request_id=$1 AND action='attachment.budget_sourcing_copy'",[requestId])).rows[0].n).toBe(0);
  expect((await database.query('SELECT count(*)::int n FROM attachments WHERE object_key=$1',[f.storage.deleted[0]])).rows[0].n).toBe(0);
  expect(f.storage.deleted).toHaveLength(1);expect(f.storage.objects.size).toBe(prior);
 });

 it('A: fails partial preparation without undoing a committed image, then reuses it on a complete retry',async()=>{
  const f=await publishedImages(2),write=f.storage.writeImmutable.bind(f.storage);let copies=0;
  f.storage.writeImmutable=async(...args)=>{copies++;if(copies===2)throw Error('TEST second image storage failure');return write(...args);};
  await expect(budget.prepareSourcing(f.owner,f.id,f.version,f.attachments)).rejects.toMatchObject({code:'STORAGE_UNAVAILABLE'});
  const first=(await database.query('SELECT attachment_id FROM digital_cost_image_copies WHERE production_order_id=$1',[f.id])).rows;
  expect(first).toHaveLength(1);
  f.storage.writeImmutable=write;
  const retry=await budget.prepareSourcing(f.owner,f.id,f.version,f.attachments);
  expect(retry.images).toHaveLength(2);expect(retry.images[0]!.attachmentId).toBe(first[0].attachment_id);
  expect((await database.query('SELECT count(*)::int n FROM digital_cost_image_copies WHERE production_order_id=$1',[f.id])).rows[0].n).toBe(2);
 });
});

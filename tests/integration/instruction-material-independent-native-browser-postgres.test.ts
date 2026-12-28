import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {admittedOrderFixture} from '../helpers/order-time-rewash-fixture.js';
import {r5OneHourConfiguration} from '../helpers/r5-order-time-fixture.js';
import {productionReadinessFixture} from '../helpers/production-readiness-fixture.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {OrderTimeSettingsService} from '../../apps/api/src/production-platform/order-time-settings-service.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;

(url?describe.sequential:describe.skip)('formal instruction release independent of warehouse arrival (TEST_DATABASE_URL isolated)',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{
  h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-instruction-material-')),{fullApp:true,orderTimeFlow:true,orderTimeModel:true});
  await new OrderTimeSettingsService(h.f.db,true,false).save(h.f.root,{expectedVersion:0,values:r5OneHourConfiguration()},randomUUID());
 });
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 it('publishes before warehouse receipt through the original merchandiser page and hands off once',async()=>{
  const f=h.f,item=await admittedOrderFixture(f),main=f.people.merchandiser!,service=new ProductionInstructionService(h.f.db,true);
  const warehouse=f.people.warehouse!,bulk=new BulkPreparationService(f.db);
  const count=async()=>(await f.db.query(`SELECT
   (SELECT published_version FROM digital_instruction_documents WHERE production_order_id=$1) AS published,
   (SELECT count(*)::int FROM digital_instruction_versions WHERE production_order_id=$1) AS version_count,
   (SELECT count(*)::int FROM digital_instruction_preparation_bases WHERE production_order_id=$1) AS bases,
   (SELECT count(*)::int FROM digital_preparation_instruction_events WHERE production_order_id=$1 AND kind='published') AS recorded,
   (SELECT count(*)::int FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='bulk_pattern') AS patterns,
   (SELECT count(*)::int FROM digital_production_commands WHERE command=$2) AS receipts,
   (SELECT count(*)::int FROM audit_events WHERE entity_id=$1::text AND entity_type='digital_instruction' AND action='publish') AS audit`,
  [item.orderId,`instruction:${item.orderId}:publish`])).rows[0];
  await f.runtime.run(item.scene,f.root,async()=>{
   const current=await service.read(main,item.orderId);
   await service.save(main,item.orderId,{expectedVersion:current.version,orderVersion:current.currentOrderVersion,sourceRound:current.sourceRound,
    document:{...current.document,styleName:'TEST native instruction',category:'上衣',date:'2026-11-17',preshrink:'需要预缩',secondaryCraft:'无',craftSteps:[]}},randomUUID());
   await productionReadinessFixture(f.db,f.root,item.orderId,f.people['pattern-room-worker']!.actorId,warehouse,{
    nativeFabric:async()=>{},leaveAccessoriesForReceipt:true});
   const before=await bulk.read(warehouse,item.orderId);
   expect(before.instructionValid).toBe(false);
   expect(before.materials?.canDispatch).toBe(false);
  });
  expect(await count()).toMatchObject({published:null,patterns:0});
  h.setCollectionScene(item.scene);
  const path=`/api/digital-production/orders/${item.orderId}/instruction/publish`,tab=await h.open(main.actorId,1165,{},`/ui/digital-production?instruction=${item.orderId}`);
  try{
   const send=tab.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===path);
   await tab.page.getByRole('button',{name:'发布有效制单',exact:true}).click();
   const response=await send;
   expect(response.status(),await response.text()).toBe(200);
   expect((await response.json()).publishedVersion).toBe(1);
   const after=await count();
   expect(after).toMatchObject({published:1,version_count:1,bases:1,recorded:1,receipts:1,audit:1});
   expect(after.patterns).toBe(1);
   const current=await f.runtime.run(item.scene,f.root,()=>bulk.read(warehouse,item.orderId));
   expect(current).toMatchObject({instructionValid:true,instructionVersion:1});
   expect(current.fabric?.usable).not.toBe(true);
   expect(current.tasks.some(task=>task.taskKind==='bulk_cutting')).toBe(false);
   expect((await f.db.query(`SELECT kind FROM digital_preparation_material_versions
    WHERE resource_id IN ($1,$2) AND kind IN ('fabric_receipt','style_label_ready')`,[item.sourceId,item.orderId])).rows).toEqual([]);
   expect((await f.db.query(`SELECT event_id FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='bulk_fabric_report'`,[item.orderId])).rows).toEqual([]);
  }finally{await tab.close();}
 });
});

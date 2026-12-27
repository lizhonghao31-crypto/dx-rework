import { releaseRoot, releaseManifest, releaseMigrations, releaseSqlUrl } from '../helpers/release-history.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {migrationExecutionSql} from '../../scripts/deploy/migration-execution-compatibility.mjs';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {beforeAll,describe,it,expect} from 'vitest';
import {applyMigrations,discoverValidatedMigrations,discoverMigrations} from '../../scripts/migration-lib.mjs';
import {assertTestDatabaseTarget} from '../../scripts/test-database-safety.mjs';
import {ownedPostgresSchema,createOwnedPostgresSchema,dropOwnedPostgresSchema} from '../helpers/owned-postgres-schema.js';

import {DIGITAL_TASK_ROLES} from '../../apps/api/src/production-platform/task-access-repository.js';
import {isRetiredFactoryTask} from '../../apps/api/src/production-platform/retired-factory-nodes.js';
import {SlaConfigurationRepository} from '../../apps/api/src/production-platform/sla-configuration-repository.js';

type Entry={version:string;checksum:string};
const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
suite('main and digital historical PostgreSQL upgrades',()=>{
 // Only the frozen verifier understands the split Release ledger. Keep
 // dependencies outside the archived tree and use the real PostgreSQL driver.
 const legacyState=join(releaseRoot,'scripts/deploy/database-state.mjs');
 beforeAll(async()=>{
  const driver=dirname(createRequire(import.meta.url).resolve('pg/package.json'));
  await mkdir(join(releaseRoot,'node_modules'),{recursive:true});
  await symlink(driver,join(releaseRoot,'node_modules/pg'),'dir');
 });
 const lanes=['main','main-219-derived','acceptance-prefix','a3','empty','interrupted-main','main-221','main-222','acceptance-236','integrated-237','main-229','acceptance-260','main-232','release-265','release-266'] as const;
 const upgrade=async(lane:typeof lanes[number]|'installed-240',checkInstalled?:(tx:pg.PoolClient)=>Promise<void>)=>{
  await assertTestDatabaseTarget(url!);
  const active=await discoverValidatedMigrations();
  const historical=['a3','acceptance-prefix','acceptance-236','acceptance-260','release-265','release-266','integrated-237'].includes(lane);
  const catalog=historical?await discoverMigrations(fileURLToPath(releaseMigrations)):active;
  const manifest=historical?releaseManifest:'apps/api/src/platform/migration-manifest.json';
  // An historical Release fixture can continue only on its own ledger. First
  // exercise the real recovery refusal below, then replay the original checks.
  const migrate=async(url:string)=>{
   if(!historical)return applyMigrations(url);
   const oldDir=process.env.DX_REWORK_MIGRATIONS_DIR,oldFile=process.env.DX_REWORK_MIGRATION_MANIFEST;
   try{
    process.env.DX_REWORK_MIGRATIONS_DIR=fileURLToPath(releaseMigrations);
    process.env.DX_REWORK_MIGRATION_MANIFEST=releaseManifest;
    return await applyMigrations(url);
   }finally{
    if(oldDir===undefined)delete process.env.DX_REWORK_MIGRATIONS_DIR;else process.env.DX_REWORK_MIGRATIONS_DIR=oldDir;
    if(oldFile===undefined)delete process.env.DX_REWORK_MIGRATION_MANIFEST;else process.env.DX_REWORK_MIGRATION_MANIFEST=oldFile;
   }
  };
  const main:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/main-99db5239.json','utf8')).migrations;
  const digital:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/digital-da6590cc.json','utf8')).migrations;
  const main221:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/main-9fcc05c4.json','utf8')).migrations;
  const main222:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/main-ab028c31.json','utf8')).migrations;
  const acceptance236:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/release-e9d687a3.json','utf8')).migrations;
  const main229:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/main-ecaf6999.json','utf8')).migrations;
  const acceptance260:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/release-4c731753.json','utf8')).migrations;
  const mainLane=new Set([...JSON.parse(await readFile('scripts/migration-branches.json','utf8')).main,...JSON.parse(await readFile('scripts/migration-main-extensions.json','utf8'))].map((row:Entry)=>row.version));
  const main232=catalog.filter(row=>Number(row.version.slice(0,4))<=217||mainLane.has(row.version));
  const release265=catalog.filter(row=>Number(row.version.slice(0,4))<=265&&row.version!=='0232_pmc_readonly_role');
  const release266:Entry[]=JSON.parse(await readFile('tests/fixtures/migration-histories/release-0cfe0f1e.json','utf8')).migrations;
  const installed:Entry[]=JSON.parse(execFileSync('git',['show','4dc602ba5637cd158cdb6b044b07c63ec3d69190:apps/api/src/platform/migration-manifest.json'],{encoding:'utf8'})).migrations;
  const history=lane==='installed-240'?installed:lane==='release-266'?release266:lane==='main-232'?main232:lane==='release-265'?release265:lane==='main-229'?main229:lane==='acceptance-260'?acceptance260:lane==='main-222'?main222:lane==='main-221'?main221:lane==='acceptance-236'?acceptance236:lane==='integrated-237'?catalog:lane==='main-219-derived'?main.slice(0,219):lane==='main'||lane==='interrupted-main'?main:lane==='a3'?digital:lane==='acceptance-prefix'?digital.slice(0,225):[];
  const schema=ownedPostgresSchema('migration_compat');
  const admin=new pg.Client({connectionString:url});await admin.connect();
  const scoped=new URL(url!);scoped.searchParams.set('options',`-c search_path=${schema}`);
  const client=new pg.Client({connectionString:scoped.toString()});
  try{
   await createOwnedPostgresSchema(admin,schema);await client.connect();
   await client.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)');
   const serverVersion=Number((await client.query("SHOW server_version_num")).rows[0].server_version_num);
   for(const entry of history){
    const migration=catalog.find(m=>m.version===entry.version);expect(migration?.checksum).toBe(entry.checksum);
    await client.query('BEGIN');await client.query(migrationExecutionSql(migration!,serverVersion));
    await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[entry.version,entry.checksum]);await client.query('COMMIT');
   }
   const before=(await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows;
   if(historical){
    await expect(applyMigrations(scoped.toString())).rejects.toThrow(/absent from Head|history diverged/);
    expect((await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows).toEqual(before);
   }
   const employeeGrants=history.length?(await client.query('SELECT * FROM user_role_assignments ORDER BY assignment_id')).rows:null;
   const originalCapabilities=history.length?(await client.query("SELECT * FROM role_capabilities WHERE role_code<>'pmc' ORDER BY role_code,capability")).rows:null;
   if(lane==='acceptance-260'){
    // A bridge cannot be applied over the digital-only history before the two
    // immutable main migrations. Failure leaves the original receipts intact.
    await client.query('BEGIN');
    await expect(client.query(catalog.find(m=>m.version==='0251_contract_price_acceptance_bridge')!.sql)).rejects.toThrow('requires both original main migrations');
    await client.query('ROLLBACK');
    expect((await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows).toEqual(before);
   }
   if(['main-221','acceptance-236','integrated-237'].includes(lane)){
    // Execute the exact [1/5] read-only fragment selected by the installed
    // 209b008 worker, with its immutable policy files. No root wrapper, PM2,
    // backup, production connection or update phase is invoked here.
    const scratch=await mkdtemp(join(tmpdir(),'dx-main221-preflight-'));
    try{
     const old='209b00854c217c9fd2e5a6bbc0f5096c0016df0a';
     await mkdir(join(scratch,'scripts/deploy'),{recursive:true});
     for(const path of ['scripts/migration-history-policy.mjs','scripts/migration-branches.json','scripts/deploy/acceptance-update-policy.mjs'])
      await writeFile(join(scratch,path),execFileSync('git',['show',`${old}:${path}`]));
     const worker=execFileSync('git',['show',`${old}:scripts/deploy/update-acceptance-local.sh`],{encoding:'utf8'});
     const fragment=worker.slice(worker.indexOf("echo '[1/5]"),worker.indexOf("echo '[2/5]"));
     expect(fragment).toContain('node_exec "$policy" "$source_dir/production-history.json" "$manifest" production');
     const exported={database:'dx_rework_production',migrations:before.map(r=>({version:r.version,checksum:r.checksum}))};
     await writeFile(join(scratch,'production-history.json'),JSON.stringify(exported));
     const entry=(policy:string,manifest:string)=>execFileSync('bash',['-c','set -euo pipefail; policy="$1"; source_dir="$2"; manifest="$3"; node_bin="$4"; node_exec(){ "$node_bin" "$@"; }; '+fragment,'preflight',policy,scratch,manifest,process.execPath],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
     // Old tool cannot approve the new 0221 pair even if the candidate is fixed.
     expect(()=>entry(join(scratch,'scripts/deploy/acceptance-update-policy.mjs'),releaseManifest)).toThrow('sequence gap');
     if(lane==='main-221'){
      expect(()=>entry(join(scratch,'scripts/deploy/acceptance-update-policy.mjs'),join(process.cwd(),'tests/fixtures/migration-histories/release-e9d687a3.json'))).toThrow('absent from Head manifest: 0221_sourcing_factory_change_crafts');
     }
     expect(JSON.parse(entry(join(process.cwd(),'scripts/deploy/acceptance-update-policy.mjs'),releaseManifest).trim().split('\n').at(-1)!)).toMatchObject({status:'compatible',applied:history.length});
     expect((await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows).toEqual(before);
    }finally{await rm(scratch,{recursive:true,force:true});}
   }
   const sentinel=randomUUID();
   if(history.length)await client.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,'TEST migration retained business identity',true)",[sentinel]);
   const retainedBudgetId=randomUUID();
   const retainedDocument={fabricType:'TEST针织',productCategory:'TEST上衣',monthSeries:'',date:'2026-10-31',currency:'人民币',rows:[],freight:'0',cm:'8',salePrice:'20',outsourcingScope:'TEST车缝',outsourcingUnitPrice:'8',imageAttachmentIds:[]};
   if(lane==='release-266'){
    await client.query("INSERT INTO production_order_roots(production_order_id,workflow_generation,created_by) VALUES($1,'digital_production_v1',$2)",[retainedBudgetId,sentinel]);
    await client.query("INSERT INTO digital_production_orders(production_order_id,customer_code,product_group,design_style_no,order_date,created_by,creation_hash) VALUES($1,'PD','男装','TEST historical before quote rollout','2026-10-31',$2,'TEST historical')",[retainedBudgetId,sentinel]);
    await client.query("INSERT INTO digital_budget_documents(production_order_id,version,status,document,updated_by,published_at) VALUES($1,1,'published',$2,$3,'2026-10-31T00:00:00Z')",[retainedBudgetId,JSON.stringify(retainedDocument),sentinel]);
    await client.query("INSERT INTO digital_budget_versions(production_order_id,version,document,totals,published_by) VALUES($1,1,$2,$3,$4)",[retainedBudgetId,JSON.stringify(retainedDocument),JSON.stringify({cost:'8'}),sentinel]);
   }
   const env={...process.env,DATABASE_URL:scoped.toString()};
   const currentState='scripts/deploy/database-state.mjs';
   const run=(command:string,tool=historical?legacyState:currentState,file=manifest)=>
    JSON.parse(execFileSync(process.execPath,[tool,command,file],{env,encoding:'utf8',stdio:'pipe'}));
   if(historical){
    // The installed 0240 line must reject every foreign history, including
    // complete Release ledgers that pass their own historical prefix check.
    const mismatch=before.findIndex((row,i)=>row.version!==active[i]?.version||row.checksum!==active[i]?.checksum);
    expect(mismatch).toBeGreaterThanOrEqual(0);
    expect(()=>run('verify-prefix',currentState,'apps/api/src/platform/migration-manifest.json'))
     .toThrow(before.length>active.length?'database history exceeds target manifest':'migration history diverged at '+(mismatch+1));
    expect((await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows).toEqual(before);
   }
   expect(run('verify-prefix').status).toBe('pass');
   expect(run('export-history').migrations).toEqual(before.map(r=>({version:r.version,checksum:r.checksum})));
   if(lane==='interrupted-main'){
    // Stop the genuine migrator after one new transaction commits, then resume.
    await client.query("CREATE FUNCTION test_stop_migration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.version='0222_sourcing_cutting_approved_line_identity' THEN RAISE EXCEPTION 'TEST planned interruption'; END IF; RETURN NEW; END $$");
    await client.query('CREATE TRIGGER test_stop BEFORE INSERT ON schema_migrations FOR EACH ROW EXECUTE FUNCTION test_stop_migration()');
    await expect(applyMigrations(scoped.toString())).rejects.toThrow('TEST planned interruption');
    expect((await client.query("SELECT count(*)::int n FROM schema_migrations WHERE version='0221_sourcing_factory_change_crafts'")).rows[0].n).toBe(1);
    await client.query('DROP TRIGGER test_stop ON schema_migrations');
   }
   const result=await migrate(scoped.toString());expect(result.currentVersion).toBe(catalog.at(-1)!.version);
   if(lane==='installed-240'||lane==='empty'){
    // Exercise first-use publication, then the exact-key fallback for tasks without a frozen plan.
    const pool=new pg.Pool({connectionString:scoped.toString()});
    const tx=await pool.connect();
    try{
     await tx.query('BEGIN');
     if(!history.length)await tx.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,'TEST bootstrap',true)",[sentinel]);
     await new SlaConfigurationRepository(tx).initialStandard(sentinel);
     if(checkInstalled)await checkInstalled(tx);
     const activeKinds=Object.keys(DIGITAL_TASK_ROLES).filter(kind=>!isRetiredFactoryTask(kind));
     const missing=await tx.query(`SELECT kind FROM unnest($1::text[]) AS task(kind)
       WHERE NOT EXISTS (SELECT FROM digital_production_deadline_policies p WHERE p.node_key=task.kind)
       ORDER BY kind`,[activeKinds]);
     expect(missing.rows.map(row=>row.kind)).toEqual([]);
    }finally{
     try{await tx.query('ROLLBACK');}finally{tx.release();await pool.end();}
    }
   }
   // A missing lower-numbered main migration must not leave old integrated databases
   // with a different guard from a clean replay: only unfinished quantity moves.
   const effectiveGuard=(await client.query("SELECT pg_get_functiondef('guard_sourcing_factory_change_request_insert()'::regprocedure) AS definition")).rows[0].definition;
   if(historical)expect(effectiveGuard).toContain('sourcing_factory_remaining_lines');
   else{
    expect(effectiveGuard).toContain('sourcing_changed_rates(NEW.from_decision_id,NEW.operation_event_id,NEW.proposed_unit_price,true)');
    const rates=(await client.query("SELECT prosrc FROM pg_proc WHERE oid='sourcing_changed_rates(uuid,uuid,numeric,boolean)'::regprocedure")).rows[0].prosrc;
    expect(rates).toContain('sourcing_factory_remaining_lines(base_case,base_id)');
    expect(rates).toContain('row_data.quantity<=0');
    const terms=catalog.find(m=>m.version==='0259_sourcing_po_terms')!.sql;
    expect(rates).toBe(terms.split('FUNCTION sourcing_changed_rates(')[1]!.split('AS $$')[1]!.split('$$;')[0]);
   }
   expect(effectiveGuard).toContain('proposed_total_amount');
   expect(effectiveGuard).toContain('sourcing_require_operation_event');
   // Every admitted old history must install the exact forward-repair body,
   // not merely a function with the right name or a surviving fragment.
   const expectedGuardBody=historical?(await readFile(releaseSqlUrl('0261_factory_change_guard_history_convergence.sql'),'utf8')).match(/AS \$\$([\s\S]*?)\$\$;/)![1]
    :catalog.find(m=>m.version==='0259_sourcing_po_terms')!.sql.split('FUNCTION guard_sourcing_factory_change_request_insert()')[1]!.split('AS $$')[1]!.split('$$;')[0];
   const actualGuardBody=(await client.query("SELECT prosrc FROM pg_proc WHERE oid='guard_sourcing_factory_change_request_insert()'::regprocedure")).rows[0].prosrc;
   expect(actualGuardBody).toBe(expectedGuardBody);
   // Check the effective proxy-reporting guard after the complete catalog has
   // replayed, including on an empty database where later migrations run last.
   const proxySql=catalog.find(m=>m.version==='0231_temporary_special_process_proxy_reporting')!.sql;
   for(const name of ['guard_rework_work_report_insert','rework_work_report_actor_authorized']){
    const body=proxySql.match(new RegExp(`CREATE(?: OR REPLACE)? FUNCTION ${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`))?.[1];
    expect(body).toBeDefined();
    const signature=name==='guard_rework_work_report_insert'?`${name}()`:`${name}(uuid,text,uuid)`;
    const row=(await client.query('SELECT prosrc,prosecdef,provolatile FROM pg_proc WHERE oid=$1::regprocedure',[signature])).rows[0];
    expect(row.prosrc).toBe(body);expect(row.prosecdef).toBe(false);expect(row.provolatile).toBe(name==='guard_rework_work_report_insert'?'v':'s');
   }
   expect((await client.query("SELECT tgfoid='guard_rework_work_report_insert()'::regprocedure AS exact,tgenabled FROM pg_trigger WHERE tgrelid='rework_work_reports'::regclass AND tgname='rework_work_reports_guard_insert'")).rows).toEqual([{exact:true,tgenabled:'O'}]);
   if(lane==='release-266'){
    expect((await client.query('SELECT * FROM digital_commercial_order_rules WHERE production_order_id=$1',[retainedBudgetId])).rows).toHaveLength(0);
    expect((await client.query('SELECT document,quote_id,published_at FROM digital_budget_documents WHERE production_order_id=$1',[retainedBudgetId])).rows[0]).toMatchObject({document:retainedDocument,quote_id:null,published_at:new Date('2026-10-31T00:00:00Z')});
    expect((await client.query('SELECT document,quote_id FROM digital_budget_versions WHERE production_order_id=$1',[retainedBudgetId])).rows[0]).toMatchObject({document:retainedDocument,quote_id:null});
    expect((await client.query('SELECT count(*)::int n FROM digital_quotation_versions')).rows[0].n).toBe(0);
   }
   expect((await migrate(scoped.toString())).applied).toEqual([]);
   const after=(await client.query('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version')).rows;
   if(['installed-240','main-232','release-265','release-266'].includes(lane)){
    expect((await client.query('SELECT * FROM user_role_assignments ORDER BY assignment_id')).rows).toEqual(employeeGrants);
    const capabilities=(await client.query("SELECT * FROM role_capabilities WHERE role_code<>'pmc' ORDER BY role_code,capability")).rows;
    // Historical Release and the installed Main prefix have different role histories.
    if(['release-265','release-266'].includes(lane)){
      const isQcProgress=(row:{role_code:string;capability:string})=>row.role_code==='quality_control'&&row.capability==='qc-production-progress';
      expect(originalCapabilities!.filter(isQcProgress)).toEqual([]);
      expect(capabilities.filter(isQcProgress)).toHaveLength(1);
      expect(capabilities.filter(row=>!isQcProgress(row))).toEqual(originalCapabilities);
      expect((await client.query("SELECT role_code,capability FROM role_capabilities WHERE capability='qc-production-progress' ORDER BY role_code")).rows).toEqual([{role_code:'quality_control',capability:'qc-production-progress'}]);
    }
    else {
      // Main 0240 moves initial packing entry from both warehouse roles.
      // On an already installed 0240 ledger even these exact grants must survive.
      const packing=(row:{capability:string})=>row.capability==='receiving:packing_manage';
      const holders=(rows:{capability:string;role_code:string}[])=>rows.filter(packing).map(r=>r.role_code).sort();
      const current=['packing_worker','tail_supervisor'];
      expect(holders(originalCapabilities!)).toEqual(lane==='main-232'?['warehouse_receiver','warehouse_supervisor']:current);
      expect(holders(capabilities)).toEqual(current);
      const retained=lane==='main-232'?originalCapabilities!.filter(r=>!packing(r)):originalCapabilities!;
      expect(capabilities).toEqual(expect.arrayContaining(retained));
    }
    expect((await client.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname='attachments_pmc_readonly_guard' AND tgenabled='O' AND tgrelid='attachments'::regclass")).rows[0].n).toBe(1);
   }
   expect(after.map(r=>({version:r.version,checksum:r.checksum}))).toEqual(catalog.map(({version,checksum})=>({version,checksum})));
   for(const row of before)expect(after.find(r=>r.version===row.version)).toEqual(row);
   if(history.length)expect((await client.query('SELECT display_name FROM app_users WHERE id=$1',[sentinel])).rows[0].display_name).toBe('TEST migration retained business identity');
   expect((await client.query("SELECT count(*)::int n FROM sourcing_contract_template_versions WHERE template_version=4")).rows[0].n).toBe(1);
   expect(run('verify-current').count).toBe(catalog.length);
   expect(JSON.parse(execFileSync(process.execPath,['scripts/deploy/verify-database-readiness.mjs',manifest],{env,encoding:'utf8'})).status).toBe('ready');
   // Drift and unknown rows must stop before any further migration can run.
   await client.query('UPDATE schema_migrations SET checksum=$1 WHERE version=$2',['0'.repeat(64),catalog[0]!.version]);
   await expect(migrate(scoped.toString())).rejects.toThrow('checksum drift');
   await client.query('UPDATE schema_migrations SET checksum=$1 WHERE version=$2',[catalog[0]!.checksum,catalog[0]!.version]);
   await client.query("INSERT INTO schema_migrations(version,checksum) VALUES('9999_unknown_test',$1)",['f'.repeat(64)]);
   await expect(migrate(scoped.toString())).rejects.toThrow('absent from Head');
  }finally{await client.end();await dropOwnedPostgresSchema(admin,schema);await admin.end();}
 };
 it.each(lanes)('upgrades %s preserving identities, checksums, timestamps and business rows',async lane=>upgrade(lane),120000);
 it('upgrades installed-240 preserving identities, checksums, timestamps and business rows',async()=>{
  await upgrade('installed-240',async tx=>{
   const grants=await tx.query(`SELECT role_code FROM role_capabilities JOIN capability_catalog USING(capability)
     WHERE capability='qc-production-progress'`);
   expect(grants.rows).toEqual([{role_code:'quality_control'}]);
   const policies=await tx.query(`SELECT node_key,version,label,sla_seconds,warning_ratio::float8 AS warning_ratio
     FROM digital_production_deadline_policies WHERE node_key IN ('development_material_supply','bulk_cutting_external')
     ORDER BY node_key,version`);
   expect(policies.rows).toEqual([
    {node_key:'bulk_cutting_external',version:1,label:'外厂整款开裁',sla_seconds:null,warning_ratio:0.8},
    {node_key:'development_material_supply',version:1,label:'开发缺料补齐',sla_seconds:null,warning_ratio:0.8},
    {node_key:'development_material_supply',version:2,label:'开发资料补正 / 补料',sla_seconds:null,warning_ratio:0.8},
   ]);
  });
 },120000);
});

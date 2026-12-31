import pg from 'pg';
import { pendingPlans } from './maintenance-plan-coverage.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { discoverValidatedMigrations } from '../migration-lib.mjs';
import { assertAppliedMigrationHistory } from '../migration-history-policy.mjs';

const [source] = process.argv.slice(2);
const expected = JSON.parse(readFileSync(`${source}/apps/api/src/platform/migration-manifest.json`, 'utf8')).migrations;
// Check the complete proposed payload with the installed tool, before maintenance.
const dir = `${source}/apps/api/migrations`;
const files = readdirSync(dir, {withFileTypes:true}).filter(entry => /[.]sql$/i.test(entry.name));
const names = new Set(expected.map(row => row.version+'.sql'));
if (names.size !== expected.length || files.length !== names.size ||
    files.some(entry => !entry.isFile() || !names.has(entry.name))) {
  throw Error('MIGRATION_FILE_SET_MISMATCH: running service untouched');
}
process.env.DX_REWORK_MIGRATIONS_DIR = dir;
process.env.DX_REWORK_MIGRATION_MANIFEST = `${source}/apps/api/src/platform/migration-manifest.json`;
await discoverValidatedMigrations();
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
await client.connect();
try {
  await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s'");
  const history = (await client.query('SELECT version,btrim(checksum) checksum FROM schema_migrations ORDER BY version')).rows;
  assertAppliedMigrationHistory(history, expected);
  const applied = new Set(history.map(row => row.version));
  const pending = expected.filter(row => !applied.has(row.version));
  const created = new Set();
  for (const plan of pendingPlans(pending, source)) {
    const sql = readFileSync(`${source}/apps/api/migrations/${plan.version}.sql`);
    if (createHash('sha256').update(sql).digest('hex') !== plan.checksum) throw Error('Migration plan fingerprint drift');
    const missing = new Set();
    for (const table of plan.tables) {
      const result = await client.query('SELECT pg_has_role(current_user,relowner,\'USAGE\') owns FROM pg_class WHERE oid=to_regclass($1)', [table]);
      if (!result.rowCount && created.has(table)) {
        missing.add(table);
        continue;
      }
      if (result.rows[0]?.owns !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: ${table}; running service untouched`);
    }
    for (const table of plan.triggerTables ?? []) {
      if (missing.has(table)) continue;
      const result = await client.query("SELECT has_table_privilege(current_user,$1,'TRIGGER') allowed", [table]);
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: table ${table} TRIGGER; running service untouched`);
    }
    if (plan.schema) {
      const result = await client.query("SELECT current_schema()=$1 AND has_schema_privilege(current_user,$1,'USAGE') AND has_schema_privilege(current_user,$1,'CREATE') allowed", [plan.schema]);
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: schema ${plan.schema} USAGE/CREATE/current_schema; running service untouched`);
    }
    for (const routine of plan.functions ?? []) {
      const result = await client.query("SELECT pg_has_role(current_user,proowner,'USAGE') allowed FROM pg_proc WHERE oid=to_regprocedure($1)", [routine]);
      // A 0240 upgrade creates PO and transfer routines earlier in this same
      // maintenance window. Existing routines always require current ownership.
      if (!result.rowCount && created.has(routine)) continue;
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: function ${routine} owner; running service untouched`);
    }
    for (const language of plan.languages ?? []) {
      const result = await client.query("SELECT has_language_privilege(current_user,$1,'USAGE') allowed", [language]);
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: language ${language} USAGE; running service untouched`);
    }
    if (plan.version === '0241_release_recovery_structure' && plan.schema === 'public'
      && plan.checksum === '8837ae8b1792f1016788cf6f3188c22e8b9f671a17e09be578d568b252ceda23') {
      created.add('public.sourcing_factory_remaining_lines(uuid,uuid)');
      created.add('public.rework_original_quantity_bound(uuid)');
      created.add('public.garment_rework_has_original_report(uuid)');
      created.add('public.guard_original_garment_quality_rework()');
      created.add('public.sourcing_production_factory_transfer_lines');
      created.add('public.sourcing_production_factory_orders');
      created.add('public.original_garment_qc_problem_quantity(uuid,uuid,boolean)');
      created.add('public.guard_sourcing_factory_transfer_line()');
      created.add('public.digital_production_po_lines');
      created.add('public.digital_po_date_changes');
      created.add('public.guard_digital_po_date_change()');
      created.add('public.guard_digital_po_date_commit()');
      created.add('public.guard_digital_po_date_effective()');
      // Only the pinned pending creator can satisfy a missing object. Objects
      // already present on the original site still require real ownership.
      created.add('public.digital_merchandiser_todo_transfer(rework_todos,rework_todos)');
      created.add('public.sourcing_contract_return_business_state(uuid)');
      created.add('public.auxiliary_catalog_items');
      created.add('public.auxiliary_catalog_versions');
      created.add('public.digital_budget_documents');
      created.add('public.digital_budget_versions');
      created.add('public.digital_budget_preparations');
      created.add('public.digital_budget_attachment_bindings');
      created.add('public.digital_budget_image_copies');
      created.add('public.digital_budget_quote_conversions');
      created.add('public.guard_customer_quotation_budget_publication()');
    }
    if (plan.version === '0245_warehouse_receipt_dispatch' && plan.schema === 'public'
      && plan.checksum === '40f444de3a15cf79fc97a60a64f547b186949a00fa77fd24ad0ddfe2211c6090') {
      created.add('public.guard_warehouse_transfer_correction()');
    }
    if (plan.version === '0249_sourcing_settlement_schedule' && plan.schema === 'public'
      && plan.checksum === 'e4681624ca8583c8f64ab81ae30ce084940843b15079dd4ae6d844706df08db6') {
      created.add('public.sourcing_execution_settlements(uuid)');
    }
    if (plan.version === '0255_cost_handoff' && plan.schema === 'public'
      && plan.checksum === 'f7806c108a80c08909d6e510ae3b7143dfa4cd42c57b2283eaa933b40bf366f0') {
      created.add('public.digital_cost_history');
    }
  }
  process.stdout.write(JSON.stringify({ pending: pending.map(row => row.version), onlineAllowed: pending.length === 0, strategy: 'quiesce-backup-transactional-ddl' }) + '\n');
} finally { await client.query('ROLLBACK'); await client.end(); }

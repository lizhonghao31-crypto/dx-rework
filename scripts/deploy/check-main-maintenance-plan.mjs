import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertAppliedMigrationHistory } from '../migration-history-policy.mjs';
import plans from './main-maintenance-plans.json' with { type: 'json' };

// Only a literal, owner-preserving CREATE from an earlier verified migration is
// evidence for a not-yet-existing trigger function. Ignore comments and literal
// bodies so text embedded in a different statement cannot establish ownership.
const statementCode = sql => sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|(\$(?:[a-z_][a-z_0-9]*)?\$)[\s\S]*?\1/gi, ' ');
const changesOwnershipContext = sql => /\bSET\s+(?:(?:LOCAL|SESSION)\s+)?(?:ROLE|SESSION\s+AUTHORIZATION|SEARCH_PATH)\b|\bOWNER\s+TO\b/i.test(sql);
function ownsEarlierTriggerFunction(plan, routine, earlierPendingSql) {
  const producer = plan.functionsCreatedEarlier?.[routine];
  const earlier = earlierPendingSql.get(producer);
  const name = /^public\.([a-z_][a-z_0-9]*)\(\)$/.exec(routine)?.[1];
  if (!name || earlier?.schema !== 'public' || !earlier.languages?.includes('plpgsql')) return false;
  const create = new RegExp(`(?:^|;)\\s*CREATE\\s+FUNCTION\\s+(?:public\\.)?${name}\\(\\)\\s+RETURNS\\s+trigger\\s+LANGUAGE\\s+plpgsql\\s+AS\\s*;`, 'i');
  const producerCode = statementCode(earlier.sql);
  if (!create.test(producerCode)) return false;
  const changesFunction = new RegExp(`(?:^|;)\\s*(?:CREATE(?:\\s+OR\\s+REPLACE)?|ALTER|DROP)\\s+(?:FUNCTION|ROUTINE)\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?${name}\\s*\\(|(?:^|;)\\s*(?:ALTER|DROP)\\s+SCHEMA\\s+(?:IF\\s+EXISTS\\s+)?public\\b`, 'i');
  for (const [version, entry] of earlierPendingSql) {
    if (version < producer) continue;
    const code = version === producer ? producerCode.replace(create, ';') : statementCode(entry.sql);
    if (changesOwnershipContext(entry.sql) || changesFunction.test(code)) return false;
  }
  return true;
}

const [source] = process.argv.slice(2);
const expected = JSON.parse(readFileSync(`${source}/apps/api/src/platform/migration-manifest.json`, 'utf8')).migrations;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
await client.connect();
try {
  await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s'");
  const history = (await client.query('SELECT version,btrim(checksum) checksum FROM schema_migrations ORDER BY version')).rows;
  assertAppliedMigrationHistory(history, expected);
  const applied = new Set(history.map(row => row.version));
  const pending = expected.filter(row => !applied.has(row.version));
  const earlierPendingSql = new Map();
  function tableCreatedInEarlierPlan(plan,table) {
    const created=earlierPendingSql.get(plan.tablesCreatedEarlier?.[table]);
    const name=/^public\.[a-z_][a-z0-9_]*$/.test(table)?table.slice(7):null;
    return Boolean(name&&created?.schema==='public'&&
      new RegExp(`^CREATE TABLE (?:public\\.)?${name}[ \t]*\\(`,'m').test(created.sql)&&
      !/\bSET\s+(?:LOCAL\s+|SESSION\s+)?(?:ROLE|SESSION\s+AUTHORIZATION|SEARCH_PATH)\b/i.test(created.sql)&&
      !/\bOWNER\s+TO\b/i.test(created.sql));
  }
  for (const row of pending) {
    const plan = plans.find(plan => plan.version === row.version && plan.checksum === row.checksum);
    if (!plan) throw Error(`MIGRATION_PLAN_REQUIRED: ${row.version}; running service untouched`);
    const sql = readFileSync(`${source}/apps/api/migrations/${row.version}.sql`);
    if (createHash('sha256').update(sql).digest('hex') !== plan.checksum) throw Error('Migration plan fingerprint drift');
    for (const table of plan.tables) {
      const result = await client.query('SELECT pg_has_role(current_user,relowner,\'USAGE\') owns FROM pg_class WHERE oid=to_regclass($1)', [table]);
      if (result.rows[0]?.owns === true) continue;
      // Existing objects still require ownership. New objects must come from
      // an exact earlier pending plan validated under this same migrator.
      if (!result.rowCount && tableCreatedInEarlierPlan(plan,table)) continue;
      throw Error(`MIGRATION_PERMISSION_REQUIRED: ${table}; running service untouched`);
    }
    for (const table of plan.triggerTables ?? []) {
      const result = await client.query("SELECT to_regclass($1) IS NOT NULL relation_exists, has_table_privilege(current_user,to_regclass($1),'TRIGGER') allowed", [table]);
      if (result.rows[0]?.relation_exists === false && tableCreatedInEarlierPlan(plan,table)) continue;
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: table ${table} TRIGGER; running service untouched`);
    }
    if (plan.schema) {
      const result = await client.query("SELECT current_schema()=$1 AND has_schema_privilege(current_user,$1,'USAGE') AND has_schema_privilege(current_user,$1,'CREATE') allowed", [plan.schema]);
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: schema ${plan.schema} USAGE/CREATE/current_schema; running service untouched`);
    }
    for (const routine of plan.functions ?? []) {
      const result = await client.query("SELECT pg_has_role(current_user,proowner,'USAGE') allowed FROM pg_proc WHERE oid=to_regprocedure($1)", [routine]);
      if (result.rows[0]?.allowed === true) continue;
      if (!result.rows.length && ownsEarlierTriggerFunction(plan, routine, earlierPendingSql)) continue;
      throw Error(`MIGRATION_PERMISSION_REQUIRED: function ${routine} owner; running service untouched`);
    }
    for (const language of plan.languages ?? []) {
      const result = await client.query("SELECT has_language_privilege(current_user,$1,'USAGE') allowed", [language]);
      if (result.rows[0]?.allowed !== true) throw Error(`MIGRATION_PERMISSION_REQUIRED: language ${language} USAGE; running service untouched`);
    }
    earlierPendingSql.set(row.version, {schema:plan.schema,languages:plan.languages,sql:sql.toString('utf8')});
  }
  process.stdout.write(JSON.stringify({ pending: pending.map(row => row.version), onlineAllowed: pending.length === 0, strategy: 'quiesce-backup-transactional-ddl' }) + '\n');
} finally { await client.query('ROLLBACK'); await client.end(); }

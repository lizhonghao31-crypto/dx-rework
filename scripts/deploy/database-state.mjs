#!/usr/bin/env node
import fs from "node:fs";
import { createHash } from "node:crypto";
import pg from "pg";

const { Client } = pg;
const [command, manifestPath, ledger, database] = process.argv.slice(2);
if (!new Set(["export-history", "verify-prefix", "verify-current", "print-current", "fingerprint", "verify-hotfix", "hotfix-fingerprint"]).has(command)) {
  throw new Error("usage: database-state.mjs export-history|verify-prefix|verify-current|print-current|fingerprint [manifest], or hotfix-fingerprint, or verify-hotfix MANIFEST LEDGER DATABASE");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const hotfix = command === "verify-hotfix" || command === "hotfix-fingerprint";
const client = new Client({ connectionString: process.env.DATABASE_URL, ...(hotfix ? { connectionTimeoutMillis: 5000 } : {}) });

async function readHotfixIdentity() {
  const { rows: [identity] } = await client.query(`
    SELECT current_database() AS name, current_user AS role,
      host(inet_server_addr()) AS address, inet_server_port() AS port,
      d.oid::text AS oid, current_setting('server_version_num') AS server,
      r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication AS elevated
    FROM pg_database d JOIN pg_roles r ON r.rolname=current_user
    WHERE d.datname=current_database()
  `);
  if (!identity || identity.elevated) throw new Error("restricted application database role required");
  const { name, role, address, port, oid, server } = identity;
  return digest(JSON.stringify([name, role, address, port, oid, server]));
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function verifyHistory(rows, requireComplete) {
  if (!manifestPath) throw new Error("manifest path is required");
  const expected = JSON.parse(fs.readFileSync(manifestPath, "utf8")).migrations;
  if (!Array.isArray(expected)) throw new Error("invalid migration manifest");
  if (rows.length > expected.length) throw new Error("database history exceeds target manifest");
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].version !== expected[i]?.version || rows[i].checksum !== expected[i]?.checksum) {
      throw new Error(`migration history diverged at ${i + 1}`);
    }
  }
  if (requireComplete && rows.length !== expected.length) throw new Error(`database is not current: ${rows.length}/${expected.length}`);
}

async function readHotfixState() {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s'");
  try {
    const identity = await readHotfixIdentity();
    const { rows } = await client.query('SELECT version, btrim(checksum) AS checksum FROM schema_migrations ORDER BY version COLLATE "C"');
    const actualLedger = digest(rows.map(({ version, checksum }) => `${version}\t${checksum}\n`).join(""));
    if (command === "verify-hotfix") {
      if (identity !== database) throw new Error("approved database identity differs");
      verifyHistory(rows, true);
      if (actualLedger !== ledger) throw new Error("approved ledger fingerprint differs");
    }
    process.stdout.write(JSON.stringify({ status: "pass", mode: command, count: rows.length, database: identity, ledger: actualLedger }) + "\n");
  } finally {
    await client.query("ROLLBACK");
  }
}

try {
  await client.connect();
  if (hotfix) {
    await readHotfixState();
  } else if (command === "export-history") {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      const rows = (await client.query("SELECT version, trim(checksum) AS checksum FROM schema_migrations ORDER BY version")).rows;
      process.stdout.write(JSON.stringify({migrations: rows}) + "\n");
    } finally { await client.query("ROLLBACK"); }
  } else if (command === "fingerprint") {
    const r=await client.query("select inet_server_addr()::text as address, inet_server_port() as port, current_database() as database");
    const v=r.rows[0]; process.stdout.write(JSON.stringify({address:v.address,port:Number(v.port),database:v.database})+"\n");
  } else {
    let rows=[];
    try { rows=(await client.query("select version, trim(checksum) as checksum from schema_migrations order by version")).rows; }
    catch(e) { if(e.code!=="42P01")throw e; }
    const x=rows.at(-1)??null;
    if (command === "print-current") {
      process.stdout.write(JSON.stringify({count:rows.length,version:x?.version??null,checksum:x?.checksum??null})+"\n");
    } else {
      verifyHistory(rows, command === "verify-current");
      process.stdout.write(JSON.stringify({status:"pass",mode:command,count:rows.length,version:x?.version??null,checksum:x?.checksum??null})+"\n");
    }
  }
} catch (error) {
  if (!hotfix) throw error;
  // Database drivers may include connection details in failures.
  process.stderr.write("HOTFIX_DATABASE_REFUSED: expected restricted database, complete manifest and approved ledger required\n");
  process.exitCode = 1;
} finally {
  await client.end();
}

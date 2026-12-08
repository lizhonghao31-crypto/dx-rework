import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertTestDatabaseTarget } from "../../scripts/test-database-safety.mjs";
import { createOwnedPostgresSchema, ownedPostgresSchema, releaseOwnedPostgresSchema } from "../helpers/owned-postgres-schema.js";

const testUrl = process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL;
const withPostgres = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const corp = "m2b-isolated";
const sessionSecret = randomBytes(32).toString("hex");
const acceptanceSecret = randomBytes(32).toString("hex");
const root = randomUUID();
const candidate = randomUUID();
const retainedClerk = randomUUID();
const prefix = "/digital-production/sources/numbered-drafts";

async function loopbackPort() {
  const reservation = createServer();
  await new Promise<void>((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const address = reservation.address();
  if (!address || typeof address === "string") throw new Error("loopback port not found");
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  return address.port;
}

async function settled(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(8_000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
    throw new Error("isolated API failed graceful shutdown");
  }
}

withPostgres("M2B normal startup and isolated role boundary", () => {
  if (!testUrl) throw new Error("M2B requires the canonical marked Acceptance-clock test database");
  const schema = ownedPostgresSchema("m2b_first_development", "acceptance-clock");
  const scopedUrl = new URL(testUrl!);
  scopedUrl.searchParams.set("options", "-c search_path=" + schema);
  const admin = new pg.Pool({ connectionString: testUrl });
  const db = new pg.Pool({ connectionString: scopedUrl.href });
  let schemaCreated = false;
  const tokens = new Map<string, string>();

  async function user(id: string, alias: string, roles: string[]) {
    await db.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)", [id, alias]);
    await db.query(`INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at)
       VALUES($1,$2,'dingtalk',$3,$4,$5,true,true,CURRENT_TIMESTAMP)`, [randomUUID(), id, corp, "uat-" + alias, "uat-union-" + alias]);
    for (const role of roles) {
      await db.query("INSERT INTO user_role_assignments(assignment_id,user_id,role_code,granted_by,grant_reason) VALUES($1,$2,$3,$4,'M2B synthetic fixture')",
        [randomUUID(), id, role, root]);
    }
    const token = randomBytes(32).toString("hex");
    tokens.set(id, token);
    await db.query("INSERT INTO auth_sessions(id,token_hash,user_id,expires_at) VALUES($1,$2,$3,CURRENT_TIMESTAMP+interval '30 minutes')",
      [randomUUID(), createHmac("sha256", sessionSecret).update(token).digest("hex"), id]);
  }

  beforeAll(async () => {
    expect(["127.0.0.1", "localhost"]).toContain(scopedUrl.hostname);
    const identity = await assertTestDatabaseTarget(testUrl, admin);
    expect(["127.0.0.1", "127.0.0.1/32", "::1", "::1/128"]).toContain(identity.address);
    await createOwnedPostgresSchema(admin, schema);
    schemaCreated = true;
    await db.query("CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    const manifest = JSON.parse(await readFile(new URL("../../apps/api/src/platform/migration-manifest.json", import.meta.url), "utf8")) as { migrations: Array<{ version: string; checksum: string }> };
    for (const entry of manifest.migrations) {
      await db.query(await readFile(new URL("../../apps/api/migrations/" + entry.version + ".sql", import.meta.url), "utf8"));
      await db.query("INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)", [entry.version, entry.checksum]);
    }
    await user(root, "root", ["owner_group"]);
    await db.query("INSERT INTO owner_bootstrap_consumptions(singleton,user_id,provider_user_id,corp_id) VALUES(true,$1,'uat-root',$2)", [root, corp]);
    await user(candidate, "m2b-test-candidate", ["sample_designer"]);
    await user(retainedClerk, "m2b-retained-clerk", ["development_clerk"]);
  });

  afterAll(async () => {
    await db.end();
    if (schemaCreated) await releaseOwnedPostgresSchema(admin, schema);
    await admin.end();
  });

  async function withApi(mode: "accepting" | "stopped" | undefined, run: (origin: string) => Promise<void>) {
    const port = await loopbackPort();
    const origin = "http://127.0.0.1:" + port;
    const child = spawn(process.execPath, ["--import", "tsx", "apps/api/src/server.ts"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(port),
        DATABASE_URL: scopedUrl.href, ROOT_DINGTALK_USER_ID: "uat-root", SESSION_SECRET: sessionSecret,
        ACCEPTANCE_LAB_ENABLED: "true", ACCEPTANCE_LAB_SECRET: acceptanceSecret,
        DINGTALK_CORP_ID: corp, DINGTALK_H5_APP_KEY: "isolated", DINGTALK_H5_APP_SECRET: "isolated",
        DINGTALK_WEB_CLIENT_ID: "isolated", DINGTALK_WEB_CLIENT_SECRET: "isolated",
        DINGTALK_QR_REDIRECT_URI: origin + "/auth/qr/callback", LOG_LEVEL: "warn",
        ...(mode ? { FIRST_DEVELOPMENT_PILOT_MODE: mode } : {}),
      },
    });
    const failures: string[] = [];
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", (part: Buffer) => {
      if (failures.length < 20) failures.push(String(part));
    });
    try {
      let ready = false;
      for (let count = 0; count < 180 && child.exitCode === null; count++) {
        const live = await fetch(origin + "/health/live", { signal: AbortSignal.timeout(400) }).catch(() => undefined);
        if (live?.ok) { ready = true; break; }
        await delay(100);
      }
      if (!ready) {
        const scrubbed = failures.join("").replaceAll(scopedUrl.href, "[test database]").replaceAll(sessionSecret, "[test session secret]").replaceAll(acceptanceSecret, "[test lab secret]");
        throw new Error("isolated normal API did not start: " + scrubbed.slice(-2400));
      }
      await run(origin);
    } finally { await settled(child); }
  }

  function request(origin: string, id: string, path: string, body?: unknown, idempotencyKey?: string) {
    return fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie: "dx_rework_session=" + tokens.get(id), origin, ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(3_000),
    });
  }

  it("default off hides the pilot role and rejects both supported grant entries without removing an existing assignment", async () => {
    await withApi(undefined, async origin => {
      const roles = await request(origin, root, "/access/roles");
      expect(roles.status).toBe(200);
      expect.soft(await roles.json()).not.toEqual(expect.arrayContaining([expect.objectContaining({ roleCode: "development_clerk" })]));
      expect((await request(origin, candidate, prefix)).status).toBe(404);
      const legacy = await request(origin, retainedClerk, "/access/me");
      expect(legacy.status).toBe(200);
      expect((await legacy.json()).businessRoles).toContain("development_clerk");
      const grant = { roleCode: "development_clerk", reason: "M2B synthetic permission regression" };
      expect.soft((await request(origin, root, "/access/role-assignments", { userId: candidate, ...grant })).status).toBe(403);
      expect.soft((await request(origin, root, "/employee-access/employees/" + candidate + "/roles", grant)).status).toBe(403);
    });
  });

  it("normal startup in accepting and stopped modes mounts the scoped API, not the test composition", async () => {
    for (const mode of ["accepting", "stopped"] as const) {
      await withApi(mode, async origin => {
        const response = await request(origin, candidate, "/digital-production/pilot-state");
        expect.soft(response.status).toBe(200);
        if (response.ok) expect(await response.json()).toEqual({ mode });
      });
    }
  });

  it("keeps legacy role assignments through real directory sync and rejects PLT on the old generic upload", async () => {
    await withApi(undefined, async origin => {
      const readRoles = async () => (await db.query("SELECT user_id,role_code,revoked_at FROM user_role_assignments ORDER BY user_id,role_code")).rows;
      const existing = await readRoles();
      expect((await request(origin, root, "/employee-access/directory/sync", {})).status).toBe(200);
      expect(await readRoles()).toEqual(existing);
      const genericUpload = await request(origin, candidate, "/tools/attachments/upload-intents", {
        filename: "sample.plt", mimeType: "application/octet-stream", sizeBytes: 8, sha256: "a".repeat(64),
      });
      expect(genericUpload.status).toBe(400);
      expect((await db.query("SELECT count(*)::int total FROM attachments")).rows[0].total).toBe(0);
    });
  });

  it("does not mistake an unnumbered draft for an accepted case when intake stops", async () => {
    const draft = {
      developmentType: "头版", temporaryStyleNo: "NATIVE-M2B-SYNTHETIC",
      numbering: { kind: "development", customerCode: null, productGroup: "男装", salesYear: 2027, salesSeries: "P02" },
    };
    let prepared: { sourceId: string; orderNumber: string | null } | undefined;
    await withApi("accepting", async origin => {
      const response = await request(origin, candidate, prefix, draft, "m2b-acceptance-draft");
      expect(response.status).toBe(200);
      prepared = await response.json();
      expect(prepared).toMatchObject({ sourceId: expect.any(String), orderNumber: null });
    });
    await withApi("stopped", async origin => {
      expect((await request(origin, candidate, prefix, draft, "m2b-stop-new-draft")).status).toBe(409);
      const receipt = await request(origin, candidate, prefix, draft, "m2b-acceptance-draft");
      expect(receipt.status).toBe(200);
      expect(await receipt.json()).toEqual(prepared);
      const staff = await request(origin, retainedClerk, "/access/me");
      expect(staff.status).toBe(200);
      expect((await staff.json()).businessRoles).toContain("development_clerk");
    });
    expect((await db.query("SELECT count(*)::int total FROM digital_production_tasks")).rows[0].total).toBe(0);
    expect((await db.query("SELECT count(*)::int total FROM digital_order_number_claims")).rows[0].total).toBe(0);
  });
});

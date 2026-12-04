import { ownedPostgresSchema, createOwnedPostgresSchema, releaseOwnedPostgresSchema } from "../helpers/owned-postgres-schema.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { loadConfig } from "@dx-rework/config";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RootAuthority } from "../../apps/api/src/access/root-authority.js";
import { AccessMasterDataService } from "../../apps/api/src/access/service.js";
import { buildApp } from "../../apps/api/src/app.js";
import { mintAcceptanceControlCode } from "../../apps/api/src/auth/acceptance-control.js";
import {
  AcceptanceDingTalkProvider,
  mintAcceptanceLoginCode,
} from "../../apps/api/src/auth/acceptance-provider.js";
import { PostgresAuthStore } from "../../apps/api/src/auth/postgres-store.js";
import { AuthService } from "../../apps/api/src/auth/service.js";
import { ReceivingService } from "../../apps/api/src/receiving/receiving-service.js";
import { WorkReportingService } from "../../apps/api/src/rework/work-reporting-service.js";
import { AttachmentService } from "../../apps/api/src/tools/attachments.js";
import { ExportJobService } from "../../apps/api/src/tools/exports.js";
import type { ObjectStorage } from "../../apps/api/src/tools/storage.js";

const { Pool } = pg;
const databaseUrl = process.env.TEST_DATABASE_URL;
const inertDatabaseUrl = databaseUrl ?? "postgresql://acceptance:acceptance@127.0.0.1:1/acceptance_skip";
const runWithPostgres = databaseUrl ? describe : describe.skip;
type Manifest = { migrations: Array<{ version: string; checksum: string }> };

runWithPostgres("acceptance role sessions", () => {
  const schema = ownedPostgresSchema("acceptance_roles");
  const admin = new Pool({ connectionString: inertDatabaseUrl });
  const database = new Pool({
    connectionString: inertDatabaseUrl,
    options: `-c search_path=${schema}`,
  });
  const corpId = "corp-acceptance";
  const acceptanceSecret = "acceptance-role-session-secret-with-more-than-32-characters";
  const sessionSecret = "acceptance-session-secret-with-more-than-32-characters";
  const ids = {
    root: randomUUID(),
    worker: randomUUID(),
    financeDirector: randomUUID(),
    factoryPayables: randomUUID(),
    warehouse: randomUUID(),
  };

  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: inertDatabaseUrl,
    DINGTALK_CORP_ID: corpId,
    DINGTALK_H5_APP_KEY: "acceptance-disabled",
    DINGTALK_H5_APP_SECRET: "acceptance-disabled",
    DINGTALK_WEB_CLIENT_ID: "acceptance-disabled",
    DINGTALK_WEB_CLIENT_SECRET: "acceptance-disabled",
    DINGTALK_QR_REDIRECT_URI: "https://acceptance.invalid/auth/qr/callback",
    SESSION_SECRET: sessionSecret,
    ROOT_DINGTALK_USER_ID: "uat-root",
    ACCEPTANCE_LAB_ENABLED: "true",
    ACCEPTANCE_LAB_SECRET: acceptanceSecret,
  });

  const rootAuthority = new RootAuthority(database, corpId, "uat-root");
  const store = new PostgresAuthStore(database, corpId, "uat-root");
  const provider = new AcceptanceDingTalkProvider(database, corpId, acceptanceSecret);
  const auth = new AuthService(provider, store, corpId, 60 * 60_000, sessionSecret);
  const access = new AccessMasterDataService(database, corpId);
  // Only the isolated fixture accepts a legacy style receipt; production keeps its cutting-order guard.
  const receiving = new ReceivingService(database, undefined, undefined, undefined, { allowLegacyStyleInput: true });
  const attachmentGrants: string[] = [];
  const storage = { createDownloadGrant: async (key: string) => {
    attachmentGrants.push(key);
    return { downloadUrl: "https://example.invalid/receiving-evidence", expiresAt: new Date(Date.now() + 60000).toISOString() };
  } } as unknown as ObjectStorage;
  const attachments = new AttachmentService(database, storage, { prefix: "test", maxUploadBytes: 10000, ttlSeconds: 60 });
  const app = buildApp({
    config,
    checkDatabase: async () => undefined,
    getAppliedSchemaHistory: async () => null,
    auth,
    access: {
      authenticate: (token) => auth.authenticate(token),
      service: access,
      root: rootAuthority,
    },
    receiving: { authenticate: token => auth.authenticate(token), service: receiving, root: rootAuthority },
    workReporting: { authenticate: token => auth.authenticate(token), service: new WorkReportingService(database), root: rootAuthority },
    tools: {
      authenticate: token => auth.authenticate(token), attachments, exports: new ExportJobService(database),
      isRootUser: id => rootAuthority.isRootUser(id),
      canDownloadBoundAttachment: (actor, binding) => receiving.canDownloadBoundAttachment(actor, binding),
    },
  });

  const seedUser = async (userId: string, alias: string, displayName: string, roleCode: string) => {
    await database.query(
      "INSERT INTO app_users(id,display_name,enabled,manual_access_disabled) VALUES($1,$2,true,false)",
      [userId, displayName],
    );
    await database.query(
      `INSERT INTO identity_mappings(
         id,user_id,provider,corp_id,provider_user_id,union_id,
         active,employed,last_verified_at
       ) VALUES($1,$2,'dingtalk',$3,$4,$5,true,true,CURRENT_TIMESTAMP)`,
      [randomUUID(), userId, corpId, `uat-${alias}`, `uat-union-${alias}`],
    );
    await database.query(
      `INSERT INTO user_role_assignments(
         assignment_id,user_id,role_code,granted_by,grant_reason
       ) VALUES($1,$2,$3,$4,'隔离验收身份')`,
      [randomUUID(), userId, roleCode, ids.root],
    );
  };

  beforeAll(async () => {
    await createOwnedPostgresSchema(admin, schema);
    const manifest = JSON.parse(await readFile(
      new URL("../../apps/api/src/platform/migration-manifest.json", import.meta.url),
      "utf8",
    )) as Manifest;
    await database.query(`
      CREATE TABLE schema_migrations (
        version text PRIMARY KEY,
        checksum char(64) NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    for (const migration of manifest.migrations) {
      await database.query(await readFile(
        new URL(`../../apps/api/migrations/${migration.version}.sql`, import.meta.url),
        "utf8",
      ));
      await database.query(
        "INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)",
        [migration.version, migration.checksum],
      );
    }

    await seedUser(ids.root, "root", "[UAT] Root", "owner_group");
    await seedUser(ids.worker, "worker-a", "[UAT] 工人甲", "worker");
    await seedUser(ids.financeDirector, "finance-director", "[UAT] 财务总监", "finance_director");
    await seedUser(ids.factoryPayables, "factory-payables", "[UAT] 加工厂应付会计", "factory_payables");
    await seedUser(ids.warehouse, "warehouse", "[UAT] 仓管", "warehouse_receiver");
    await database.query(
      `INSERT INTO owner_bootstrap_consumptions(singleton,user_id,provider_user_id,corp_id)
       VALUES(true,$1,'uat-root',$2)`,
      [ids.root, corpId],
    );
    await access.ensureOrganizationPolicy();
    await rootAuthority.assertConfigurationConsistency();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await database.end();
    await releaseOwnedPostgresSchema(admin, schema);
    await admin.end();
  });

  const login = async (alias: string) => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/mobile",
      payload: { code: mintAcceptanceLoginCode(alias, acceptanceSecret) },
    });
    expect(response.statusCode).toBe(200);
    const header = response.headers["set-cookie"];
    const raw = Array.isArray(header) ? header[0] : header;
    expect(raw).toContain("dx_rework_session=");
    return raw!.split(";", 1)[0]!;
  };

  it("keeps the same worker session and original task entry through independent packing grants and revocation", async () => {
    const cookie = await login("worker-a");
    const bothTasks = async () => Promise.all(["worker", "tail_inspection"].map(async kind => {
      const response = await app.inject({ url: `/frontline/work-tasks?kind=${kind}`, headers: { cookie } });
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    }));
    const me = async () => (await app.inject({ url: "/auth/me", headers: { cookie } })).json().user;
    const before = await me();
    expect(before).toMatchObject({ id: ids.worker, businessRoles: ["worker"] });
    expect(before.capabilities).not.toContain("receiving:packing_manage");
    const tasksBefore = await bothTasks();
    const root = () => ({ actorId: ids.root, actorRoles: ["root_superuser"], authorizationCapability: "access:admin", requestId: randomUUID() });
    const assigned = await access.assignRole(root(), { userId: ids.worker, roleCode: "packing_worker", reason: "隔离测试兼岗" });
    try {
      const mixed = await me();
      expect(mixed).toMatchObject({ id: ids.worker, businessRoles: ["packing_worker", "worker"] });
      expect(new Set(mixed.capabilities)).toEqual(new Set([...before.capabilities, "receiving:packing_manage"]));
      expect(await bothTasks()).toEqual(tasksBefore);
      expect((await app.inject({ url: "/receiving/cutting-options", headers: { cookie } })).statusCode).toBe(403);
      expect((await app.inject({ url: "/receiving/board/export", headers: { cookie } })).statusCode).toBe(403);
    } finally {
      await access.revokeRole(root(), assigned.assignmentId, "隔离测试撤销兼岗");
    }
    expect(await me()).toMatchObject({ id: ids.worker, businessRoles: before.businessRoles, capabilities: before.capabilities });
    expect(await bothTasks()).toEqual(tasksBefore);
    const denied = await app.inject({ method: "POST", url: `/receiving/batches/${randomUUID()}/packing-revisions`,
      headers: { cookie, "idempotency-key": randomUUID() }, payload: { expectedVersion: 1, expectedPackingRevisionId: null, packingQuantity: 8 } });
    expect(denied.statusCode, denied.body).toBe(403);
  });

  it("reads receipt quantities, history and bound evidence in a real factory-payables session without receiving writes or export", async () => {
    const warehouseCookie = await login("warehouse");
    const imageId = randomUUID();
    await database.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
      VALUES($1,$2,'TEST-receipt.jpg','image/jpeg',100,$3,$4,'ready',CURRENT_TIMESTAMP)`,
    [imageId, `TEST-receiving/${imageId}`, "a".repeat(64), ids.warehouse]);
    const created = await app.inject({ method: "POST", url: "/receiving/receipts", headers: { cookie: warehouseCookie, "idempotency-key": randomUUID() },
      payload: { styleNo: "TEST-FACTORY-PAYABLES-READ", documentQuantity: 10, actualQuantity: 8, defectiveQuantity: 1, attachmentIds: [imageId] } });
    expect(created.statusCode, created.body).toBe(201);
    const cookie = await login("factory-payables");
    const me = (await app.inject({ url: "/auth/me", headers: { cookie } })).json();
    expect(me.user).toMatchObject({ id: ids.factoryPayables, isRoot: false, businessRoles: ["factory_payables"] });
    for (const capability of ["receiving:create", "receiving:correct", "receiving:packing_manage", "receiving:resolve_difference", "receiving:export"]) {
      expect(me.user.capabilities).not.toContain(capability);
    }
    const response = await app.inject({ url: "/receiving/board?q=TEST-FACTORY-PAYABLES-READ", headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    const row = response.json().rows[0];
    expect(row).toMatchObject({ styleNo: "TEST-FACTORY-PAYABLES-READ", cumulativeActualQuantity: 8, cumulativeGoodQuantity: 7, differenceQuantity: -2 });
    expect(row.receivingHistory).toHaveLength(1);
    expect(row.attachments).toEqual([expect.objectContaining({ attachmentId: imageId })]);
    const download = await app.inject({ url: `/tools/attachments/${imageId}/download?mode=preview`, headers: { cookie } });
    expect(download.statusCode, download.body).toBe(302);
    expect(attachmentGrants).toEqual([`TEST-receiving/${imageId}`]);
    expect((await app.inject({ url: `/tools/attachments/${randomUUID()}/download?mode=preview`, headers: { cookie } })).statusCode).toBe(404);
    for (const url of ["/receiving/board/export", "/receiving/cutting-options", "/receiving/repeat-options"]) {
      expect((await app.inject({ url, headers: { cookie } })).statusCode, url).toBe(403);
    }
    const before = (await database.query("SELECT count(*)::int count FROM receiving_receipts")).rows[0];
    for (const [method, url, payload] of [
      ["POST", "/receiving/receipts", { styleNo: "TEST-FORBIDDEN", documentQuantity: 1, actualQuantity: 1 }],
      ["POST", "/receiving/repeat-receipts", {}],
      ["POST", `/receiving/receipts/${row.receivingHistory[0].receiptId}/corrections`, {}],
      ["PATCH", `/receiving/batches/${row.receivingBatchId}`, {}],
      ["DELETE", `/receiving/batches/${row.receivingBatchId}`, {}],
      ["POST", `/receiving/batches/${row.receivingBatchId}/packing-revisions`, { expectedVersion: 1, packingQuantity: 8 }],
      ["POST", `/receiving/batches/${row.receivingBatchId}/difference-resolutions`, { expectedVersion: 1, differenceType: "receiving", result: "TEST" }],
    ] as const) {
      const denied = await app.inject({ method, url, payload, headers: { cookie, "idempotency-key": randomUUID() } });
      expect(denied.statusCode, `${url}: ${denied.body}`).toBe(403);
    }
    expect((await database.query("SELECT count(*)::int count FROM receiving_receipts")).rows[0]).toEqual(before);
    expect((await database.query("SELECT count(*)::int count FROM receiving_packing_revisions")).rows[0].count).toBe(0);
    expect((await database.query("SELECT count(*)::int count FROM receiving_difference_resolutions")).rows[0].count).toBe(0);
  });

  it("rechecks the same factory-payables cookie after its real role is revoked", async () => {
    const cookie = await login("factory-payables");
    expect((await app.inject({ url: "/receiving/board", headers: { cookie } })).statusCode).toBe(200);
    const assignment = (await database.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='factory_payables' AND revoked_at IS NULL", [ids.factoryPayables])).rows[0];
    await access.revokeRole({ actorId: ids.root, actorRoles: ["root_superuser"], authorizationCapability: "access:admin", authorizationCapabilities: ["access:admin"], requestId: randomUUID() }, assignment.assignment_id, "隔离回归撤销权限");
    // Existing role revocation invalidates the session itself, before any receiving read is attempted.
    expect((await app.inject({ url: "/receiving/board", headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
  });

  it("creates independent real sessions whose authorization is loaded from role assignments", async () => {
    const workerCookie = await login("worker-a");
    const financeCookie = await login("finance-director");

    const worker = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: workerCookie } });
    const finance = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: financeCookie } });

    expect(worker.json()).toMatchObject({
      status: "authorized",
      user: { id: ids.worker, isRoot: false, businessRoles: ["worker"] },
    });
    expect(finance.json()).toMatchObject({
      status: "authorized",
      user: { id: ids.financeDirector, isRoot: false, businessRoles: ["finance_director"] },
    });
    expect(worker.json().user.capabilities).not.toEqual(finance.json().user.capabilities);
  });

  it("never turns a selected business role into Root and keeps privileged routes protected", async () => {
    const workerCookie = await login("worker-a");
    const workerRoles = await app.inject({ method: "GET", url: "/access/roles", headers: { cookie: workerCookie } });
    expect(workerRoles.statusCode).toBe(403);

    const rootCookie = await login("root");
    const root = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: rootCookie } });
    expect(root.json()).toMatchObject({
      status: "authorized",
      user: { id: ids.root, isRoot: true, businessRoles: ["owner_group"] },
    });
    const rootRoles = await app.inject({ method: "GET", url: "/access/roles", headers: { cookie: rootCookie } });
    expect(rootRoles.statusCode).toBe(200);
  });

  it("rejects replay of the same signed login code through the real AuthService", async () => {
    const code = mintAcceptanceLoginCode("finance-director", acceptanceSecret);
    const first = await app.inject({ method: "POST", url: "/auth/mobile", payload: { code } });
    const replay = await app.inject({ method: "POST", url: "/auth/mobile", payload: { code } });
    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(401);
    expect(replay.json()).toMatchObject({ error: { code: "CODE_REPLAYED" } });
  });

  it("keeps controller authority independent while switching real business sessions", async () => {
    const code = mintAcceptanceControlCode(acceptanceSecret);
    const start = await app.inject({ method: "POST", url: "/acceptance/control/start", payload: { code } });
    expect(start.statusCode).toBe(200);
    const controlHeader = start.headers["set-cookie"];
    const controlRaw = Array.isArray(controlHeader) ? controlHeader[0] : controlHeader;
    const controlCookie = controlRaw!.split(";", 1)[0]!;
    expect(controlCookie).toContain("dx_acceptance_control=");

    const restartedAuth = new AuthService(
      new AcceptanceDingTalkProvider(database, corpId, acceptanceSecret),
      new PostgresAuthStore(database, corpId, "uat-root"),
      corpId,
      60 * 60_000,
      sessionSecret,
    );
    await expect(restartedAuth.beginAcceptanceControl(code)).rejects.toMatchObject({
      code: "ACCEPTANCE_CONTROL_INVALID",
    });

    const status = await app.inject({ method: "GET", url: "/acceptance/control/status", headers: { cookie: controlCookie } });
    expect(status.statusCode).toBe(200);
    expect(status.json().identities.map((identity: { alias: string }) => identity.alias)).toEqual(expect.arrayContaining(["root", "worker-a", "finance-director"]));

    const switchWorker = await app.inject({ method: "POST", url: "/acceptance/control/switch", headers: { cookie: controlCookie }, payload: { alias: "worker-a" } });
    expect(switchWorker.statusCode).toBe(200);
    const workerHeader = switchWorker.headers["set-cookie"];
    const workerRaw = Array.isArray(workerHeader) ? workerHeader[0] : workerHeader;
    const workerCookie = workerRaw!.split(";", 1)[0]!;
    const worker = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: workerCookie } });
    expect(worker.json()).toMatchObject({ user: { id: ids.worker, isRoot: false, businessRoles: ["worker"] } });
    expect((await app.inject({ method: "GET", url: "/access/roles", headers: { cookie: workerCookie } })).statusCode).toBe(403);

    const switchRoot = await app.inject({ method: "POST", url: "/acceptance/control/switch", headers: { cookie: controlCookie }, payload: { alias: "root" } });
    expect(switchRoot.statusCode).toBe(200);
    const rootHeader = switchRoot.headers["set-cookie"];
    const rootRaw = Array.isArray(rootHeader) ? rootHeader[0] : rootHeader;
    const rootCookie = rootRaw!.split(";", 1)[0]!;
    const root = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: rootCookie } });
    expect(root.json()).toMatchObject({ user: { id: ids.root, isRoot: true, businessRoles: ["owner_group"] } });
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: workerCookie } })).statusCode).toBe(401);

    const end = await app.inject({ method: "POST", url: "/acceptance/control/end", headers: { cookie: `${controlCookie}; ${rootCookie}` } });
    expect(end.statusCode).toBe(204);
    expect(end.headers["set-cookie"]).toEqual(expect.arrayContaining([
      expect.stringContaining("dx_acceptance_control=;"),
      expect.stringContaining("dx_rework_session=;"),
    ]));
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: rootCookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/acceptance/control/status", headers: { cookie: controlCookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/acceptance/control/start", payload: { code } })).statusCode).toBe(401);
  });
});

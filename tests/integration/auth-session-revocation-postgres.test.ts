import {vi as correctnessBudget} from 'vitest';
import {ownedPostgresSchema,createOwnedPostgresSchema,releaseOwnedPostgresSchema} from '../helpers/owned-postgres-schema.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
// Scoped to this heavy PG correctness file; global ordinary/performance defaults stay strict.
correctnessBudget.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAuthStore } from "../../apps/api/src/auth/postgres-store.js";
import { lockEnabledDirectoryAccount } from "../../apps/api/src/auth/directory-identity-lock.js";
import { DigitalProductionAccessPolicy } from "../../apps/api/src/production-platform/access-policy.js";
import { lockSecondaryCraftApprover, readSecondaryCraftRoot } from "../../apps/api/src/production-platform/secondary-craft-approval-authority.js";
import { businessAnchorFixture } from "../helpers/business-anchor-fixture.js";
import { bindFixtureCraftApprover } from "../helpers/secondary-craft-approval-fixture.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("atomic identity session revocation", () => {
  const schema = ownedPostgresSchema('auth_revoke');
  const admin = new pg.Pool({ connectionString: databaseUrl });
  const database = new pg.Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
  beforeAll(async () => {
    await createOwnedPostgresSchema(admin,schema);
    const manifest = JSON.parse(await readFile(new URL("../../apps/api/src/platform/migration-manifest.json", import.meta.url), "utf8")) as { migrations: { version: string; checksum: string }[] };
    await database.query("CREATE TABLE schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    for (const migration of manifest.migrations) {
      await database.query(await readFile(new URL(`../../apps/api/migrations/${migration.version}.sql`, import.meta.url), "utf8"));
      await database.query("INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)", [migration.version, migration.checksum]);
    }
  }, testExecutionConfig.correctnessTimeoutMs);
  afterAll(async () => { await database.end(); await releaseOwnedPostgresSchema(admin,schema); await admin.end(); });
  it("revokes every old token with missing membership and permits a new login after restoration", async () => {
    const store = new PostgresAuthStore(database, "corp", "root-fixture");
    const member = { corpId: "corp", userId: "root-fixture", unionId: "root-union", displayName: "fixture", active: true, employed: true };
    const user = await store.upsertIdentity(member);
    for (const tokenHash of ["old-one", "old-two"]) await store.createSession({ id: randomUUID(), tokenHash, userId: user.id, expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    await store.deactivateIdentity(user.id, new Date());
    await store.upsertIdentity(member);
    expect(await store.findSession("old-one", new Date())).toBeNull();
    expect(await store.findSession("old-two", new Date())).toBeNull();
    await store.createSession({ id: randomUUID(), tokenHash: "new-token", userId: user.id, expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    expect(await store.findSession("new-token", new Date())).toMatchObject({ userId: user.id });
  });
  it.each([{ active: false, employed: true }, { active: true, employed: false }])("revokes on directory upsert even when Root access remains enabled: %j", async (state) => {
    const providerId = randomUUID(); const store = new PostgresAuthStore(database, "corp", providerId);
    const member = { corpId: "corp", userId: providerId, unionId: providerId, displayName: "fixture", active: true, employed: true };
    const user = await store.upsertIdentity(member); const tokenHash = randomUUID();
    await store.createSession({ id: randomUUID(), tokenHash, userId: user.id, expiresAt: new Date(Date.now() + 60_000), revokedAt: null });
    await store.upsertIdentity({ ...member, ...state }); await store.upsertIdentity(member);
    expect(await store.findSession(tokenHash, new Date())).toBeNull();
    expect((await database.query("SELECT enabled FROM app_users WHERE id=$1", [user.id])).rows[0].enabled).toBe(true);
  });
  it("serializes signed identity refresh and an in-flight development role lock without a deadlock", async () => {
    const providerId = randomUUID();
    const store = new PostgresAuthStore(database, "corp", providerId);
    const member = { corpId: "corp", userId: providerId, unionId: providerId, displayName: "TEST concurrency identity", active: true, employed: true };
    const user = await store.upsertIdentity(member), roleId = randomUUID();
    await database.query(`INSERT INTO user_role_assignments(assignment_id,user_id,role_code,granted_by,grant_reason)
      VALUES($1,$2,'sample_designer',$2,'TEST original development role')`, [roleId,user.id]);
    const tokenHash = randomUUID();
    await store.createSession({id:randomUUID(),tokenHash,userId:user.id,expiresAt:new Date(Date.now()+60_000),revokedAt:null});

    const authorizing = await database.connect(), refreshing = await database.connect();
    let refresh: Promise<{id?:string;error?:string}> | undefined;
    try {
      await authorizing.query("BEGIN");
      await authorizing.query("SET LOCAL statement_timeout='12s'");
      await refreshing.query("BEGIN");
      await refreshing.query("SET LOCAL statement_timeout='12s'");
      const ownerPid = (await authorizing.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const refreshPid = (await refreshing.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      // Hold the account half of the existing role check. The refresh must wait
      // here without already holding the identity needed by the role check.
      await authorizing.query("SELECT id FROM app_users WHERE id=$1 FOR SHARE", [user.id]);
      refresh = (async()=>{
        try {
          const current = await store.upsertDirectoryIdentity(refreshing, {...member,displayName:"TEST currently verified"});
          await refreshing.query("COMMIT");
          return {id:current.id};
        } catch(error) {
          await refreshing.query("ROLLBACK");
          return {error:(error as {code?:string}).code ?? String(error)};
        }
      })();
      const deadline = Date.now()+5_000;
      let waitsForAccount = false;
      while (Date.now()<deadline) {
        const result = await database.query<{blocking:number[]}>("SELECT pg_blocking_pids($1) AS blocking", [refreshPid]);
        if (result.rows[0]?.blocking.includes(ownerPid)) { waitsForAccount=true; break; }
        await wait(15);
      }
      expect(waitsForAccount).toBe(true);
      expect(await new DigitalProductionAccessPolicy(authorizing).lockActiveRole(user.id,"sample_designer")).toBe(true);
      await authorizing.query("COMMIT");
      expect(await refresh).toEqual({id:user.id});
      expect(await store.findSession(tokenHash,new Date())).toMatchObject({userId:user.id,user:{displayName:"TEST currently verified"}});
    } finally {
      await authorizing.query("ROLLBACK");
      await refresh;
      await refreshing.query("ROLLBACK");
      authorizing.release();refreshing.release();
    }

    const alternateId = randomUUID();
    expect(await store.upsertIdentity({...member,userId:alternateId})).toMatchObject({id:user.id});
    expect((await database.query("SELECT id FROM identity_mappings WHERE user_id=$1 AND provider='dingtalk' AND corp_id='corp'",[user.id])).rows).toHaveLength(1);
    await store.deactivateIdentity(user.id,new Date());
    expect(await new DigitalProductionAccessPolicy(database).activeRole(user.id,"sample_designer")).toBe(false);
    expect(await store.findSession(tokenHash,new Date())).toBeNull();
  });
  it("serializes bound and Root secondary craft approvals with live identity refresh without weakening eligibility", async () => {
    const clockDatabaseUrl=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL;
    if(!clockDatabaseUrl)throw new Error('Original craft authority fixture requires the isolated Acceptance clock test database');
    const fixture = await businessAnchorFixture(clockDatabaseUrl);
    try {
      const {db,root}=fixture;
      const approver=await bindFixtureCraftApprover(fixture);
      const store=new PostgresAuthStore(db,'anchor-test','uat-root');
      const race=async(userId:string,authority:(db:Pick<pg.PoolClient,'query'>)=>Promise<string|null>)=>{
        const [authorizing,refreshing]=await Promise.all([db.connect(),db.connect()]);
        const acquired=Promise.withResolvers<void>(),proceed=Promise.withResolvers<void>();
        let approval:Promise<{id?:string|null;error?:string}>|undefined;
        let refresh:Promise<{id?:string;error?:string}>|undefined;
        try{
          await authorizing.query('BEGIN');await authorizing.query("SET LOCAL statement_timeout='12s'");
          await refreshing.query('BEGIN');await refreshing.query("SET LOCAL statement_timeout='12s'");
          const approvalPid=(await authorizing.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          const refreshPid=(await refreshing.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          const member=(await db.query(`SELECT i.provider_user_id,i.union_id,u.display_name FROM identity_mappings i
            JOIN app_users u ON u.id=i.user_id WHERE i.user_id=$1 AND i.corp_id='anchor-test'`,[userId])).rows[0];
          let paused=false;
          const query=async(text:string,values?:unknown[])=>{
            const result=await authorizing.query(text,values);
            // Pause immediately after the real authority takes its first row lock.
            if(!paused&&/FOR SHARE OF (?:identity|person)/.test(text)){
              paused=true;acquired.resolve();await proceed.promise;
            }
            return result;
          };
          approval=(async()=>{
            try{
              const id=await authority({query} as Pick<pg.PoolClient,'query'>);
              if(!paused)acquired.reject(new Error('The approved writer did not lock the exact account'));
              await authorizing.query('COMMIT');return {id};
            }catch(error){acquired.reject(error);await authorizing.query('ROLLBACK');return {error:(error as {code?:string}).code??String(error)};}
          })();
          await acquired.promise;
          refresh=(async()=>{
            try{
              const result=await store.upsertDirectoryIdentity(refreshing,{corpId:'anchor-test',userId:member.provider_user_id,
                unionId:member.union_id,displayName:member.display_name,active:true,employed:true});
              await refreshing.query('COMMIT');return {id:result.id};
            }catch(error){await refreshing.query('ROLLBACK');return {error:(error as {code?:string}).code??String(error)};}
          })();
          const deadline=Date.now()+5_000;
          let overlaps=false;
          while(Date.now()<deadline){
            const result=await db.query<{blocking:number[]}>('SELECT pg_blocking_pids($1) AS blocking',[refreshPid]);
            if(result.rows[0]?.blocking.includes(approvalPid)){overlaps=true;break;}
            await wait(15);
          }
          expect(overlaps).toBe(true);
          proceed.resolve();
          expect(await Promise.all([approval,refresh])).toEqual([{id:userId},{id:userId}]);
        }finally{
          proceed.resolve();await Promise.allSettled([approval,refresh]);
          await authorizing.query('ROLLBACK');await refreshing.query('ROLLBACK');
          authorizing.release();refreshing.release();
        }
      };
      await Promise.all([race(approver.actorId,lockSecondaryCraftApprover),race(root.actorId,db=>readSecondaryCraftRoot(db,true))]);
      const disabled=randomUUID();
      await db.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,'TEST disabled craft candidate',false)",[disabled]);
      expect(await lockEnabledDirectoryAccount(db,disabled)).toBe(false);
      await store.deactivateIdentity(approver.actorId,new Date());
      expect(await lockSecondaryCraftApprover(db)).toBeNull();
      expect(await readSecondaryCraftRoot(db)).toBe(root.actorId);
    } finally {await fixture.dispose();}
  });
});

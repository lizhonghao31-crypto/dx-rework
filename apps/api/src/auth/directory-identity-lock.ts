import type { Pool, PoolClient } from "pg";
import { AuthDeniedError } from "./service.js";

type DirectoryBinding = { id: string; user_id: string };

/** Approval writes share the account row before locking its organization identity. */
export async function lockEnabledDirectoryAccount(db: Pick<Pool | PoolClient, "query">, userId: string): Promise<boolean> {
  return (await db.query(
    `SELECT person.id FROM app_users person
     WHERE person.id=$1 AND person.enabled AND NOT person.manual_access_disabled
     FOR SHARE OF person`, [userId],
  )).rowCount === 1;
}

/** The same order as the production role check: account first, identity second. */
export async function lockDingTalkDirectoryIdentity(
  client: PoolClient, corpId: string, providerUserId: string, unionId: string | null = null,
): Promise<DirectoryBinding | undefined> {
  const lookup = [corpId, providerUserId, unionId];
  const account = (await client.query<DirectoryBinding>(
    `SELECT i.id,i.user_id FROM app_users u
     JOIN identity_mappings i ON i.user_id=u.id
     WHERE i.provider='dingtalk' AND i.corp_id=$1 AND (i.provider_user_id=$2 OR i.union_id=$3)
     ORDER BY u.id,i.id FOR NO KEY UPDATE OF u`,
    lookup,
  )).rows[0];
  if (!account) return undefined;

  // The lookup may have waited behind a concurrent writer. Recheck the
  // original binding under the identity lock before any update or audit.
  const identity = await client.query<DirectoryBinding>(
    `SELECT id,user_id FROM identity_mappings
     WHERE provider='dingtalk' AND corp_id=$1 AND (provider_user_id=$2 OR union_id=$3)
       AND id=$4 AND user_id=$5 FOR UPDATE`,
    [...lookup, account.id, account.user_id],
  );
  if (!identity.rows[0]) throw new AuthDeniedError("SESSION_INVALID", "登录身份已变更，请重新登录");
  return identity.rows[0];
}

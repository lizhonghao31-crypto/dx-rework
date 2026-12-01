import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {acceptanceBusinessContext} from '../acceptance-clock/business-time.js';
import {isRootActor} from '../access/business-authority.js';
import {lockEnabledDirectoryAccount} from '../auth/directory-identity-lock.js';

type Queryable=Pick<Pool|PoolClient,'query'>;

export async function secondaryCraftDecisionAuthorityReady(db:Queryable){
 return (await db.query(`SELECT EXISTS(SELECT 1 FROM pg_attribute
  WHERE attrelid=to_regclass('digital_secondary_craft_quote_decisions')
   AND attname='approval_authority' AND NOT attisdropped) AS ready`)).rows[0]?.ready===true;
}

export async function readSecondaryCraftRoot(db:Queryable,lock=false):Promise<string|null>{
 if(!await secondaryCraftDecisionAuthorityReady(db))return null;
 const sql=`SELECT person.id FROM owner_bootstrap_consumptions root
  JOIN app_users person ON person.id=root.user_id AND person.enabled AND NOT person.manual_access_disabled
  JOIN access_security_policy organization ON organization.policy_key='primary' AND organization.dingtalk_corp_id=root.corp_id
  JOIN identity_mappings identity ON identity.user_id=person.id AND identity.provider='dingtalk'
   AND identity.corp_id=root.corp_id AND identity.provider_user_id=root.provider_user_id AND identity.active AND identity.employed
  WHERE root.singleton`;
 const id=(await db.query<{id:string}>(sql)).rows[0]?.id;
 if(!id||await acceptanceBusinessContext()?.acceptsActor(id)===false)return null;
 if(!lock)return id;
 await db.query("SELECT pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'))");
 // Keep the account before the identity, as in the directory refresh.
 if(!await lockEnabledDirectoryAccount(db,id))return null;
 const identity=await db.query(`SELECT identity.id FROM identity_mappings identity JOIN owner_bootstrap_consumptions root
  ON root.singleton AND root.user_id=identity.user_id AND root.corp_id=identity.corp_id AND root.provider_user_id=identity.provider_user_id
  JOIN access_security_policy organization ON organization.policy_key='primary' AND organization.dingtalk_corp_id=root.corp_id
  WHERE identity.user_id=$1 AND identity.provider='dingtalk' AND identity.active AND identity.employed
  FOR SHARE OF identity,organization`,[id]);
 return identity.rowCount===1?id:null;
}

/** Read the existing verified binding for the secondary-craft approval queue. */
export async function readSecondaryCraftApprover(db:Queryable):Promise<string|null>{
 const {rows}=await db.query<{user_id:string}>(`SELECT binding.user_id
  FROM business_module_owner_bindings binding
  JOIN app_users person ON person.id=binding.user_id AND person.enabled AND NOT person.manual_access_disabled
  JOIN access_security_policy organization ON organization.policy_key='primary'
  JOIN identity_mappings identity ON identity.user_id=person.id AND identity.provider='dingtalk'
   AND identity.corp_id=organization.dingtalk_corp_id AND identity.active AND identity.employed
  WHERE binding.member_key='wu_yunfeng' AND NOT access_is_root_actor(person.id)
   AND EXISTS(SELECT 1 FROM user_role_assignments assignment JOIN business_roles role USING(role_code)
    WHERE assignment.user_id=person.id AND assignment.role_code='owner_group' AND assignment.revoked_at IS NULL AND role.enabled)
  LIMIT 2`);
 if(rows.length!==1)return null;
 const id=rows[0]!.user_id,context=acceptanceBusinessContext();
 return !context||await context.acceptsActor(id)?id:null;
}

/** Read-side eligibility only. Approvals must revalidate inside their write transaction. */
export async function canReadSecondaryCraftApprovalQueue(db:Queryable,actor:TrustedActorContext):Promise<boolean>{
 return isRootActor(actor)?await readSecondaryCraftRoot(db)===actor.actorId
  :actor.actorRoles.includes('owner_group')&&await readSecondaryCraftApprover(db)===actor.actorId;
}

/** Write callers must keep the membership locks until the quotation transaction commits. */
export async function lockSecondaryCraftApprover(db:Queryable):Promise<string|null>{
 const candidate=await readSecondaryCraftApprover(db);
 if(!candidate)return null;
 await db.query("SELECT pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'))");
 // Share the account-first order with directory refresh and original task writes.
 if(!await lockEnabledDirectoryAccount(db,candidate))return null;
 const eligible=await db.query(`SELECT person.id FROM app_users person
  JOIN user_role_assignments assignment ON assignment.user_id=person.id
   AND assignment.role_code='owner_group' AND assignment.revoked_at IS NULL
  JOIN business_roles role ON role.role_code=assignment.role_code AND role.enabled
  WHERE person.id=$1 AND person.enabled AND NOT person.manual_access_disabled
  FOR SHARE OF assignment,role`,[candidate]);
 if(eligible.rowCount!==1)return null;
 const identity=await db.query(`SELECT identity.id FROM identity_mappings identity
  JOIN access_security_policy organization ON organization.policy_key='primary'
   AND organization.dingtalk_corp_id=identity.corp_id
  WHERE identity.user_id=$1 AND identity.provider='dingtalk' AND identity.active AND identity.employed
  FOR SHARE OF identity,organization`,[candidate]);
 return identity.rowCount===1&&await readSecondaryCraftApprover(db)===candidate?candidate:null;
}

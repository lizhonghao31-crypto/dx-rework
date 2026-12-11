import type {PoolClient} from "pg";
import type {QuotationAssembly,QuotationAssignment} from "@dx-rework/contracts/first-development-quotation";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {applicableNativeCraftBasis,nativeCraftRequirementFingerprint,originalNativeCraftQuoteTarget,type NativeCraftBasis} from "./native-development-craft-basis.js";

type CraftIdentity=Readonly<{sourceId:string;stepId:string;workTaskId:string}>;
type Target={
 attempt_id:string;price_choice:"initial"|"keep"|"requote";ended_at:Date|null;restored_at:Date|null;original_decision_id:string|null;
 quote_id:string;quote_row_id:string;round_number:number;document_version:number;step_key:string;basis:NativeCraftBasis;
 assignments:QuotationAssignment[];assembly:QuotationAssembly;applied_decision_id:string|null;applied_price:string|null;
};
type Decision={
 decision_id:string;revision:number;attempt_id:string;basis_hash:string;unit_price:string;quoted_by:string;decided_by:string;
 decision_authority:"wu_yunfeng"|"root_superuser";submitted_to:string; supplier_id:string|null;supplier_version:number|null;
};
type DraftHead={revision:number;attempt_id:string;submitted_to:string|null;decision:"approved"|"returned"|null};

const decimals=/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/;
function sameUnitPrice(left:string|null,right:string){
 if(!left||!decimals.test(left)||!decimals.test(right))return false;
 const integer=(value:string)=>{const [whole,fraction=""]=value.split(".");return BigInt(whole!)*1_000_000n+BigInt(fraction.padEnd(6,"0"));};
 return integer(left)===integer(right);
}

export async function nativeCraftPricingTarget(db:PoolClient,identity:CraftIdentity,lock:boolean){
 const row=(await db.query<Target>(`SELECT w.attempt_id,w.price_choice,w.ended_at,w.restored_at,w.original_decision_id,
   s.quote_id,s.quote_row_id,s.round_number,s.document_version,s.step_key,s.basis,q.assignments,q.assembly,
   q.price_sources->(s.quote_row_id::text)->>'secondaryCraftDecisionId' AS applied_decision_id,
   line.value->>'unitPrice' AS applied_price
  FROM digital_development_craft_attempts w JOIN digital_development_craft_steps s USING(step_id)
  JOIN digital_development_craft_task_positions p ON p.attempt_id=w.attempt_id AND p.task_id=w.work_task_id AND p.phase='work'
  JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL
  JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_version=s.round_number AND t.route_instance_id=w.attempt_id
  JOIN digital_quotation_documents q ON q.quote_id=s.quote_id AND q.source_id=s.source_id AND q.production_order_id IS NULL
  JOIN LATERAL (SELECT value FROM jsonb_array_elements(q.document->'rows') line
   WHERE line.value->>'rowId'=s.quote_row_id::text AND line.value->>'unit'='件') line ON true
  WHERE s.source_id=$1 AND s.step_id=$2 AND w.work_task_id=$3
  ${lock?"FOR UPDATE OF q,w,t":""}`,[identity.sourceId,identity.stepId,identity.workTaskId])).rows;
 if(row.length!==1)return null;
 const t=row[0]!;
 const effective=await applicableNativeCraftBasis(db,identity.sourceId,t.round_number,t.document_version,t.step_key);
 if(!effective||nativeCraftRequirementFingerprint(effective)!==nativeCraftRequirementFingerprint(t.basis))return null;
 const resolved=originalNativeCraftQuoteTarget(effective,identity.stepId,t.assembly,t.assignments);
 if(!resolved||resolved.rowId!==t.quote_row_id||!resolved.assignment.priceAssigneeId)return null;
 return {...t,authorId:resolved.assignment.priceAssigneeId,fingerprint:nativeCraftRequirementFingerprint(effective)};
}

async function activeAuthority(db:PoolClient,decision:Decision,lock:boolean){
 // The original configured non-Root approver or the verified Root override,
 // never just an actor whose client happens to claim an owner role.
 if(decision.decision_authority==="root_superuser"){
  if(lock){
   await db.query("SELECT pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'))");
   await lockFirstDevelopmentIdentity(db,decision.decided_by);
  }
  return (await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) AS allowed",[decision.decided_by])).rows[0]?.allowed===true;
 }
 if(lock)await db.query("SELECT pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'))");
 if(!await firstDevelopmentActiveRole(db,decision.decided_by,"owner_group",lock))return false;
 const {rows}=await db.query<{user_id:string;verified:boolean}>(`SELECT binding.user_id,EXISTS(
   SELECT 1 FROM app_users u JOIN identity_mappings i ON i.user_id=u.id AND i.provider='dingtalk' AND i.active AND i.employed
    JOIN access_security_policy policy ON policy.policy_key='primary' AND policy.dingtalk_corp_id=i.corp_id
    WHERE u.id=binding.user_id AND u.enabled AND NOT u.manual_access_disabled
  ) AND NOT access_is_root_actor(binding.user_id) AS verified FROM business_module_owner_bindings binding
  WHERE binding.member_key='wu_yunfeng' ${lock?"FOR SHARE OF binding":""}`);
 if(rows.length!==1||rows[0]?.user_id!==decision.decided_by||!rows[0].verified)return false;
 return decision.submitted_to===decision.decided_by||
  (await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) AS allowed",[decision.submitted_to])).rows[0]?.allowed===true;
}

async function effectiveDecision(db:PoolClient,identity:CraftIdentity,t:NonNullable<Awaited<ReturnType<typeof nativeCraftPricingTarget>>>,
 pin:Readonly<{attempt?:string;decision?:string}>,lock:boolean){
 const {rows}=await db.query<Decision>(`SELECT d.decision_id,d.revision,d.decided_by,d.decision_authority,
   r.attempt_id,r.basis_hash,r.unit_price::text,r.quoted_by,r.submitted_to,r.supplier_id,r.supplier_version
  FROM digital_development_craft_quote_revisions r JOIN digital_development_craft_quote_decisions d USING(step_id,revision)
  WHERE r.step_id=$1 AND d.decision='approved' AND r.submitted_to IS NOT NULL AND r.basis_hash=$2
   AND ($3::uuid IS NULL OR r.attempt_id=$3 AND r.revision=(SELECT max(revision)
     FROM digital_development_craft_quote_revisions WHERE step_id=$1 AND attempt_id=$3))
   AND ($4::uuid IS NULL OR d.decision_id=$4)
  LIMIT 2`,[identity.stepId,t.fingerprint,pin.attempt??null,pin.decision??null]);
 if(rows.length!==1)return null;
 const saved=rows[0]!;
 if(saved.quoted_by!==t.authorId||!await firstDevelopmentActiveRole(db,saved.quoted_by,"pattern_room_worker",lock)||
   !await activeAuthority(db,saved,lock))return null;
 if(saved.supplier_id){
  if(lock)await db.query("SELECT supplier_id FROM supplier_catalog_items WHERE supplier_id=$1 FOR SHARE",[saved.supplier_id]);
  // Keep the exact approved factory snapshot. Only phone/notes and their
  // audit metadata may differ; an intervening business change never revives
  // an old approval just because the current profile was changed back.
  const metadata=["version","contact_phone","notes","change_reason","changed_by","created_at"];
  const eligible=await db.query(`SELECT 1 FROM current_supplier_catalog current
    JOIN supplier_catalog_versions approved ON approved.supplier_id=current.supplier_id AND approved.version=$2
    WHERE current.supplier_id=$1 AND current.supplier_type='factory' AND current.active AND approved.active
     AND NOT EXISTS (
      SELECT 1 FROM supplier_catalog_versions edition
      WHERE edition.supplier_id=approved.supplier_id AND edition.version>approved.version AND edition.version<=current.version
       AND (to_jsonb(edition)-$3::text[]) IS DISTINCT FROM (to_jsonb(approved)-$3::text[]))`,
    [saved.supplier_id,saved.supplier_version,metadata]);
  if(!eligible.rowCount)return null;
 }
 return {decisionId:saved.decision_id,revision:saved.revision,unitPrice:saved.unit_price,attemptId:saved.attempt_id,rowId:t.quote_row_id};
}

/** Called inside an already authorized work command, with the task lifecycle lock.
 * History, a submitted draft, and another attempt's approval never complete new work. */
export async function nativeCraftWorkPrice(db:PoolClient,identity:CraftIdentity,lock=false){
 const t=await nativeCraftPricingTarget(db,identity,lock);
 if(!t||t.ended_at)return null;
 if(t.price_choice==="initial"||t.price_choice==="requote"&&!t.restored_at){
  const approved=await effectiveDecision(db,identity,t,{attempt:t.attempt_id},lock);
  return approved&&t.applied_decision_id===approved.decisionId&&sameUnitPrice(t.applied_price,approved.unitPrice)?approved:null;
 }
 if(!t.original_decision_id||t.applied_decision_id!==t.original_decision_id)return null;
 const approved=await effectiveDecision(db,identity,t,{decision:t.original_decision_id},lock);
 return approved&&sameUnitPrice(t.applied_price,approved.unitPrice)?approved:null;
}

/** Base for a subsequent start uses the exact completed sample's adopted
 * decision. A newer unsubmitted or returned revision is ignorable only when its own
 * exact attempt restored that decision and was really received. */
export async function nativeCraftPreviousSamplePrice(db:PoolClient,identity:CraftIdentity,sampleFactId:string,lock=false){
 const t=await nativeCraftPricingTarget(db,identity,lock);
 if(!t||!t.ended_at||!t.applied_decision_id)return null;
 const sample=(await db.query(`SELECT 1 FROM digital_development_route_facts f
  WHERE f.fact_id=$1 AND f.task_id=$2 AND f.source_id=$3 AND f.route_version=$4 AND f.kind='工艺完成'
   AND f.payload->>'stepId'=$5::uuid::text AND f.payload->>'reworkId'=$6::uuid::text AND f.payload->>'approvalId'=$7::uuid::text`,
  [sampleFactId,identity.workTaskId,identity.sourceId,t.round_number,identity.stepId,t.attempt_id,t.applied_decision_id])).rowCount;
 if(sample!==1)return null;
 const approved=await effectiveDecision(db,identity,t,{decision:t.applied_decision_id},lock);
 if(!approved||!sameUnitPrice(t.applied_price,approved.unitPrice))return null;
 const head=(await db.query<DraftHead>(`SELECT r.revision,r.attempt_id,r.submitted_to,d.decision FROM digital_development_craft_quote_revisions r
  LEFT JOIN digital_development_craft_quote_decisions d USING(step_id,revision)
  WHERE r.step_id=$1 ORDER BY r.revision DESC LIMIT 1`,[identity.stepId])).rows[0];
 if(head&&head.revision!==approved.revision){
  if(head.submitted_to&&head.decision!=="returned")return null;
  const restored=(await db.query(`SELECT 1 FROM digital_development_craft_attempts w
   JOIN digital_development_route_facts receipt ON receipt.fact_id=w.settled_receipt_id
   JOIN digital_development_route_facts sample ON sample.task_id=w.work_task_id
    AND sample.source_id=receipt.source_id AND sample.route_version=receipt.route_version AND sample.kind='工艺完成'
    AND sample.fact_id::text=receipt.payload->>'sampleFactId' AND sample.payload->>'approvalId'=w.original_decision_id::text
   WHERE w.attempt_id=$1 AND w.step_id=$2 AND w.original_decision_id=$3 AND w.price_choice='requote'
    AND w.ended_at IS NOT NULL AND w.restored_at IS NOT NULL AND receipt.kind='工艺文员实收'
    AND receipt.source_id=$4 AND receipt.payload->>'reworkId'=w.attempt_id::text AND receipt.payload->>'stepId'=w.step_id::text`,
   [head.attempt_id,identity.stepId,approved.decisionId,identity.sourceId])).rowCount;
  if(restored!==1)return null;
 }
 return approved;
}

import type {PoolClient} from "pg";
import {isRootActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import {firstDevelopmentActiveRole} from "../production-platform/first-development-settings.js";
import type {TrustedActorContext} from "../tools/repositories.js";

const notFound=():never=>{throw new ApplicationError("NOT_FOUND","找不到可查看生产进度的母单或执行记录",404);};

/** Only the authoritative, currently supported native chain. No style, supplier,
 * current draft decision, or historical factory allocation guesses. */
export async function readProductionDashboardMother(db:PoolClient,actor:TrustedActorContext,motherOrderId:string){
 const root=isRootActor(actor)&&(await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[actor.actorId])).rows[0]?.allowed;
 if(!root&&(!actor.actorRoles.includes("order_merchandiser")||
    !await firstDevelopmentActiveRole(db,actor.actorId,"order_merchandiser")))notFound();
 const mother=(await db.query<{order_number:string}>(`
  SELECT o.design_style_no AS order_number FROM digital_production_orders o JOIN digital_development_documents d USING(source_id)
  WHERE o.production_order_id=$1 AND d.status='published' AND d.version=o.source_version
   AND ($3::boolean OR o.primary_merchandiser_id=$2)`,[motherOrderId,actor.actorId,root===true])).rows[0]??notFound();
 const {rows:executions}=await db.query<{id:string;decision:string;verified:boolean}>(`
  SELECT p.production_order_id AS id,p.sourcing_decision_id AS decision,COALESCE(
   e.action='sourcing.production.dispatch' AND e.entity_type='sourcing_production_order'
   AND e.entity_id=p.production_order_id::text AND e.actor_id=p.dispatched_by
   AND e.after_state->>'sourcingCaseId'=b.sourcing_case_id::text
   AND e.after_state->>'contractDocumentId'=p.sourcing_contract_document_id::text
   AND e.after_state#>>'{nativeDispatch,orderId}'=b.production_order_id::text
   AND decision.sourcing_case_id=b.sourcing_case_id AND decision.supplier_id=p.supplier_id
   AND decision.decision_version=p.decision_version
   AND approval.sourcing_case_id=b.sourcing_case_id AND approval.sourcing_decision_id=decision.sourcing_decision_id
   AND approval.supplier_id=p.supplier_id AND approval.decision_version=p.decision_version,false) AS verified
  FROM digital_sourcing_budget_bindings b
  JOIN sourcing_production_orders p USING(sourcing_case_id)
  LEFT JOIN operation_events e ON e.event_id=p.operation_event_id
  LEFT JOIN sourcing_decisions decision ON decision.sourcing_decision_id=p.sourcing_decision_id
  LEFT JOIN sourcing_approval_snapshots approval ON approval.sourcing_approval_snapshot_id=p.sourcing_approval_snapshot_id
  WHERE b.production_order_id=$1 AND NOT EXISTS (
   SELECT 1 FROM sourcing_production_exclusions x WHERE x.production_order_id=p.production_order_id)`,[motherOrderId]);
 if(executions.some(row=>!row.verified))throw new ApplicationError("PRODUCTION_SCOPE_UNVERIFIED","本单正式执行或工厂决定关联未能核实",409);
 return {orderNumber:mother.order_number,executions:new Map(executions.map(row=>[row.id,row.decision]))};
}

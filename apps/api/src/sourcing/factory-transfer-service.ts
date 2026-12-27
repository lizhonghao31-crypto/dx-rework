import type {PoolClient} from "pg";
import {randomUUID} from "node:crypto";
import {ApplicationError} from "../platform/errors.js";

type Query=Pick<PoolClient,"query">;
export async function factoryTransferLines(client:Query,caseId:string,decisionId:string) {
  // Report writes acquire the same case lock before the production lock.
  await client.query("SELECT production_order_id FROM sourcing_production_orders WHERE sourcing_case_id=$1 FOR UPDATE",[caseId]);
  const result=await client.query<{position:number;planned_quantity:number;completed_quantity:number;quantity:number}>(
    "SELECT * FROM sourcing_factory_remaining_lines($1,$2) ORDER BY position",[caseId,decisionId]);
  if(!result.rows.length)throw new ApplicationError("INVALID_STATE_TRANSITION","生产厂归属与当前转厂基准不一致，不能猜测历史报量归属",409);
  if(!result.rows.some(line=>line.quantity>0))throw new ApplicationError("INVALID_STATE_TRANSITION","当前加工厂已无未完工余量可转厂",409);
  return result.rows;
}
export async function transferProductionFactory(client:Query,caseId:string,fromDecisionId:string,decisionId:string,eventId:string,initialDispatch=false) {
  const production=(await client.query<{production_order_id:string}>("SELECT production_order_id FROM sourcing_production_orders WHERE sourcing_case_id=$1 FOR UPDATE",[caseId])).rows[0];
  if(!production)return;
  const execution=(await client.query<{decision_id:string|null}>(
    "SELECT sourcing_factory_execution_basis($1,$2) AS decision_id",[caseId,fromDecisionId])).rows[0]?.decision_id;
  if(!execution)throw new ApplicationError("INVALID_STATE_TRANSITION","当前价格决定无法对应实际工厂执行，不能猜测历史归属",409);
  const lines=await factoryTransferLines(client,caseId,fromDecisionId);
  await client.query(`INSERT INTO sourcing_production_factory_transfers(factory_decision_id,production_order_id,from_decision_id,operation_event_id)
    SELECT $1,$2,$3,$4 FROM operation_events WHERE event_id=$4`,[decisionId,production.production_order_id,execution,eventId]);
  const moved=new Map((await client.query<{position:number;quantity:number}>(
    "SELECT position,quantity FROM sourcing_decision_lines WHERE sourcing_decision_id=$1",[decisionId])).rows.map(r=>[r.position,r.quantity]));
  for(const line of lines)await client.query(`INSERT INTO sourcing_production_factory_transfer_lines(factory_decision_id,position,retained_quantity,transferred_quantity)
    VALUES($1,$2,$3,$4)`,[decisionId,line.position,line.planned_quantity-(moved.get(line.position)??0),moved.get(line.position)??0]);
  await client.query(`INSERT INTO sourcing_production_transitions(production_transition_id,production_order_id,factory_decision_id,sequence,status,business_date,actor_id,operation_event_id,created_at)
    SELECT $1,$2,$3,1,'in_production',CASE WHEN $5 THEN (SELECT (dispatched_at AT TIME ZONE 'Asia/Shanghai')::date FROM sourcing_production_orders WHERE production_order_id=$2) ELSE sourcing_production_business_date($2,$4) END,event.actor_id,event.event_id,transfer.effective_at FROM operation_events event JOIN sourcing_production_factory_transfers transfer ON transfer.factory_decision_id=$3 WHERE event.event_id=$4`,
    [randomUUID(),production.production_order_id,decisionId,eventId,initialDispatch]);
}

// The first physical dispatch can follow an approved PO split. Anchor all
// lines once, then apply the actual signed transfer decisions in their order.
export async function initialFactoryPlan(db:Query,caseId:string,liveSnapshot:string){
 const result=await db.query<{snapshot:string;document:string;from_id:string;id:string;event:string}>(`
   WITH base AS (
    SELECT max(decision_version) AS version FROM sourcing_approval_snapshots
    WHERE sourcing_case_id=$1 AND quantity=(SELECT order_quantity FROM sourcing_case_facts_at($1))
   )
   SELECT a.sourcing_approval_snapshot_id snapshot,doc.sourcing_contract_document_id document,
    d.supersedes_decision_id from_id,d.sourcing_decision_id id,d.operation_event_id event
   FROM sourcing_approval_snapshots a JOIN sourcing_decisions d USING(sourcing_decision_id)
   JOIN base ON a.decision_version=base.version OR (a.decision_version>base.version AND d.source_type='factory_change')
   LEFT JOIN LATERAL (SELECT * FROM sourcing_contract_documents WHERE sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id
    ORDER BY contract_version DESC LIMIT 1) doc ON true
   WHERE a.sourcing_case_id=$1 AND EXISTS(SELECT 1 FROM sourcing_approval_snapshots current
     WHERE current.sourcing_approval_snapshot_id=$2 AND current.sourcing_case_id=$1 AND current.quantity<(SELECT order_quantity FROM sourcing_case_facts_at($1)))
   ORDER BY a.decision_version`,[caseId,liveSnapshot]);
 return result.rows;
}

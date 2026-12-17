import type {PoolClient} from 'pg';
import {DEVELOPMENT_ARRANGEABLE_KINDS} from '@dx-rework/contracts/development-arrangement';
import {ApplicationError} from '../platform/errors.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import {DIGITAL_TASK_ROLES} from './task-access-repository.js';

/** Only a same-order board revision. The original agreement survives price
 * catalogue edits, transfers and later rounds with different amounts. */
export async function originalBoardAmount(db:PoolClient,orderId:string){
 const initial=await db.query<{agreed_amount:string|null}>(`SELECT agreed_amount FROM pattern_room_rounds
  WHERE order_id=$1 AND round_type='initial' AND cancelled_at IS NULL FOR SHARE`,[orderId]);
 if(initial.rows.length!==1||initial.rows[0]!.agreed_amount==null)
  throw new ApplicationError('CONFLICT','未核到本单头版打板金额，请核对原执行记录',409);
 return initial.rows[0]!.agreed_amount;
}

/** Carry actual recipients, not an obsolete plan. Existing material and
 * fixed-cutter rules still run at activation. Never guess a replacement. */
export async function carryBoardWorkers(db:PoolClient,sourceId:string,round:number,version:number,
 route:readonly string[],actorId:string){
 const prior=(await db.query<{task_kind:string;assignee_id:string|null}>(`SELECT DISTINCT ON (a.task_kind)
   a.task_kind,a.assignee_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
   WHERE a.source_id=$1 AND t.route_version=$2 AND t.state='completed' AND a.task_kind=ANY($3::text[])
   ORDER BY a.task_kind,t.completed_at DESC,t.occurrence DESC`,[sourceId,round-1,route])).rows;
 const entries:Record<string,string>={},policy=new DigitalProductionAccessPolicy(db);
 for(const kind of DEVELOPMENT_ARRANGEABLE_KINDS){
  if(!route.includes(kind))continue;
  const user=prior.find(row=>row.task_kind===kind)?.assignee_id;
  if(user&&await policy.lockActiveRole(user,DIGITAL_TASK_ROLES[kind]))entries[kind]=user;
 }
 await db.query(`INSERT INTO digital_development_round_arrangements(source_id,round_number,document_version,version,entries,changed_by)
  VALUES($1,$2,$3,1,$4,$5)`,[sourceId,round,version,JSON.stringify(entries),actorId]);
}

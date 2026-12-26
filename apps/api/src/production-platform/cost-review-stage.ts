import type {PoolClient} from 'pg';
// Earlier installations have only terminal decisions. Only the read model
// can fall back to historical records before the new migration is installed.
export async function firstStage(db:Pick<PoolClient,'query'>){
 return (await db.query("SELECT to_regclass('digital_cost_finance_approvals') AS ready")).rows[0].ready
  ?'digital_cost_finance_approvals'
  :'(SELECT NULL::uuid AS review_id,NULL::uuid AS approved_by,NULL::timestamptz AS approved_at WHERE false)';
}

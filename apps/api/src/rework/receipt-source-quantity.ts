import type {Pool,PoolClient} from 'pg';

// Older installations that predate receipt bindings can only attest a batch
// total. A correction on a different receipt cannot change this work's input.
export async function hasReceiptBinding(db:Pick<Pool|PoolClient,'query'>) {
 return Boolean((await db.query("SELECT to_regprocedure('rework_receipt_identity(rework_orders)') AS available")).rows[0]?.available);
}

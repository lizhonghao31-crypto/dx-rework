import {businessNow} from '../acceptance-clock/business-time.js';
import type {PoolClient} from 'pg';

type Database=Pick<PoolClient,'query'>;
export type CraftReworkPricing = {
 rework_id:string;source_id:string;task_id:string|null;step_id:string;quote_row_id:string;version:number;document_round:number;document_version:number;
 original_decision_id:string;price_choice:'keep'|'requote';price_restored_at:Date|null;
};

/** Older installations retain their current quote behavior until the real
 * schema is ready. Permission/read errors aren't treated as absent schema. */
export async function activeCraftReworkPricing(db:Database,quoteId:string,lock=false){
 const exists=(await db.query("SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready")).rows[0]?.ready;
 if(!exists)return new Map<string,CraftReworkPricing>();
 const {rows}=await db.query<CraftReworkPricing>(`SELECT rework_id,source_id,task_id,step_id,quote_row_id,version,document_round,document_version,
   original_decision_id,price_choice,price_restored_at FROM digital_development_craft_reworks
   WHERE quote_id=$1 AND closed_at IS NULL ORDER BY quote_row_id ${lock?'FOR UPDATE':''}`,[quoteId]);
 return new Map(rows.map(row=>[row.quote_row_id,row]));
}

export function inCraftRequote(work:CraftReworkPricing|undefined):work is CraftReworkPricing&{price_choice:'requote';price_restored_at:null}{
 return Boolean(work?.price_choice==='requote'&&!work.price_restored_at);
}

/** The selected approved revision is named by its actual decision. A draft or
 * approval belonging to another rework never settles this rework. */
export function matchesCraftReworkApproval(work:CraftReworkPricing|undefined,quote:{decision_id:string|null;craft_rework_id:string|null}){
 if(!quote.decision_id)return false;
 if(!work)return true;
 return inCraftRequote(work)?quote.craft_rework_id===work.rework_id:quote.decision_id===work.original_decision_id;
}

/** Called only in the authorized design command's lifecycle transaction.
 * Returning false is a stale/invalid action, not permission to open a new quote. */
export async function restoreOriginalCraftPrice(db:Database,input:{sourceId:string;reworkId:string;expectedVersion:number;actorId:string;decisionId:string}){
 const result=await db.query(`UPDATE digital_development_craft_reworks work SET price_restored_at=$6,price_restored_by=$5,version=work.version+1
  WHERE work.source_id=$1 AND work.rework_id=$2 AND work.version=$3 AND work.original_decision_id=$4
   AND work.closed_at IS NULL AND work.price_choice='requote' AND work.price_restored_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM digital_secondary_craft_quote_revisions r LEFT JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
    WHERE r.craft_rework_id=work.rework_id AND r.submitted AND (d.decision IS NULL OR d.decision='approved'))
  RETURNING version`,[input.sourceId,input.reworkId,input.expectedVersion,input.decisionId,input.actorId,businessNow().toISOString()]);
 return result.rows[0]?.version as number|undefined;
}

import type {DigitalTaskKind} from './task-access-repository.js';
import type {PoolClient} from 'pg';

export const BOARD_REVISION_NODES=['纸样','裁板','车板'] as const;
const board=['development_pattern','development_cutting','development_sewing'] as const;
export function developmentTailPredecessor(washing:string,boardOnly:boolean){
 return boardOnly||washing==='免洗'?'development_sewing':'development_washing';
}
/** A board revision has its original board/material/finish route. It never
 * enrolls sample craft dispatch, work or design review from the old round.
 * For an existing craft rework this plan is not its route or dependency. */
export function boardRevisionRoute(original:readonly DigitalTaskKind[],keepMaterialCheck:boolean):DigitalTaskKind[]{
 const allowed=new Set<DigitalTaskKind>([...board,'development_tail_check','development_confirmation','development_shipping']);
 const route=original.filter(kind=>allowed.has(kind));
 if(!board.every(kind=>route.includes(kind)))throw Error('板房复版的原纸样、裁板或车板路线未能核对');
 if(keepMaterialCheck)route.unshift('development_materials');
 return route;
}

export async function boardRevisionAvailable(db:Pick<PoolClient,'query'>){
 return Boolean((await db.query(`SELECT 1 FROM pg_attribute WHERE
 attrelid=to_regclass('digital_development_revision_sources') AND attname='board_only' AND NOT attisdropped`)).rowCount);
}

export async function isBoardRevisionRound(db:Pick<PoolClient,'query'>,sourceId:string,round:number){
 if(!await boardRevisionAvailable(db))return false;
 return Boolean((await db.query(round===1
  ?'SELECT 1 FROM digital_development_revision_sources WHERE source_id=$1 AND board_only'
  :'SELECT 1 FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2 AND board_only',round===1?[sourceId]:[sourceId,round])).rowCount);
}

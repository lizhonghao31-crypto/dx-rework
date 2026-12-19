import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {ApplicationError} from '../platform/errors.js';
import {readDevelopmentWorkbenchBasics} from './development-round-repository.js';

type DB=Pick<Pool|PoolClient,'query'>;
export const developmentOrderBasicsFields=['styleName','brand','referenceNote'] as const;
export const developerOrderBasicsLockedMessage='客户已最终确认，订单基本资料不可修改';
const reject=():never=>{throw new ApplicationError('DEVELOPMENT_CONFLICT',developerOrderBasicsLockedMessage,409);};

// A customer's actual approval remains a fact for the whole source, not just
// the latest round. Neither a review task nor a request to modify is approval.
export async function developmentOrderBasicsLocked(db:DB,sourceId:string):Promise<boolean>{
 const tables=(await db.query<{technical:string|null;legacy:string|null}>(
  "SELECT to_regclass('digital_development_final_comments')::text AS technical,to_regclass('digital_development_route_facts')::text AS legacy")).rows[0];
 if(tables?.technical&&(await db.query(`SELECT 1 FROM digital_development_final_comments
  WHERE source_id=$1 AND is_final AND decision='approved' LIMIT 1`,[sourceId])).rowCount)return true;
 return Boolean(tables?.legacy&&(await db.query(`SELECT 1 FROM digital_development_route_facts
  WHERE source_id=$1 AND kind='客户样板确认' LIMIT 1`,[sourceId])).rowCount);
}

export async function assertDevelopmentOrderBasicsEditable(db:DB,sourceId:string){
 if(await developmentOrderBasicsLocked(db,sourceId))reject();
}

/** The original round payload is still accepted for technical revisions. It
 * cannot change basic fields or their embedded commercial draft after approval. */
export async function retainLockedRevisionOrderBasics(db:DB,sourceId:string,round:number,version:number,basis:DevelopmentDocument,next:DevelopmentDocument):Promise<DevelopmentDocument>{

 const notes=await readDevelopmentWorkbenchBasics(db,sourceId,round,version);
 const existing=basis.workbenchSheet,incoming=next.workbenchSheet;
 const values={styleName:existing?.styleName??'',brand:notes?.brand??existing?.brand??'',referenceNote:notes?.referenceNote??existing?.referenceNote??''};
 // Preserve the historical snapshot even on an order that has not reached
 // final sample approval. First customer binding is a separate order action.
 if(incoming&&incoming.brand!==values.brand&&incoming.brand!==(existing?.brand??'')
   ||next.customerOrderDraft!==undefined&&(next.customerOrderDraft.order.customerCode??'')!==(basis.customerOrderDraft?.order.customerCode??''))
  throw new ApplicationError('DEVELOPMENT_CONFLICT','复版不能更换已发布的客户',409);
 if(!await developmentOrderBasicsLocked(db,sourceId))return {...next,
  ...(basis.customerOrderDraft&&!next.customerOrderDraft?{customerOrderDraft:basis.customerOrderDraft}:{}),
  ...(incoming?{workbenchSheet:{...incoming,brand:values.brand}}:existing?{workbenchSheet:existing}:{})};
 if(incoming&&developmentOrderBasicsFields.some(field=>incoming[field]!==values[field]&&incoming[field]!==(existing?.[field]??'')))reject();
 if(next.customerOrderDraft!==undefined&&!isDeepStrictEqual(next.customerOrderDraft,basis.customerOrderDraft))reject();
 return {...next,customerOrderDraft:basis.customerOrderDraft,
  ...(incoming?{workbenchSheet:{...incoming,...values}}:existing?{workbenchSheet:{...existing,...values}}:{})};
}

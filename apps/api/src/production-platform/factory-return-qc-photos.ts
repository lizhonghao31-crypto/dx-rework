import type {PoolClient} from 'pg';
import type {FactoryQc,FactoryReturnQcPhotoScope} from '@dx-rework/contracts/factory-flow';
import {ApplicationError} from '../platform/errors.js';

type Identity=FactoryReturnQcPhotoScope&{orderId:string;uploaderId:string};
type PhotoRow={attachment_id:string;uploaded_by:string;status:string;entity_type:string|null;entity_id:string|null;mime_type:string;
 production_order_id:string|null;preparation_id:string|null;step_ref:string|null;return_fact_id:string|null;line_id:string|null;uploader_id:string|null};
type InvalidPhoto={attachmentId:string;lineId:string;reason:'wrong_scope'|'untraceable'|'unavailable'};
export class FactoryReturnQcPhotosError extends ApplicationError{
 constructor(readonly photos:InvalidPhoto[]){super('FACTORY_RETURN_QC_PHOTOS','有检查图片不属于本批本行、尚未就绪或无法核对来源，请仅移除或重选标出的图片。',409);}
}
const matches=(row:PhotoRow,expected:Identity)=>row.production_order_id===expected.orderId&&row.preparation_id===expected.preparationId&&row.step_ref===expected.stepRef&&
 row.return_fact_id===expected.returnFactId&&row.line_id===expected.lineId&&row.uploader_id===expected.uploaderId;
export const recordFactoryReturnQcPhoto=(db:PoolClient,attachmentId:string,scope:Identity)=>db.query(
 `INSERT INTO digital_factory_qc_upload_scopes(attachment_id,production_order_id,preparation_id,step_ref,return_fact_id,line_id,uploader_id)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[attachmentId,scope.orderId,scope.preparationId,scope.stepRef,scope.returnFactId,scope.lineId,scope.uploaderId],
);
export async function lockFactoryReturnQcPhotos(db:PoolClient,base:Omit<Identity,'lineId'>,checks:FactoryQc['checks'],enforced:boolean){
 const requested=checks.flatMap(check=>check.attachmentIds.map(attachmentId=>({attachmentId,lineId:check.lineId})));
 if(!requested.length)return;
 const ids=[...new Set(requested.map(item=>item.attachmentId))].sort();
 const result=await db.query<PhotoRow>(`SELECT a.attachment_id,a.uploaded_by,a.status,a.entity_type,a.entity_id,a.mime_type,
  s.production_order_id,s.preparation_id,s.step_ref,s.return_fact_id,s.line_id,s.uploader_id FROM attachments a
  LEFT JOIN digital_factory_qc_upload_scopes s USING(attachment_id)
  WHERE a.attachment_id=ANY($1::uuid[]) ORDER BY a.attachment_id FOR UPDATE OF a`,[ids]);
 const rows=new Map(result.rows.map(row=>[row.attachment_id,row]));
 const invalid:InvalidPhoto[]=[],seen=new Set<string>();
 for(const item of requested){
  const row=rows.get(item.attachmentId);
  let reason:InvalidPhoto['reason']|undefined;
  if(!row||row.uploaded_by!==base.uploaderId||row.status!=='ready'||row.entity_type!==null||row.entity_id!==null||
     !['image/jpeg','image/png','image/webp'].includes(row.mime_type)||seen.has(item.attachmentId))reason='unavailable';
  else if(row.production_order_id===null){if(enforced)reason='untraceable';}
  else if(!matches(row,{...base,lineId:item.lineId}))reason='wrong_scope';
  if(reason)invalid.push({...item,reason});
  seen.add(item.attachmentId);
 }
 if(invalid.length)throw new FactoryReturnQcPhotosError(invalid);
}
export async function assertFactoryReturnQcPhotoOrigin(db:Pick<PoolClient,'query'>,attachmentId:string,scope:Identity|null,enforced:boolean){
 const row=(await db.query<PhotoRow>(`SELECT production_order_id,preparation_id,step_ref,return_fact_id,line_id,uploader_id
  FROM digital_factory_qc_upload_scopes WHERE attachment_id=$1`,[attachmentId])).rows[0];
 if(row?!scope||!matches(row,scope):scope!==null||enforced)
  throw new ApplicationError('FACTORY_RETURN_QC_PHOTO_ORIGIN','这张图片的来源与本次回仓检查不一致，请在本批原行重新选择。',409);
}

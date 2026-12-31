import type {Pool} from 'pg';
import type {QualityDirectoryItem,ReceiptDirectoryQuery} from '@dx-rework/contracts/production-readiness';
import type {TrustedActorContext} from '../tools/repositories.js';
import {garmentStyleImages,garmentStyleUrl,readGarmentReceipts} from './garment-receipt-source.js';

export async function qualityCenterGarmentDirectory(pool:Pool,actor:TrustedActorContext,input:ReceiptDirectoryQuery){
 const db=await pool.connect();
 try{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const authorized=await readGarmentReceipts(db,actor,{search:input.search});
  const rows=authorized.filter(row=>(row.inspected||row.eligible||row.work)
    && (input.status==='all'||(input.status==='completed'?row.inspected:row.eligible&&!row.inspected)));
  rows.sort((a,b)=>(a.dueAt??'9999').localeCompare(b.dueAt??'9999')||b.createdAt.localeCompare(a.createdAt)||a.receiptId.localeCompare(b.receiptId));
  const page=rows.slice((input.page-1)*15,input.page*15);
  const images=await garmentStyleImages(db,page.map(row=>row.receiptId));
  const items=page.map((row):QualityDirectoryItem=>({
   id:row.receiptId,orderId:row.orderId??'',designStyleNo:row.designStyleNo,styleNo:row.styleNo,customerCode:row.customerCode,
   poNumber:row.poNumber,color:row.color,supplierName:row.factoryName,merchandiserName:row.merchandiserName,
   receiptNumber:row.receiptNumber,receivedAt:row.receivedAt,receivedDate:row.receivedDate,dueAt:row.dueAt,
   work:row.work,hasWork:!!row.work,workStage:row.work?.wholeBatch?null:row.work?.stage??null,
   canRecord:row.canRecord,canInitiate:row.canInitiate&&row.result==='unqualified',eventId:row.eventId,
   quantity:row.quantity,qualifiedQuantity:row.qualifiedQuantity,inspected:row.inspected,
   result:row.inspected?(row.result==='qualified'?'passed':'problem'):null,
   styleImageUrl:garmentStyleUrl(row.receiptId,images),
   source:{kind:'garment',receiptId:row.receiptId,quantityVersion:row.quantityVersion},
  }));
  await db.query('COMMIT');
  return {page:input.page,total:rows.length,items};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}

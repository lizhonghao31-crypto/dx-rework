import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {DevelopmentPrintBasis,DevelopmentPrintLayers,DevelopmentPrintSheet,DevelopmentPrintSheetRow,DevelopmentPrintSnapshot,SaveDevelopmentPrintSheet} from '@dx-rework/contracts/development-print-sheets';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import type {DevelopmentPublishedVersion,DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {isRootActor} from '../access/business-authority.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalForbidden,digitalNotFound} from './access-policy.js';
import type {DigitalDevelopmentService} from './development-service.js';
import {taskDocuments} from './task-documents.js';
import {assertWholeOrderActive} from './whole-order-visibility.js';

type StoredSnapshot=DevelopmentPrintSnapshot&{printFeedback?:unknown};
function withoutFormerFeedback(stored:StoredSnapshot):DevelopmentPrintSnapshot{
 const snapshot={...stored};
 delete snapshot.printFeedback;
 return snapshot;
}
type Row={
 sheet_id:string;source_id:string;source_round:number;source_document_version:number;sheet_number:number;
 saved_at:Date;saved_by_name:string;print_snapshot:StoredSnapshot;editable_layers:DevelopmentPrintLayers;layout_version:1;
};
type FileIdentity={attachment_id:string;sha256:string;mime_type:string};
const printRoles=['development_pattern','development_cutting','development_sewing'];
const imageType=/^image\/(?:jpeg|png|webp|gif)$/i;
const conflict=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_CONFLICT',message,409);};
function stable(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b))
  .map(([key,item])=>JSON.stringify(key)+':'+stable(item)).join(',')+'}';
 return JSON.stringify(value)??'null';
}
const digest=(value:unknown)=>createHash('sha256').update(stable(value)).digest('hex');
function printableSnapshot(exact:DevelopmentPublishedVersion,current:DevelopmentSheet|null):DevelopmentPrintSnapshot{
 const {sourceId,roundNumber,documentVersion,designStyleNo,customerCode,developmentType,designerName,numberedIdentity,printTiming,printRevision}=exact;
 const {
  workbenchSheet,documentFormatVersion,sizeQuantities,template,templateConfirmed,quantity,sampleSize,returnDate,unit,sizes,measurements,interlining,
  placketInterlining,sewingThread,buttonholeThread,stitchDensity,washingIroning,washingMethod,ironing,packaging,formalSizes,casualSizes,
  mainLabel,mainLabelMethod,sizeLabel,careLabel,instructions,craft,washing,craftSteps,craftRequirements,files,rush,
 }=exact.document;
 const enteredMaterialFields=Object.fromEntries(exact.document.materials.map(item=>[item.materialId,
  ['品名','用量',...(!item.auxiliaryCatalog?['规格','幅宽','克重','成分']:[]),...(!item.supplierReference?['布行']:[])]
 ]));
 const materials=exact.document.materials.map(({materialId,category,label,supplier,name,width,weight,composition,consumption,specification})=>({
  materialId,category,label,supplier,name,width,weight,composition,consumption,specification,color:'',quantity:'',requiredThisRound:false,available:false,expectedDate:null,
 }));
 return {
  sourceId,roundNumber,documentVersion,designStyleNo,customerCode,developmentType,designerName,enteredMaterialFields,
  ...(current?.customerLabel||exact.customerLabel?{customerLabel:(current?.customerLabel||exact.customerLabel)!}:{}),
  ...(numberedIdentity?{numberedIdentity}:{}),...(printTiming?{printTiming}:{}),...(printRevision?{printRevision}:{}),
  ...(current?.workbenchBasics?{workbenchBasics:{brand:current.workbenchBasics.brand}}:{}),
  document:{workbenchSheet,documentFormatVersion,sizeQuantities,template,templateConfirmed,quantity,sampleSize,orderDate:null,returnDate,unit,
   sizes:sizes.slice(0,4),measurements:measurements.map(row=>({...row,values:row.values.slice(0,4)})),interlining,placketInterlining,sewingThread,
   buttonholeThread,stitchDensity,washingIroning,washingMethod,ironing,packaging,formalSizes,casualSizes,mainLabel,mainLabelMethod,sizeLabel,
   careLabel,instructions,craft,washing,craftSteps,craftRequirements,files,materials,rush},
 };
}
function summary(row:Row):DevelopmentPrintSheetRow{
 const savedAt=new Date(row.saved_at);
 return {sheetId:row.sheet_id,roundNumber:row.source_round,documentVersion:row.source_document_version,
  fileName:beijingCalendarDate(savedAt).replaceAll('-','')+'-v'+row.sheet_number,savedAt:savedAt.toISOString(),savedBy:row.saved_by_name};
}

export class DevelopmentPrintSheetService{
 constructor(private readonly db:Pool,private readonly development:DigitalDevelopmentService){}

 private async sourceAuthority(actor:TrustedActorContext,sourceId:string,write=false,db:Pool|PoolClient=this.db){
  const result=await this.development.read(actor,sourceId,db);
  const owner=(await db.query('SELECT created_by FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.created_by;
  if(!isRootActor(actor)&&(!result.canEdit||owner!==actor.actorId||!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'sample_designer')))
   return write?digitalForbidden():digitalNotFound();
 }
 private async taskScope(actor:TrustedActorContext,taskId:string){
  const client=await this.db.connect();
  try{
   const pointer=(await taskDocuments(client,actor,taskId)).development;
   const kind=(await client.query<{task_kind:string}>('SELECT task_kind FROM digital_production_task_access WHERE task_id=$1',[taskId])).rows[0]?.task_kind;
   if(pointer.state!=='published'||!kind||!printRoles.includes(kind))return digitalNotFound();
   return {sourceId:pointer.id,round:pointer.version};
  }finally{client.release();}
 }
 private async resolveBasis(actor:TrustedActorContext,sourceId:string,round:number,version:number,client?:PoolClient):Promise<DevelopmentPrintBasis>{
  const exact=await this.development.publishedVersion(actor,sourceId,round,version,client),current=await this.development.readDocument(actor,sourceId,round,true,client);
  const snapshot=printableSnapshot(exact,current.version===version?current:null);
  return {snapshot,basisToken:digest({snapshot,observedVersion:current.version,observedRound:current.latestRoundNumber})};
 }
 async basis(actor:TrustedActorContext,sourceId:string,round:number,version:number){
  await this.sourceAuthority(actor,sourceId);
  return this.resolveBasis(actor,sourceId,round,version);
 }
 async list(actor:TrustedActorContext,ref:{sourceId:string}|{taskId:string},page:number){
  const scope='taskId' in ref?await this.taskScope(actor,ref.taskId):{sourceId:ref.sourceId,round:null};
  if('sourceId' in ref)await this.sourceAuthority(actor,ref.sourceId);
  const rows=(await this.db.query<Row>(`SELECT s.*, u.display_name saved_by_name FROM digital_development_print_sheets s JOIN app_users u ON u.id=s.saved_by
   WHERE s.source_id=$1 AND ($2::integer IS NULL OR s.source_round=$2)
   ORDER BY sheet_number DESC LIMIT 16 OFFSET $3`,[scope.sourceId,scope.round,(page-1)*15])).rows;
  return {items:rows.slice(0,15).map(summary),nextPage:rows.length>15?page+1:null};
 }
 private async stored(db:Pool|PoolClient,sourceId:string,round:number|null,sheetId:string){
  return (await db.query<Row>(`SELECT s.*, u.display_name saved_by_name FROM digital_development_print_sheets s JOIN app_users u ON u.id=s.saved_by
   WHERE s.source_id=$1 AND s.sheet_id=$2 AND ($3::integer IS NULL OR s.source_round=$3)`,[sourceId,sheetId,round])).rows[0]??digitalNotFound();
 }
 private async original(actor:TrustedActorContext,snapshot:DevelopmentPrintSnapshot,id:string,client?:PoolClient){
  return this.development.canDownloadVersion(actor,snapshot.sourceId,snapshot.roundNumber,snapshot.documentVersion,id,client);
 }
 private async validateFrozen(actor:TrustedActorContext,row:Row,client?:PoolClient){
  const visible=await this.development.publishedVersion(actor,row.source_id,row.source_round,row.source_document_version,client);
  if(row.print_snapshot.printRevision?.motherOrderNumber&&
   !visible.printRevision?.motherOrderNumber)return digitalNotFound();
  const pins=(await (client??this.db).query<{attachment_id:string;sha256:string;current_sha:string|null}>(`SELECT p.attachment_id,p.sha256,
   CASE WHEN a.status='ready' THEN a.sha256 ELSE NULL END current_sha FROM digital_development_print_sheet_files p
   JOIN attachments a USING(attachment_id) WHERE p.sheet_id=$1`,[row.sheet_id])).rows;
  // Older rows can have additional, inert feedback pins. Keep those
  // records intact but require every selected paper image's own frozen pin.
  const selected=new Set(row.editable_layers.images.map(image=>image.attachmentId));
  const selectedPins=pins.filter(pin=>selected.has(pin.attachment_id));
  if(selectedPins.length!==selected.size)return digitalNotFound();
  for(const pin of selectedPins){
   if(!row.print_snapshot.document.files.some(file=>file.attachmentId===pin.attachment_id)
    ||pin.sha256!==pin.current_sha||!await this.original(actor,row.print_snapshot,pin.attachment_id,client))
    return digitalNotFound();
  }
 }
 async read(actor:TrustedActorContext,ref:{sourceId:string}|{taskId:string},sheetId:string):Promise<DevelopmentPrintSheet>{
  const scope='taskId' in ref?await this.taskScope(actor,ref.taskId):{sourceId:ref.sourceId,round:null};
  if('sourceId' in ref)await this.sourceAuthority(actor,ref.sourceId);
  const row=await this.stored(this.db,scope.sourceId,scope.round,sheetId);
  await this.validateFrozen(actor,row);
  return {...summary(row),snapshot:withoutFormerFeedback(row.print_snapshot),basisToken:digest(row.print_snapshot),layers:row.editable_layers,layoutVersion:row.layout_version};
 }
 async save(actor:TrustedActorContext,sourceId:string,input:SaveDevelopmentPrintSheet,key:string){
  if(!/^[A-Za-z0-9._:-]{1,100}$/.test(key))throw new ApplicationError('VALIDATION_ERROR','缺少有效操作标识',400);
  await this.sourceAuthority(actor,sourceId,true);
  const db=await this.db.connect();
  const command='development-print-sheet:'+sourceId;
  try{
   await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   await assertWholeOrderActive(db,'source',sourceId);
   await this.sourceAuthority(actor,sourceId,true,db);
   if(!isRootActor(actor)&&!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'sample_designer'))digitalForbidden();
   const hash=digest(input);
   const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0];
   if(prior){
    if(prior.payload_hash!==hash)conflict('同一操作标识不能用于不同内容');
    await db.query('COMMIT');
    return prior.response as DevelopmentPrintSheetRow&{basisToken:string};
   }
   const parent=input.parentSheetId?await this.stored(db,sourceId,input.round,input.parentSheetId):null;
   if(parent)await this.validateFrozen(actor,parent,db);
   const {snapshot,basisToken}=parent?{snapshot:withoutFormerFeedback(parent.print_snapshot),basisToken:digest(parent.print_snapshot)}:
    await this.resolveBasis(actor,sourceId,input.round,input.documentVersion,db);
   if(snapshot.documentVersion!==input.documentVersion||basisToken!==input.basisToken)conflict('版单打印依据已变化，请重新读取并核对标注。');
   if(parent&&digest(parent.editable_layers)===digest(input.layers)){
    await db.query('COMMIT');return {...summary(parent),basisToken:digest(parent.print_snapshot)};
   }
   const images=input.layers.images.map(image=>image.attachmentId);
   if(images.some(id=>!snapshot.document.files.some(entry=>entry.attachmentId===id)))return digitalNotFound();
   const pinned=[...new Set(images)];
   const originals=(await db.query<FileIdentity>("SELECT attachment_id,sha256,mime_type FROM attachments WHERE status='ready' AND attachment_id=ANY($1) FOR SHARE",[pinned])).rows;
   if(originals.length!==pinned.length)return digitalNotFound();
   for(const original of originals){
    if(!original.sha256||!imageType.test(original.mime_type)||!await this.original(actor,snapshot,original.attachment_id,db))
     return digitalNotFound();
   }
   const sheetId=randomUUID(),savedAt=businessNow();
   const row=(await db.query<Row>(`WITH inserted AS (
    INSERT INTO digital_development_print_sheets(sheet_id,source_id,source_round,source_document_version,sheet_number,saved_at,saved_by,
     parent_sheet_id,layout_version,print_snapshot,editable_layers)
    SELECT $1,$2,$3,$4,COALESCE(MAX(sheet_number),0)+1,$5,$6,$7,1,$8,$9 FROM digital_development_print_sheets WHERE source_id=$2
    RETURNING *
   ) SELECT inserted.*, u.display_name saved_by_name FROM inserted JOIN app_users u ON u.id=inserted.saved_by`,
   [sheetId,sourceId,input.round,input.documentVersion,savedAt,actor.actorId,parent?.sheet_id??null,JSON.stringify(snapshot),JSON.stringify(input.layers)])).rows[0]!;
   for(const original of originals)await db.query('INSERT INTO digital_development_print_sheet_files(sheet_id,attachment_id,sha256) VALUES($1,$2,$3)',[sheetId,original.attachment_id,original.sha256]);
   const result=summary(row),receipt={...result,basisToken:digest(snapshot)};
   await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'development_print_sheet_saved','digital_development',$4,$5)",
    [randomUUID(),actor.requestId,actor.actorId,sourceId,JSON.stringify({...result,parentSheetId:parent?.sheet_id??null})]);
   await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',[actor.actorId,command,key,hash,JSON.stringify(receipt)]);
   await db.query('COMMIT');return receipt;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
}

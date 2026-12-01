import {createHash} from 'node:crypto';
import type {PreparationMaterialRecord,PreparationResource,WarehouseReceiptContinuationPage,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import type {PreparationDB} from './preparation-material-repository.js';
import {ApplicationError} from '../platform/errors.js';

const stream=(resource:PreparationResource)=>`preparation:${resource.kind}:${resource.id}:`;
const pendingName=(resource:PreparationResource)=>stream(resource)+'fabric-receipt-pending';
const resumedPrefix=(resource:PreparationResource)=>stream(resource)+'fabric-receipt-resumed-row:';
export const originalReceiptCommand=(resource:PreparationResource)=>stream(resource)+'record';
const conflict=(message:string):never=>{throw new ApplicationError('CONFLICT',message,409);};
type PendingRow={payload_hash:string;response:{resource:PreparationResource;input:PreparationMaterialRecord}};
const remaining=(input:PreparationMaterialRecord,posted:readonly number[])=>Array.from(
 {length:Math.max(1,input.quantities.length)},(_,index)=>index).filter(index=>!posted.includes(index));

export async function preserveLegacyWarehouseReceipt(db:PreparationDB,actorId:string,resource:PreparationResource,key:string,hash:string,input:PreparationMaterialRecord){
 const pending=(await db.query<PendingRow>(
  'SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actorId,pendingName(resource),key])).rows[0];
 if(pending&&pending.payload_hash!==hash)conflict('操作标识已用于不同原收布内容');
 if(!pending)await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',
  [actorId,pendingName(resource),key,hash,JSON.stringify({resource,input})]);
 return {resource,key};
}

const continuationPageSize=25;
type Cursor={scope:string;at:string;command:string;key:string;rowIndex:number};
const invalidCursor=():never=>{throw new ApplicationError('VALIDATION_ERROR','原收布续办页已变化，请回到第一页重读。',400);};
function readCursor(value:string|undefined,scope:string,commands:readonly string[]):Cursor|null{
 if(!value)return null;
 try{
  const result=JSON.parse(Buffer.from(value,'base64url').toString()) as Cursor;
  if(result?.scope!==scope||typeof result.at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(result.at)||
     !Number.isFinite(Date.parse(result.at))||!commands.includes(result.command)||typeof result.key!=='string'||!result.key||result.key.length>128||
     !Number.isInteger(result.rowIndex)||result.rowIndex<0||result.rowIndex>=400)return invalidCursor();
  return result;
 }catch{return invalidCursor();}
}
/** One row is one original quantity. Filter by the authorized material before
 * pagination; ordinality and the unchanged command identity remain the write key. */
export async function pendingLegacyWarehouseReceiptPage(db:PreparationDB,actorId:string,resources:PreparationResource[],
 item:Pick<WarehouseReceiptWorkItem,'materialId'|'lineId'|'scopeRef'|'basis'>,cursor?:string):Promise<WarehouseReceiptContinuationPage>{
 const commands=resources.map(pendingName);
 const scope=createHash('sha256').update(JSON.stringify([actorId,commands,item.materialId,item.lineId,item.scopeRef,item.basis.unit])).digest('hex');
 const after=readCursor(cursor,scope,commands);
 const {rows}=await db.query<{key:string;command:string;at:string;response:PendingRow['response'];row_index:number}>(`WITH matching AS (
  SELECT p.key,p.command,p.created_at,p.response,(q.ordinality-1)::int AS row_index
  FROM digital_production_commands p
  CROSS JOIN LATERAL jsonb_array_elements(CASE
   WHEN jsonb_typeof(p.response->'input'->'quantities')='array' THEN
    CASE WHEN jsonb_array_length(p.response->'input'->'quantities')=0 THEN '[null]'::jsonb ELSE p.response->'input'->'quantities' END
   WHEN COALESCE(jsonb_typeof(p.response->'input'->'quantities'),'null')='null' THEN '[null]'::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY q(value,ordinality)
  WHERE p.actor_id=$1 AND p.command=ANY($2::text[])
   AND p.response->'input'->>'kind'='fabric_receipt' AND p.response->'input'->>'state' IN ('ready','partial')
   AND p.response->'input'->>'scopeRef'=$3
   AND (q.value='null'::jsonb OR (q.value->>'unit'=$4
    AND (q.value->>'materialId' IS NULL OR q.value->>'materialId'=$5)
    AND (q.value->>'lineId' IS NULL OR q.value->>'lineId'=$6)))
   AND NOT EXISTS(SELECT 1 FROM digital_production_commands done WHERE done.actor_id=p.actor_id AND done.key=p.key
    AND done.command=replace(p.command,':fabric-receipt-pending',':record'))
   AND NOT EXISTS(SELECT 1 FROM digital_production_commands posted WHERE posted.actor_id=p.actor_id AND posted.key=p.key
    AND posted.command=replace(p.command,':fabric-receipt-pending',':fabric-receipt-resumed-row:')||(q.ordinality-1)::text)
 ) SELECT key,command,response,row_index,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
 FROM matching WHERE $7::timestamptz IS NULL OR created_at<$7 OR (created_at=$7 AND (command,key,row_index)>($8::text,$9::text,$10::int))
 ORDER BY created_at DESC,command,key,row_index LIMIT $11`,[actorId,commands,item.scopeRef,item.basis.unit,item.materialId,item.lineId,
  after?.at??null,after?.command??null,after?.key??null,after?.rowIndex??null,continuationPageSize+1]);
 const visible=rows.slice(0,continuationPageSize),last=visible.at(-1);
 return {items:visible.map(({response,key,row_index:rowIndex})=>({resource:response.resource,key,rowIndex,
  row:response.input.quantities?.[rowIndex]??null,quantityCount:response.input.quantities?.length??0,
  occurredAt:response.input.occurredAt,note:response.input.note,evidenceIds:response.input.evidenceIds??[]})),
  nextCursor:last&&rows.length>continuationPageSize?Buffer.from(JSON.stringify({scope,at:last.at,command:last.command,key:last.key,rowIndex:last.row_index} satisfies Cursor)).toString('base64url'):null};
}

export async function pendingWarehouseReceiptOrigin(db:PreparationDB,actorId:string,resource:PreparationResource,key:string){
 const origin=(await db.query<PendingRow>(
  'SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actorId,pendingName(resource),key])).rows[0];
 if(!origin) return conflict('原未过账输入不存在或不在本人授权范围');
 const prior=(await db.query('SELECT 1 FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',
  [actorId,originalReceiptCommand(resource),key])).rowCount;
 if(prior)conflict('该原提交已办理，请读取当前原批，不要重复登记');
 const posted=(await db.query<{row_index:number}>(
  `SELECT (response->>'rowIndex')::int AS row_index FROM digital_production_commands
    WHERE actor_id=$1 AND key=$2 AND command LIKE $3`,[actorId,key,resumedPrefix(resource)+'%'])).rows;
 const original={...origin.response.input,quantities:origin.response.input.quantities??[]};
 return {resource,key,hash:origin.payload_hash,original,remainingRows:remaining(original,posted.map(row=>row.row_index))};
}

export async function recordWarehouseContinuationRow(db:PreparationDB,actorId:string,origin:{
 resource:PreparationResource;key:string;hash:string;rowIndex:number;
},nativeRequest:{resource:PreparationResource;key:string}){
 await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',
  [actorId,resumedPrefix(origin.resource)+origin.rowIndex,origin.key,origin.hash,JSON.stringify({rowIndex:origin.rowIndex,nativeRequest})]);
}

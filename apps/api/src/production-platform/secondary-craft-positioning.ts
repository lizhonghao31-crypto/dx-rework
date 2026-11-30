import type {PoolClient} from 'pg';
import type {SecondaryCraftDetail,SecondaryCraftPositioning} from '@dx-rework/contracts/secondary-craft-quotation';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import {craftStepIdentity} from '@dx-rework/contracts/digital-craft';
import {developmentCraftOptions} from '@dx-rework/contracts/digital-development';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {developmentDocumentSnapshot,type DevelopmentDocumentSnapshot} from './development-document-snapshot.js';

type Target=SecondaryCraftDetail['target'];
type Ref=QuotationAssembly['rows'][string];
export function positioningFileKind(mime:string){
 if(/^image\/(?:jpeg|png|webp|gif)$/.test(mime))return 'image' as const;
 if(mime==='application/pdf')return 'pdf' as const;
 return null;
}

async function bulkDesignSnapshot(db:PoolClient,target:Target,sourceId:string,orderId:string,ref:Ref|undefined){
 if(target.scopeId!==orderId||ref?.stage!=='bulk'||!ref.craftRef)return;
 // This deliberately does not infer the design version from the instruction
 // number, a newer source review, or the current technical document.
 const {rows}=await db.query<{document:InstructionDocument;design_version:unknown}>(`SELECT instruction.document,
   audit.after_state->'sourceVersion' AS design_version
  FROM digital_instruction_versions instruction JOIN audit_events audit
   ON audit.entity_type='digital_instruction' AND audit.entity_id=instruction.production_order_id::text
   AND audit.action='instruction_source_decisions' AND audit.after_state->'version'=to_jsonb(instruction.version)
   AND audit.after_state->'sourceRound'=to_jsonb(instruction.source_round)
   AND audit.after_state->'decisions' @> '[{"group":"craft","action":"adopt"}]'::jsonb
  WHERE instruction.production_order_id=$1 AND instruction.version=$2 AND instruction.source_round=$3
   AND instruction.order_snapshot->>'sourceId'=$4 LIMIT 2`,[orderId,target.sourceVersion,target.round,sourceId]);
 const saved=rows[0];
 if(rows.length!==1||!saved||typeof saved.design_version!=='number')return;
 const step=saved.document.craftSteps?.find(item=>`craft:bulk:${craftStepIdentity(item)}`===ref.sourceRef);
 if(!step?.specialCraft||step.specialCraft.id!==ref.craftRef.libraryId)return;
 const snapshot=await developmentDocumentSnapshot(db,sourceId,target.round,saved.design_version,true);
 return {snapshot,stepKey:`${craftStepIdentity(step)}:${step.specialCraft.version}`};
}

export async function readSecondaryCraftPositioning(db:PoolClient,target:Target,sourceId:string|null,orderId:string|null,ref:Ref|undefined){
 const originalOwners=new Map<string,string>();
 let snapshot:DevelopmentDocumentSnapshot|undefined;
 let stepKey:string|undefined;
 if(sourceId&&target.stage==='development'&&target.scopeId===sourceId)
  snapshot=await developmentDocumentSnapshot(db,sourceId,target.round,target.sourceVersion,true);
 else if(sourceId&&orderId&&target.stage==='bulk'){
  const bulk=await bulkDesignSnapshot(db,target,sourceId,orderId,ref);
  snapshot=bulk?.snapshot;stepKey=bulk?.stepKey;
 }
 if(!snapshot)return {snapshot,positioning:null,originalOwners};
 const document=snapshot.document;
 if(ref?.kind==='craft'&&ref.stage==='development'&&target.stage==='development'&&ref.sourceRef.startsWith('craft:')){
  const key=ref.sourceRef.slice('craft:'.length);
  if(key==='外洗')stepKey=document.washing==='外洗'?key:undefined;
  else stepKey=developmentCraftOptions(document).find(row=>ref.craftRef?row.key.startsWith(`${key}:`):row.key===key)?.key;
 }
 const requirements=stepKey?document.craftRequirements?.filter(row=>row.stepKey===stepKey)??[]:[];
 // Frozen development requirement IDs are already scoped to this quote row.
 // The file category and binding still have to match the exact design snapshot.
 const owned=target.stage==='development'?target.attachmentIds:[];
 const ids=[...new Set([...owned,...(requirements.length===1?requirements[0]!.attachmentIds:[])])];
 const boardIds=new Set(document.files.filter(file=>file.kind==='工艺开发板').map(file=>file.attachmentId));
 const selected=ids.filter(id=>boardIds.has(id));
 const files:SecondaryCraftPositioning['files']=[];
 if(selected.length){
  // The published child document proves membership in the exact step. The
  // immutable inheritance row proves whose physical file that reference reads.
  const inherits=target.stage==='development'&&Boolean((await db.query("SELECT to_regclass('digital_development_inherited_files') AS relation")).rows[0]?.relation);
  const {rows}=await db.query<{attachment_id:string;original_filename:string;mime_type:string;entity_id:string}>(`SELECT a.attachment_id,a.original_filename,a.mime_type,a.entity_id
    FROM attachments a
    WHERE a.attachment_id=ANY($1::uuid[]) AND a.status='ready' AND a.entity_type='digital_development'
     AND ((a.entity_id=$2::uuid::text AND EXISTS(SELECT 1 FROM digital_development_attachment_bindings b
           WHERE b.attachment_id=a.attachment_id AND b.source_id=$2::uuid))
       ${inherits?`OR EXISTS(SELECT 1 FROM digital_development_inherited_files f WHERE f.source_id=$2::uuid
         AND f.attachment_id=a.attachment_id AND f.original_source_id::text=a.entity_id)`:''})`,[selected,snapshot.sourceId]);
  const byId=new Map(rows.map(row=>[row.attachment_id,row]));
  for(const attachmentId of selected){
   const file=byId.get(attachmentId),kind=file&&positioningFileKind(file.mime_type);
   if(file&&kind){files.push({attachmentId,filename:file.original_filename,kind});originalOwners.set(attachmentId,file.entity_id);}
  }
 }
 return {snapshot,positioning:{sourceId:snapshot.sourceId,round:snapshot.roundNumber,documentVersion:snapshot.documentVersion,files},originalOwners};
}

import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {noteCommentTimeAvailability} from './development-comment-time.js';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {DEVELOPMENT_TECHNICAL_RULE,TechnicalSizeTableSchema,TechnicalArtifactBodySchema,technicalMakingDocument,type EffectiveTechnicalEvidence,type TechnicalArtifact} from '@dx-rework/contracts/digital-development-technical';
import {developmentDocumentRow} from './development-round-repository.js';

export type TechnicalDB=Pick<Pool|PoolClient,'query'>;
export async function technicalEvidenceAvailable(db:TechnicalDB){const row=(await db.query("SELECT to_regclass('digital_development_technical_enrollments') AS relation,to_regclass('digital_development_comment_times') AS comment_times")).rows[0];noteCommentTimeAvailability(db,Boolean(row?.comment_times));return Boolean(row?.relation);}
export async function technicalEnrollment(db:TechnicalDB,sourceId:string){return await technicalEvidenceAvailable(db)?(await db.query('SELECT * FROM digital_development_technical_enrollments WHERE source_id=$1',[sourceId])).rows[0]??null:null;}
export function technicalDocumentFingerprint(d:DevelopmentDocument):string {
 // Packing wording and commercial prices are not a new technical revision.
 const value={unit:d.unit,sizes:d.sizes,measurements:d.measurements,craft:d.craft,washing:d.washing,
  interlining:d.interlining,placketInterlining:d.placketInterlining,stitchDensity:d.stitchDensity,
  materials:d.materials.map(m=>({id:m.materialId,category:m.category,name:m.name,specification:m.specification,width:m.width,weight:m.weight,composition:m.composition,color:m.color})).sort((a,b)=>a.id.localeCompare(b.id))};
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
type ArtifactRow={artifact_set_id:string;version:number;source_id:string;round_number:number;scope_ref:string;task_id:string;document_version:number;status:'draft'|'published';body:unknown;created_by:string;created_at:string|Date};
export function technicalArtifactDto(row:ArtifactRow):TechnicalArtifact {
 return {artifactSetId:row.artifact_set_id,version:row.version,sourceId:row.source_id,roundNumber:row.round_number,scopeRef:row.scope_ref,
  taskId:row.task_id,documentVersion:row.document_version,status:row.status,body:TechnicalArtifactBodySchema.parse(row.body),createdBy:row.created_by,createdAt:new Date(row.created_at).toISOString()};
}
export async function publishedTechnicalArtifact(db:TechnicalDB,sourceId:string,round:number,scope='整款'){
 if(!await technicalEvidenceAvailable(db))return null;
 const own=(await db.query(`SELECT v.* FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
  ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version WHERE h.source_id=$1 AND h.round_number=$2 AND h.scope_ref=$3`,[sourceId,round,scope])).rows[0];
 if(own)return {row:own,artifact:technicalArtifactDto(own)};
 const inherited=(await db.query(`SELECT v.*,i.adopted_document_fingerprint FROM digital_development_artifact_inheritances i JOIN digital_development_artifact_versions v
  ON v.artifact_set_id=i.artifact_set_id AND v.version=i.artifact_version WHERE i.source_id=$1 AND i.round_number=$2 AND i.scope_ref=$3`,[sourceId,round,scope])).rows[0];
 return inherited?{row:{...inherited,document_fingerprint:inherited.adopted_document_fingerprint},artifact:{...technicalArtifactDto(inherited),inheritedFrom:{sourceId:inherited.source_id,roundNumber:inherited.round_number}}}:null;
}
export type PublishedPattern = Awaited<ReturnType<typeof publishedTechnicalArtifact>>;
// Only consecutive, audited usage saves can carry a completed positioning
// drawing forward. A PLT republication breaks this chain even for the same task.
export async function positionApplies(db:TechnicalDB,artifact:TechnicalArtifact,position?:{artifactSetId:string;artifactVersion:number}){
 if(position?.artifactSetId!==artifact.artifactSetId||!Number.isSafeInteger(position.artifactVersion)||position.artifactVersion<1)return false;
 if(position.artifactVersion===artifact.version)return true;
 if(position.artifactVersion>artifact.version)return false;
 const result=await db.query(`SELECT count(DISTINCT v.version)::int n FROM digital_development_artifact_versions v
   JOIN audit_events a ON a.entity_type='digital_development' AND a.entity_id=$1::uuid::text AND a.action='development_pattern_usages_saved'
    AND a.after_state->>'artifactSetId'=v.artifact_set_id::text AND a.after_state->>'version'=v.version::text
    AND a.before_state->>'version'=(v.version-1)::text
   WHERE v.source_id=$1 AND v.artifact_set_id=$2 AND v.round_number=$3 AND v.scope_ref='整款'
    AND v.status='published' AND v.version>$4 AND v.version<=$5`,
  [artifact.sourceId,artifact.artifactSetId,artifact.roundNumber,position.artifactVersion,artifact.version]);
 return result.rows[0]?.n===artifact.version-position.artifactVersion;
}

export function publishedMaterialUsages(pattern:PublishedPattern){
 const uses=new Map<string,TechnicalArtifact['body']['consumptionRows'][number]|null>();
 if(pattern?.artifact.status==='published'){
  for(const row of pattern.artifact.body.consumptionRows){
   uses.set(row.materialId,uses.has(row.materialId)?null:row);
  }
 }
 return (materialId:string,unit:string)=>{
  const row=uses.get(materialId);
  return unit&&row?.unit===unit&&row.consumption!==''?row:undefined;
 };
}

// Keep the PLT, consumption and pricing reference immutable. Each size edit
// belongs to this source, round, scope and exact published pattern.
export async function currentSizedPattern(db:TechnicalDB,sourceId:string,round:number,scope='整款'){
 const pattern=await publishedTechnicalArtifact(db,sourceId,round,scope);
 if(!pattern)return null;
 const {artifact}=pattern;
 const saved=(await db.query(`SELECT after_state FROM audit_events WHERE entity_type='digital_development'
   AND entity_id=$1 AND action='development_pattern_sizes_saved' AND after_state->>'roundNumber'=$2
   AND after_state->>'scopeRef'=$3 AND after_state->>'artifactSetId'=$4 AND after_state->>'artifactVersion'=$5
   ORDER BY (after_state->>'revision')::integer DESC LIMIT 1`,
  [sourceId,String(round),scope,artifact.artifactSetId,String(artifact.version)])).rows[0]?.after_state;
 const table=saved?TechnicalSizeTableSchema.parse(saved.table):artifact.body.baseSizeTable;
 return {...pattern,sizeRevision:Number(saved?.revision??0),artifact:{...artifact,body:{...artifact.body,baseSizeTable:table}}};
}

// A process or wash change alone does not change the pattern. Check the
// immutable source before discounting those two fields, including old hashes.
export async function matchesPatternSource(db:TechnicalDB,sourceId:string,round:number,document:DevelopmentDocument,pattern:NonNullable<PublishedPattern>){
 const expected=pattern.row.document_fingerprint;
 if(expected===technicalDocumentFingerprint(document))return true;
 const original=pattern.artifact.inheritedFrom
  ?(await db.query(round===1?'SELECT document FROM digital_development_documents WHERE source_id=$1':'SELECT document FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',round===1?[sourceId]:[sourceId,round])).rows[0]
  :await developmentDocumentSnapshot(db,sourceId,round,pattern.artifact.documentVersion);
 if(!original?.document)return false;
 // The designer owns accessory quantities. Only ignore those rows when the
 // immutable artifact and the currently selected fabrics still agree.
 const prior:DevelopmentDocument=original.document;
 const materials=[...document.materials.filter(m=>m.category!=='辅料'),...prior.materials.filter(m=>m.category==='辅料')];
 return expected===technicalDocumentFingerprint({...document,materials,craft:prior.craft,washing:prior.washing});
}

/** Only the published technical basis can make a pattern quantity effective. */
export async function effectivePatternUsages(db:TechnicalDB,sourceId:string,round:number,document:DevelopmentDocument,pattern:PublishedPattern){
 return publishedMaterialUsages(pattern&&await matchesPatternSource(db,sourceId,round,document,pattern)?pattern:null);
}

/** Measurement actions use the technical table, while the original design document remains immutable. */
export async function technicalMeasurementDocument(db:TechnicalDB,sourceId:string,round:number,document:DevelopmentDocument){
 if(!await technicalEnrollment(db,sourceId))return {document,artifactRef:null,pattern:null};
 const current=await currentSizedPattern(db,sourceId,round);if(!current)return null;
 const table=current.artifact.body.baseSizeTable;
 return {document:technicalMakingDocument(document,table),pattern:current,artifactRef:{id:current.artifact.artifactSetId,version:current.artifact.version}};
}

/** Canonical technical validity. Consumers may add their own material/action gates, never replace this decision. */
export async function effectiveTechnicalEvidence(db:TechnicalDB,sourceId:string,round:number,scope='整款',targetCustomerCode?:string):Promise<EffectiveTechnicalEvidence>{
 const result:EffectiveTechnicalEvidence={sourceId,roundNumber:round,scopeRef:scope,revision:'',state:'unknown',reasonCodes:[],customerCode:null,finalCommentRef:null,reviewRef:null,artifactRef:null};
 const enrolled=await technicalEnrollment(db,sourceId);
 if(!enrolled){result.reasonCodes=['LEGACY_TECHNICAL_BASIS_UNKNOWN'];result.revision=`legacy:${sourceId}:${round}:${scope}`;return result;}
 const comment=(await db.query(`SELECT * FROM digital_development_final_comments WHERE source_id=$1 AND round_number=$2 AND scope_ref=$3 AND is_final ORDER BY version DESC LIMIT 1`,[sourceId,round,scope])).rows[0];
 const current=await currentSizedPattern(db,sourceId,round,scope);
 const document=await developmentDocumentRow(db,sourceId,round);
 const review=comment?(await db.query(`SELECT q.review_id,q.task_id,q.final_comment_id,r.version,r.decision,r.artifact_set_id,r.artifact_version
  FROM digital_development_size_review_requests q LEFT JOIN digital_development_size_review_results r USING(review_id)
  WHERE q.final_comment_id=$1`,[comment.comment_id])).rows[0]:null;
 if(comment){result.finalCommentRef={id:comment.comment_id,version:comment.version};result.customerCode=comment.customer_code;}
 if(review)result.reviewRef={id:review.review_id,version:review.version??1};
 if(current)result.artifactRef={id:current.artifact.artifactSetId,version:current.artifact.version};
 if(!current)result.reasonCodes.push('MISSING_TECHNICAL_ARTIFACT');
 else {
  if(!document?.document||!await matchesPatternSource(db,sourceId,round,document.document,current))result.reasonCodes.push('TECHNICAL_SOURCE_CHANGED');
  const files=current.artifact.body.pltAttachmentIds;
  const ready=(await db.query("SELECT count(*)::int AS n FROM attachments WHERE attachment_id=ANY($1::uuid[]) AND status='ready' AND mime_type='application/octet-stream'",[files])).rows[0].n;
  if(!files.length||ready!==files.length)result.reasonCodes.push('TECHNICAL_FILE_UNAVAILABLE');
 }
 if(!comment)result.reasonCodes.push('NO_FINAL_CUSTOMER_COMMENT');
 else if(comment.decision!=='approved')result.reasonCodes.push('CUSTOMER_CHANGES_REQUIRED');
 if(comment&&targetCustomerCode!==undefined&&comment.customer_code!==targetCustomerCode)result.reasonCodes.push('CUSTOMER_BASIS_MISMATCH');
 result.state=!result.reasonCodes.length?'effective':result.reasonCodes.includes('TECHNICAL_SOURCE_CHANGED')?'superseded':result.reasonCodes.some(r=>['NO_FINAL_CUSTOMER_COMMENT','CUSTOMER_CHANGES_REQUIRED','CUSTOMER_BASIS_MISMATCH'].includes(r))?'pending_customer':'unknown';
 result.revision=createHash('sha256').update(JSON.stringify({rule:DEVELOPMENT_TECHNICAL_RULE,sourceId,round,scope,comment:result.finalCommentRef,review:result.reviewRef,artifact:result.artifactRef,reasons:result.reasonCodes,...(current?.sizeRevision?{sizeRevision:current.sizeRevision}:{})})).digest('hex');
 return result;
}

/** Reuse only a real published, technically unchanged original group. No file is uploaded again. */
export async function inheritTechnicalArtifact(db:TechnicalDB,actorId:string,sourceId:string,round:number,parentSourceId:string,parentRound:number,at:string){
 if(!await technicalEnrollment(db,sourceId))return;
 const parent=await currentSizedPattern(db,parentSourceId,parentRound),current=await developmentDocumentRow(db,sourceId,round);
 if(!parent||!current?.document)return;
 const fingerprint=technicalDocumentFingerprint(current.document),original=await developmentDocumentRow(db,parentSourceId,parentRound);
 if(parent.row.document_fingerprint!==fingerprint&&(!original?.document||technicalDocumentFingerprint(technicalMakingDocument(original.document,parent.artifact.body.baseSizeTable))!==fingerprint))return;
 if(sourceId!==parentSourceId&&!(await db.query('SELECT 1 FROM digital_development_revision_sources WHERE source_id=$1 AND parent_source_id=$2',[sourceId,parentSourceId])).rowCount)return;
 const inherited=await db.query(`INSERT INTO digital_development_artifact_inheritances(source_id,round_number,scope_ref,artifact_set_id,artifact_version,created_by,created_at,adopted_document_fingerprint)
  VALUES($1,$2,'整款',$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[sourceId,round,parent.artifact.artifactSetId,parent.artifact.version,actorId,at,fingerprint]);
 // Freeze the effective table when a new round explicitly inherits the original PLT.
 // Do not follow later edits across rounds or attribute them to the old artifact.
 if(inherited.rowCount&&parent.sizeRevision){
  await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
   VALUES($1,$2,$3,'development_pattern_sizes_saved','digital_development',$4,$5)`,
   [randomUUID(),randomUUID(),actorId,sourceId,JSON.stringify({roundNumber:round,scopeRef:'整款',artifactSetId:parent.artifact.artifactSetId,
    artifactVersion:parent.artifact.version,revision:1,at,table:parent.artifact.body.baseSizeTable,
    inheritedFrom:{sourceId:parentSourceId,roundNumber:parentRound,revision:parent.sizeRevision}})]);
 }
 if(sourceId!==parentSourceId)for(const id of parent.artifact.body.pltAttachmentIds)
  await db.query(`INSERT INTO digital_development_inherited_files(source_id,attachment_id,original_source_id,inherited_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[sourceId,id,parent.artifact.sourceId,actorId]);
}

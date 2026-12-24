import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import type {AttachmentService} from '../../apps/api/src/tools/attachments.js';
import type {FakeObjectStorage} from '../../apps/api/src/tools/storage.js';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {publishedTechnicalArtifact,technicalEnrollment} from '../../apps/api/src/production-platform/development-technical-repository.js';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
/** Production-focused prerequisite only. Native publication and customer approval are real; physical sample work is not claimed.
 * If no private storage is supplied, ready file metadata is an explicit fixture like its existing ready image prerequisites.
 * The dedicated development-technical PostgreSQL suite exercises the actual intent/storage/finalize/download pipeline. */
export async function publishedTechnicalFixture(db:Pool,root:TrustedActorContext,sourceId:string,document:DevelopmentDocument,documentVersion:number,workerId:string,attachments?:AttachmentService,storage?:Pick<FakeObjectStorage,'writeImmutable'>,roundNumber=1,consumptionRows?:{materialId:string;unit:string;consumption:string}[],action:'save'|'publish'='publish'){
 if(!await technicalEnrollment(db,sourceId))return null;
 const prior=await publishedTechnicalArtifact(db,sourceId,roundNumber);if(prior)return {artifactSetId:prior.artifact.artifactSetId,version:prior.artifact.version};
 const tasks=new DigitalProductionTaskService(db),client=await db.connect();let taskId:string;
 try{await client.query('BEGIN');const existing=(await client.query(`SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind='development_pattern' AND t.state='ready' ORDER BY t.created_at DESC LIMIT 1`,[sourceId,roundNumber])).rows[0];
  if(existing)taskId=existing.task_id;else{const occurrence=(await client.query("SELECT coalesce(max(t.occurrence),0)+1 AS n FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_pattern'",[sourceId])).rows[0].n;
   const task=await tasks.createWithClient(client,root,{resource:{kind:'source',id:sourceId},kind:'development_pattern',routeId:randomUUID(),routeVersion:roundNumber,occurrence,assigneeId:workerId});taskId=task.taskId;
   await tasks.setConditionWithClient(client,root,taskId,'materials_ready',true,undefined,'TEST production fixture: material prerequisite');
   await tasks.setConditionWithClient(client,root,taskId,'handover_received',true,undefined,'TEST production fixture: actual handover prerequisite');}
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 const bytes=Buffer.from('IN;SP1;PU0,0;PD10,10;SP0;'),sha256=createHash('sha256').update(bytes).digest('hex'),execution=new DevelopmentExecutionService(db,true),technical=new DevelopmentTechnicalService(db,true);let plt:string;
 if(attachments&&storage){const intent=await attachments.createTechnicalPlotUploadIntent(root,sourceId,taskId,{filename:'TEST-prerequisite.plt',mimeType:'application/octet-stream',sizeBytes:bytes.length,sha256});plt=intent.attachmentId;await execution.recordUploadPurpose(root,sourceId,plt,'纸样成果',taskId);await storage.writeImmutable(intent.objectKey,bytes,{mimeType:'application/octet-stream',sha256});await attachments.finalize(root,plt);}
 else{plt=randomUUID();await db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,'TEST-prerequisite.plt','application/octet-stream',$3,$4,$5,'ready',CURRENT_TIMESTAMP)",[plt,`TEST-ready-plot/${plt}`,bytes.length,sha256,root.actorId]);await execution.recordUploadPurpose(root,sourceId,plt,'纸样成果',taskId);}
 return technical.saveArtifact(root,sourceId,{taskId,expectedDocumentVersion:documentVersion,expectedVersion:0,scopeRef:'整款',action,body:{pltAttachmentIds:[plt],consumptionRows:consumptionRows??document.materials.filter(m=>m.category!=='辅料'&&m.name.trim()).map(m=>({materialId:m.materialId,unit:'米',consumption:'1'})),baseSizeTable:{unit:document.unit,baseSize:document.sampleSize,sizes:document.sizes,measurements:document.measurements.map(m=>({pointId:randomUUID(),name:m.name,values:m.values,tolerance:'',method:''})),gradingNote:'TEST explicit native production prerequisite',templateRef:null},note:'TEST production fixture prerequisite',basedOnFinalComment:null}},randomUUID());
}
export async function confirmedTechnicalFixture(db:Pool,root:TrustedActorContext,sourceId:string,document:DevelopmentDocument,documentVersion:number,workerId:string,attachments?:AttachmentService,storage?:Pick<FakeObjectStorage,'writeImmutable'>,roundNumber=1){
 if(!await technicalEnrollment(db,sourceId)){await new DevelopmentExecutionService(db,true).customerSample(root,sourceId,{routeVersion:roundNumber,note:'TEST historical customer confirmation'},randomUUID());return;}
 await publishedTechnicalFixture(db,root,sourceId,document,documentVersion,workerId,attachments,storage,roundNumber);const technical=new DevelopmentTechnicalService(db,true),state=await technical.read(root,sourceId,roundNumber);
 await technical.recordComment(root,sourceId,{roundNumber,scopeRef:'整款',expectedVersion:state.comments[0]?.version??0,isFinal:true,decision:'approved',text:'TEST approved sample prerequisite',evidenceRefs:[],evidenceNote:'TEST fixture condition for downstream production tests',occurredAt:null},randomUUID());
}

// Reconstruct a pre-change request for original-record and timing regressions
// only. Current business fixtures use the real comment command above.
export async function priorSizeRequest(pool:Pool,actor:TrustedActorContext,commentId:string){
 const db=await pool.connect(),tasks=new DigitalProductionTaskService(pool);
 try{
  await db.query('BEGIN');
  const c=(await db.query('SELECT * FROM digital_development_final_comments WHERE comment_id=$1 AND is_final',[commentId])).rows[0];
  const origin=(await db.query(`SELECT t.route_instance_id,a.assignee_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
   WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind='development_pattern' ORDER BY t.created_at LIMIT 1`,[c.source_id,c.round_number])).rows[0];
  const task=await tasks.createWithClient(db,actor,{resource:{kind:'source',id:c.source_id},kind:'development_size_review',
   routeId:origin.route_instance_id,routeVersion:c.round_number,occurrence:1,assigneeId:origin.assignee_id});
  const artifact=await publishedTechnicalArtifact(db,c.source_id,c.round_number,c.scope_ref);
  await db.query(`INSERT INTO digital_development_size_review_requests(review_id,task_id,source_id,round_number,scope_ref,final_comment_id,final_comment_version,requested_artifact_set_id,requested_artifact_version,requested_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),task.taskId,c.source_id,c.round_number,c.scope_ref,c.comment_id,c.version,artifact?.artifact.artifactSetId??null,artifact?.artifact.version??null,c.recorded_at]);
  await tasks.refreshDevelopmentDeadlineWithClient(db,actor,task.taskId);
  await db.query('COMMIT');return task.taskId;
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}

export async function priorSizeResult(pool:Pool,actor:TrustedActorContext,taskId:string,note:string){
 const db=await pool.connect(),tasks=new DigitalProductionTaskService(pool);
 try{
  await db.query('BEGIN');
  await db.query(`INSERT INTO digital_development_size_review_results(review_id,decision,artifact_set_id,artifact_version,note,reviewed_by,reviewed_at)
   SELECT review_id,'reuse',requested_artifact_set_id,requested_artifact_version,$2,$3,requested_at
   FROM digital_development_size_review_requests WHERE task_id=$1`,[taskId,note,actor.actorId]);
  await tasks.setConditionWithClient(db,actor,taskId,'business_recorded',true,undefined,note);
  await tasks.completeWithClient(db,actor,taskId,{note},randomUUID());
  await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}

// Old released versions could contain technical accessory quantities. Build only
// this immutable test input. Current paper writes must still reject these rows.
export async function legacyPatternRows(db:Pool,artifactSetId:string,version:number,rows:{materialId:string;unit:string;consumption:string}[]){
 const result=await db.query(`WITH saved AS (
  INSERT INTO digital_development_artifact_versions
   (artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
  SELECT artifact_set_id,version+1,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,
   jsonb_set(body,'{consumptionRows}',$3::jsonb),created_by,created_at
  FROM digital_development_artifact_versions WHERE artifact_set_id=$1 AND version=$2 AND status='published'
  RETURNING artifact_set_id,version
 ) UPDATE digital_development_artifact_heads h SET current_version=s.version,published_version=s.version
   FROM saved s WHERE h.artifact_set_id=s.artifact_set_id AND h.current_version=$2`,[artifactSetId,version,JSON.stringify(rows)]);
 if(result.rowCount!==1)throw Error('TEST missing published legacy pattern');
}

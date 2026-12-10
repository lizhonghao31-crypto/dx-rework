import type {Pool,PoolClient} from "pg";
import {TechnicalArtifactBodySchema} from "@dx-rework/contracts/first-development-paper";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";

type Actor=TrustedActorContext;
const role="pattern_room_tail_inspector",kind="development_tail_check";
const missing=():never=>{throw new ApplicationError("NOT_FOUND","尾查在本人原任务范围外",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
type TailScope={task_id:string;state:string;route_instance_id:string;designer_id:string;version:number;
 document:unknown;design_style_no:string;entered_at:Date|null};
type TechnicalRow={artifact_set_id:string;version:number;document_version:number;document_fingerprint:string;body:unknown};

export class FirstDevelopmentTailCheck{
 constructor(private readonly pool:Pool){}
 private async scope(db:PoolClient,actor:Actor,source:string,id:string,lock:boolean):Promise<TailScope>{
  if(!actor.actorRoles.includes(role)||!actor.authorizationCapabilities?.includes("todo:view")||
    !await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return missing();
  const rows=(await db.query<TailScope>(`SELECT t.task_id,t.state,t.route_instance_id,t.entered_at,s.created_by designer_id,
   d.version,d.document,s.design_style_no
   FROM digital_production_task_access a JOIN digital_production_tasks t ON t.task_id=a.task_id
   JOIN digital_production_sources s ON s.source_id=a.source_id
   JOIN digital_development_documents d ON d.source_id=a.source_id AND d.status='published'
   JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
   JOIN digital_production_tasks sewing ON sewing.task_id=edge.predecessor_id AND sewing.route_instance_id=t.route_instance_id
    AND sewing.node_key='development_sewing' AND sewing.route_version=1 AND sewing.occurrence=1 AND sewing.state='completed'
   JOIN digital_development_route_facts f ON f.task_id=sewing.task_id AND f.source_id=a.source_id
    AND f.route_version=1 AND f.kind='车板完成'
   WHERE a.source_id=$1 AND t.task_id=$2 AND a.assignee_id=$3 AND a.production_order_id IS NULL
    AND a.required_role=$4 AND a.task_kind=$5 AND t.route_version=1 AND t.occurrence=1 AND t.state='ready'
   ${lock?"FOR UPDATE OF a,t":""}`,[source,id,actor.actorId,role,kind])).rows;
  if(rows.length!==1)return missing();
  return rows[0]!;
 }
 private async technical(db:PoolClient,source:string,task:TailScope,lock=false){
  const row=(await db.query<TechnicalRow>(`SELECT v.artifact_set_id,v.version,v.document_version,v.document_fingerprint,v.body
    FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
      ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
    WHERE h.source_id=$1 AND h.round_number=1 AND h.scope_ref='整款' AND v.status='published' ${lock?"FOR SHARE OF h":""}`,[source])).rows[0]
    ??conflict("请先核对已发布的本轮技术尺寸");
  if(row.document_version!==task.version||row.document_fingerprint!==technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(task.document)))
    conflict("当前技术尺寸与原开发版不一致");
  const table=TechnicalArtifactBodySchema.parse(row.body).baseSizeTable;
  if(!table.sizes.length||!table.measurements.length)conflict("本轮已发布纸样缺有效尺寸表");
  return {artifact:{id:row.artifact_set_id,version:row.version},table};
 }
 private async client<T>(run:(db:PoolClient)=>Promise<T>){
  const db=await this.pool.connect();try{return await run(db);}finally{db.release();}
 }
 read(actor:Actor,source:string,id:string){
  return this.client(async db=>{
   await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   try{
    const t=await this.scope(db,actor,source,id,false);
    const measurementBasis=await this.technical(db,source,t);
    await db.query("COMMIT");
    return {sourceId:source,taskId:id,designStyleNo:t.design_style_no,state:t.state,measurementBasis};
   }catch(error){await db.query("ROLLBACK");throw error;}
  });
 }
}

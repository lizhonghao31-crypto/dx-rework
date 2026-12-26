import {stockNeed,resizeStock} from './accessory-stock-plan.js';
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {Pool,PoolClient} from 'pg';
import {DevelopmentDocumentSchema,developmentMaterialPublishIssues,developmentPreparationQuantityIssues,isDevelopmentMaterialPlaceholder,type ChangeProductionMaterial,type DevelopmentDocument,type DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {validateAuxiliaryReferences} from '../access/auxiliary-catalog-service.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {validateDevelopmentMaterialPlan,withDevelopmentMaterialLineTotal} from './development-document-format.js';
import {validateDevelopmentMaterialSuppliers} from './development-material-suppliers.js';
import {currentDevelopmentMaterialRow} from "./development-current-materials.js";
import {developmentDocumentRow,readDevelopmentWorkbenchBasics} from './development-round-repository.js';
import {productionImpact} from "./production-change-impact.js";
import {productionLines,productionMaterialScopes,productionScope} from './production-change-scope.js';
import {DevelopmentRouteService} from './development-route-service.js';
import {DigitalProductionTaskService} from './task-service.js';
import {materialReadiness} from './development-material-readiness.js';
function fail(message:string):never{throw new ApplicationError("DEVELOPMENT_CONFLICT",message,409);}
type Change={field:string;before:string;after:string;materialId?:string;previousId?:string;lineIds?:string[]};
export async function appendProductionChange(db:PoolClient,actor:TrustedActorContext,sourceId:string,
 input:{roundNumber:number;expectedDocumentVersion:number},document:DevelopmentDocument,reason:string,changes:Change[]){
 const before=input.expectedDocumentVersion,round=input.roundNumber,id=randomUUID(),eventId=randomUUID();
 const notes=await readDevelopmentWorkbenchBasics(db,sourceId,round,before);
 if(notes&&document.workbenchSheet)document.workbenchSheet={...document.workbenchSheet,brand:notes.brand,referenceNote:notes.referenceNote};
 const version=(await db.query(`SELECT greatest($2::integer,
    (SELECT max(document_version) FROM digital_development_rounds WHERE source_id=$1),
    (SELECT max(document_version) FROM digital_development_amendments WHERE source_id=$1))::int+1 AS v`,[sourceId,before])).rows[0].v as number;
 await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
    VALUES($1,$2,$3,'development_designer_correction','digital_development',$4,$5,$6)`,
   [eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({version:before}),JSON.stringify({version,round,changes,reason})]);
 await db.query(`INSERT INTO digital_development_amendments(amendment_id,source_id,round_number,document_version,base_document_version,
   amendment_kind,correction_event_id,document,reason,changes,published_by)
   VALUES($1,$2,$3,$4,$5,'designer_correction',$6,$7,$8,$9,$10)`,
   [id,sourceId,round,version,before,eventId,JSON.stringify(document),reason,JSON.stringify(changes),actor.actorId]);
 return {sourceId,roundNumber:round,version};
}
export async function currentProductionBasis(db:PoolClient,sourceId:string,input:{roundNumber:number;expectedDocumentVersion:number}){
 const basis=await developmentDocumentRow(db,sourceId);
 if(!basis?.document||basis.status!=='published'||basis.round_number!==input.roundNumber||basis.latest_round_number!==input.roundNumber||basis.version!==input.expectedDocumentVersion)
   fail('当前资料版本或轮次已变化，请重新打开原单核对。未覆盖已有记录');
 const orderId=(await db.query("SELECT production_order_id FROM digital_production_orders WHERE source_id=$1 FOR UPDATE",[sourceId])).rows[0]?.production_order_id??null;
 const original=basis.document as DevelopmentDocument;
 return {original,document:structuredClone(original),orderId};
}
async function followUp(db:PoolClient,pool:Pool,actor:TrustedActorContext,id:string,round:number){
 const route=new DevelopmentRouteService(pool);
 await route.releaseSewing(db,actor,id);
 const waiting=(await db.query(`SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   WHERE a.source_id=$1 AND t.route_version=$2 AND t.state IN('pending','ready','blocked') AND a.task_kind IN ('development_pattern','development_cutting','development_sewing')`,[id,round])).rowCount;

 const ready=await materialReadiness(db,id,round);
 const checks=(await db.query(`SELECT t.task_id,t.state,t.route_instance_id,a.assignee_id,a.task_kind,
    EXISTS(SELECT 1 FROM digital_development_execution_facts f WHERE f.task_id=t.task_id AND f.payload->>'productionChange'='true') AS added
    FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
    WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind IN('development_materials','development_material_recheck','development_material_supply')
    AND t.state<>'cancelled' ORDER BY t.created_at DESC`,[id,round])).rows;
 const active=checks.find(t=>t.state!=="completed");
 if(!ready.materials.some(m=>m.required&&!m.available)){
   if(active?.added)await new DigitalProductionTaskService(pool).retireProductionRecheck(db,actor,id,round,active.task_id);
   return;
 }
 if(active||!waiting)return;
 const prior=checks.find(t=>t.task_kind!=='development_material_supply'&&t.assignee_id&&t.state==='completed');
 if(!prior)return;
 const occurrence=(await db.query(`SELECT greatest(coalesce(max(t.occurrence),0)+1,$2::int) AS n FROM digital_production_tasks t
    JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_material_recheck'`,[id,round])).rows[0].n;
 const task=await new DigitalProductionTaskService(pool).createWithClient(db,actor,{resource:{kind:'source',id},kind:'development_material_recheck',
   routeId:prior.route_instance_id,routeVersion:round,occurrence,assigneeId:prior.assignee_id});
 await db.query(`INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id) VALUES($1,$2,$3,'补料复核',$4,$5)`,
 [randomUUID(),id,task.taskId,JSON.stringify({supplemental:true,productionChange:true,priorTaskId:prior.task_id,note:'核对设计师变更的材料'}),actor.actorId]);
}
export async function changeProductionMaterial(db:PoolClient,pool:Pool,actor:TrustedActorContext,sourceId:string,input:ChangeProductionMaterial){
 const {orderId,document,original}=await currentProductionBasis(db,sourceId,input);
 const current=await currentDevelopmentMaterialRow(db,sourceId);
 if(current?.convertedPreorder){
   original.materials=current.document.materials;
   document.materials=structuredClone(original.materials);
 }
 const lines=await productionLines(db,orderId);
 const impact=await productionImpact(db,sourceId,orderId);
 if(impact.preview!==input.preview){
  const stock=input.action!=='增加'&&impact.inventory?.find(s=>s.materialId===input.materialId);
  if(stock)fail('原记录已变化，已发 '+stock.issued+stock.unit+'、未发留用 '+stock.held+stock.unit+'，请刷新后核对');
  fail("投料、收发、实裁或审批记录有变化，请刷新核对后再提交。未覆盖原记录");
 }
 if(!isDeepStrictEqual(lines,input.lines))fail('PO 或件数有变动，请刷新后再提交');
 const index=input.action==='增加'?-1:original.materials.findIndex(m=>m.materialId===input.materialId);
 const prior=original.materials[index];
 if(input.action!=='增加'&&(!prior||isDevelopmentMaterialPlaceholder(prior)))fail("请选择本单有效的面辅料");
 let next:DevelopmentMaterial|undefined;
 if(input.action==="补每件用量"){
   if(prior?.category!=="辅料"||!prior.quantityUnit||prior.quantityUnit!==prior.pricingUnit||prior.designerUsage===input.usage)fail("请核对原辅料、单件用量和计价单位");
   next={...prior,designerUsage:input.usage};
 }else if(input.action!=="取消"){
   const item=input.material;
   if(item.available||!item.requiredThisRound||item.sampleAttachmentId||item.consumption||prior&&item.category!==prior.category)
     fail("请从本单选择材料。实收和技术单件用量由原岗位办理");
   const ids=input.lineIds;
   if(lines.length&&!ids.length)fail("请指定本单适用 PO");
   const owned=productionScope(lines,ids).productionScope?.lines??lines;
   const colors=new Set(owned.map(l=>l.color));
   const name=item.name.trim();
   if(!name||!item.unitPrice||!/^\d+(?:\.\d{1,2})?$/.test(item.unitPrice)||!item.supplierReference)fail("请选择有效供应商，填写物料和单价（最多两位小数）");
   next=withDevelopmentMaterialLineTotal({...item,materialId:randomUUID(),label:item.category,
      garmentColor:colors.size===1?owned[0]!.color:"",available:false,requiredThisRound:true},true);
   const one={...document,materials:[next],materialSupplierCatalog:true as const,materialUsageSource:"published_pattern" as const};
   validateDevelopmentMaterialPlan(one);
   const issues=[...developmentMaterialPublishIssues(one),...developmentPreparationQuantityIssues(one,true)];
   if(issues.length)fail(issues.map(i=>i.message).join("；"));
   await validateAuxiliaryReferences(db,one,original);
   await validateDevelopmentMaterialSuppliers(db,one,original,{catalog:true,publish:true});
   if(prior&&orderId){
     const old=(await productionMaterialScopes(db,sourceId,orderId))[prior.materialId]??lines.filter(l=>!prior.garmentColor||l.color===prior.garmentColor).map(l=>l.lineId);
     if(!isDeepStrictEqual([...old].sort(),owned.map(l=>l.lineId).sort()))fail("更换须对应原材料的使用范围，请核对 PO");
   }
 }
 if(index<0&&next)document.materials.push(next);
 else if(next)document.materials[index]=next;
 else document.materials.splice(index,1);
 if(prior?.category==="主布"&&!document.materials.some(m=>m.category==="主布"&&m.name.trim()))fail("主布不能全部取消，请直接更换");
 const validated=DevelopmentDocumentSchema.safeParse(document);
 if(!validated.success)fail(validated.error.issues[0]!.message);
 const change:Change={field:input.action==='补每件用量'?'designerUsage':'productionMaterial',before:prior?.name??'',after:next?.name??'',
   ...(prior?{previousId:prior.materialId}:{}),...(next?{materialId:next.materialId}:{}),...("lineIds" in input?{lineIds:input.lineIds}:{})};
 const result=await appendProductionChange(db,actor,sourceId,input,document,input.action+(next?.name??prior!.name),[change]);
 if(prior?.category==='辅料'&&orderId){
  const scope=next?(await productionMaterialScopes(db,sourceId,orderId))[next.materialId]:undefined;
  await resizeStock(db,actor.actorId,sourceId,prior.materialId,next,next?stockNeed(next,lines.filter(l=>!scope||scope.includes(l.lineId))):[]);
 }
 if(input.action!=='补每件用量'&&input.action!=='增加')await followUp(db,pool,actor,sourceId,input.roundNumber);
 return result;
}

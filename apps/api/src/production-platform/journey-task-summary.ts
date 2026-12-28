import {warehouseTask} from './warehouse-role.js';
import {developmentClockReading} from './development-clock-reading.js';
import {accessoryReceiptSql} from './development-accessory-supplement.js';
import {attachFactoryTaskCompletions} from './factory-task-completion.js';
import {attachDevelopmentRegistrations,developmentResponsibilityWindow,developmentResponsibilityProofSql,developmentReadyCorrectionSql,developmentNativeReadySql} from './development-responsibility-window.js';
import {taskCraftDisplay} from './task-craft-display.js';
import {retiredBulkPreshrinkTaskIds} from './bulk-preshrink-requirement.js';
import type {BusinessTime} from '@dx-rework/domain/business-clock';
import type {Pool,PoolClient} from 'pg';
import {taskAssigneeBlocker,patternExecutionBlockers} from './development-task-blockers.js';
import {DEVELOPMENT_ARRANGEABLE_KINDS} from '@dx-rework/contracts/development-arrangement';
import {digitalConditionGuidance,type DigitalTaskBlocker} from '@dx-rework/contracts/digital-production-tasks';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import {savedDevelopmentRoute} from "./development-sla-enrollment.js";
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
const excluded=new Set(['development_material_supply','development_craft_dispatch','development_sewing_transfer','development_washing_dispatch']);
const iso=(value:Date|string|null|undefined)=>value==null?null:new Date(value).toISOString();
/** Internal read-only selection facts. Never returned as an executable task DTO. */
type SummaryTask=DigitalTask&{completionKeys:string[];completion:{actor_id:string;actor_name:string;recorded_at:string}|null;laterOwner:{assigneeId:string|null}|null;previousOwnerName:string|null};
export async function journeyTaskSummaries(db:Pick<Pool|PoolClient,'query'>,ids:string[],time?:BusinessTime):Promise<Map<string,SummaryTask>>{
 if(!ids.length)return new Map();
 const craftTable=Boolean((await db.query("SELECT to_regclass('digital_timeline_craft_steps') AS relation")).rows[0]?.relation);
 // Rich projection compares JS Dates, which retain milliseconds only. Keep that note outside SQL.
 const rows=(await db.query(`SELECT t.*,${developmentReadyCorrectionSql('t.task_id')} AS ready_correction,a.source_id,a.production_order_id,a.task_kind,a.assignee_id,a.required_role,
   owner.display_name AS assignee_name,life.state='paused' AS paused,
   ${developmentResponsibilityProofSql('a','effective.sla_basis')} AS responsibility_proof,${developmentNativeReadySql('t.task_id','effective.sla_basis')} AS native_readiness,effective.due_at,effective.warning_at,effective.entered_at AS sla_entered_at,effective.sla_basis,effective.deadline_kind,effective.policy_edited,coalesce(effective.version,policy.version) AS policy_version,
   CASE WHEN effective.version IS NOT NULL THEN effective.sla_seconds ELSE policy.sla_seconds END AS sla_seconds,
   coalesce(effective.label,policy.label) AS label,${craftTable?"to_jsonb(craft)->'special_craft'->'definition'->>'name' AS craft_name,craft.craft_kind AS craft_kind,craft.sequence AS craft_sequence,(SELECT count(*)::int FROM digital_timeline_craft_steps same_route WHERE same_route.route_ref=craft.route_ref) AS craft_count,":''}route.tasks AS route_tasks,
   document.document AS published_document,revision.route_nodes,
   coalesce(conditions.activation,ARRAY[]::text[]) AS condition_keys,
   coalesce(conditions.completion,ARRAY[]::text[]) AS completion_keys,
   coalesce(predecessors.facts,'[]'::jsonb) AS predecessors,
   EXISTS(SELECT 1 FROM app_users eligible JOIN user_role_assignments assigned ON assigned.user_id=eligible.id
     JOIN business_roles role ON role.role_code=assigned.role_code AND role.enabled
     WHERE eligible.id=a.assignee_id AND eligible.enabled AND NOT coalesce((to_jsonb(eligible)->>'manual_access_disabled')::boolean,false)
       AND assigned.revoked_at IS NULL AND (assigned.role_code=a.required_role OR a.required_role='warehouse_receiver' AND assigned.role_code='warehouse_supervisor')
       AND EXISTS(SELECT 1 FROM identity_mappings identity WHERE identity.user_id=eligible.id AND identity.active AND identity.employed)) AS assignee_active,
   completion.event AS completion,later.before_state AS later_owner,previous_owner.display_name AS previous_owner_name
  FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  LEFT JOIN app_users owner ON owner.id=a.assignee_id
  LEFT JOIN digital_production_resource_lifecycle life ON life.resource_kind=CASE WHEN a.production_order_id IS NULL THEN 'source' ELSE 'order' END AND life.resource_id=coalesce(a.production_order_id,a.source_id)
  LEFT JOIN LATERAL(SELECT r.due_at,r.warning_at,r.entered_at,to_jsonb(r)->'sla_basis' AS sla_basis,to_jsonb(r)->>'deadline_kind' AS deadline_kind,p.version,p.changed_by IS NOT NULL AS policy_edited,
    CASE WHEN NULLIF(to_jsonb(r)->'sla_basis','null'::jsonb) IS NOT NULL THEN (to_jsonb(r)->'sla_basis'->>'seconds')::numeric ELSE p.sla_seconds END AS sla_seconds,p.label FROM digital_production_deadline_revisions r
    JOIN digital_production_deadline_policies p ON p.node_key=r.policy_node_key AND p.version=r.policy_version JOIN app_users u ON u.id=r.changed_by
    WHERE r.task_id=t.task_id ORDER BY r.revision_id DESC LIMIT 1)effective ON true
  ${craftTable?`LEFT JOIN LATERAL(SELECT CASE WHEN count(DISTINCT ref)=1 THEN min(ref) END AS ref FROM
    (SELECT substring(value FROM 12) AS ref FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(effective.sla_basis->'basis')='array' THEN effective.sla_basis->'basis' ELSE '[]'::jsonb END) value WHERE value LIKE 'craft-step:%') captured)craft_identity ON true
  LEFT JOIN digital_timeline_craft_steps craft ON craft.step_id=CASE WHEN craft_identity.ref~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN craft_identity.ref::uuid ELSE NULL END
   AND (craft.source_id=a.source_id AND craft.round_number=t.route_version AND craft.route_ref=t.route_instance_id OR craft.production_order_id=a.production_order_id)`:''}
  LEFT JOIN LATERAL(SELECT version,sla_seconds,label FROM digital_production_deadline_policies WHERE node_key=a.task_kind ORDER BY version DESC LIMIT 1)policy ON true
  LEFT JOIN LATERAL(SELECT json_agg(json_build_object('node',CASE WHEN node_key='development_material_recheck' THEN 'development_materials' ELSE node_key END,'key',node_key,'state',state)) AS tasks
    FROM digital_production_tasks prior WHERE prior.route_instance_id=t.route_instance_id AND NOT ${accessoryReceiptSql('prior')} AND NOT(prior.task_id=ANY($2::uuid[]))
    AND NOT EXISTS(SELECT 1 FROM digital_production_task_events event WHERE event.task_id=prior.task_id AND event.event_kind='material_returned'))route ON true
  LEFT JOIN digital_development_documents document ON document.source_id=a.source_id AND document.status='published'
  LEFT JOIN digital_development_rounds revision ON revision.source_id=a.source_id AND revision.round_number=t.route_version
  LEFT JOIN LATERAL(SELECT array_agg(condition_key ORDER BY condition_key) FILTER(WHERE stage='activation') AS activation,
    array_agg(condition_key ORDER BY condition_key) FILTER(WHERE stage='completion') AS completion FROM digital_production_task_conditions WHERE task_id=t.task_id AND NOT satisfied)conditions ON true
  LEFT JOIN LATERAL(SELECT jsonb_agg(jsonb_build_object('name',coalesce(label.label,prior.node_key),'state',prior.state,'role',access.required_role)) AS facts
    FROM digital_production_task_dependencies dependency JOIN digital_production_tasks prior ON prior.task_id=dependency.predecessor_id
    JOIN digital_production_task_access access ON access.task_id=prior.task_id
    LEFT JOIN LATERAL(SELECT label FROM digital_production_deadline_policies WHERE node_key=prior.node_key ORDER BY version DESC LIMIT 1)label ON true
    WHERE dependency.task_id=t.task_id AND prior.state<>'completed')predecessors ON true
  LEFT JOIN LATERAL(SELECT jsonb_build_object('actor_id',e.actor_id,'actor_name',u.display_name,'recorded_at',e.recorded_at) AS event,e.recorded_at
    FROM digital_production_task_events e JOIN app_users u ON u.id=e.actor_id WHERE e.task_id=t.task_id AND e.event_kind='completed' ORDER BY e.recorded_at DESC,e.event_id DESC LIMIT 1)completion ON true
  LEFT JOIN LATERAL(SELECT before_state FROM audit_events WHERE entity_type='digital_task' AND entity_id=t.task_id::text AND action='digital_task_reassigned' AND date_trunc('milliseconds',created_at)>date_trunc('milliseconds',completion.recorded_at) ORDER BY created_at,id LIMIT 1)later ON true
  LEFT JOIN app_users previous_owner ON previous_owner.id=(later.before_state->>'assigneeId')::uuid
  WHERE t.task_id=ANY($1::uuid[])`,[ids,await retiredBulkPreshrinkTaskIds(db)])).rows;
 await attachDevelopmentRegistrations(db,rows);
 await attachFactoryTaskCompletions(db,rows);
 const result=new Map<string,SummaryTask>();
 for(const row of rows){
  const craftDisplay=taskCraftDisplay(row.task_kind,row.label,row.sla_basis,{kind:row.craft_kind,name:row.craft_name,sequence:row.craft_sequence,count:row.craft_count});
  const routeRows=row.route_tasks??[];
  const declared=row.published_document?(row.route_version===1?['development_materials',...await savedDevelopmentRoute(db,row.source_id,row.published_document as DevelopmentDocument)]:row.route_nodes??[]):null;
  const business=declared?.filter((key:string)=>!excluded.has(key));
  const routeProgress=business?{applicable:business.length,completed:business.filter((key:string)=>routeRows.some((task:{node:string;state:string})=>task.node===key&&task.state==='completed')).length,cancelled:business.filter((key:string)=>routeRows.some((task:{node:string;state:string})=>task.node===key&&task.state==='cancelled')&&!routeRows.some((task:{node:string;state:string})=>task.node===key&&task.state==='completed')).length}:{applicable:routeRows.filter((task:{key:string})=>!excluded.has(task.key)).length,completed:routeRows.filter((task:{key:string;state:string})=>!excluded.has(task.key)&&task.state==='completed').length,cancelled:routeRows.filter((task:{key:string;state:string})=>!excluded.has(task.key)&&task.state==='cancelled').length};
  const unmet:DigitalTaskBlocker[]=[];
  if(!['completed','cancelled'].includes(row.state)){
   if(!row.assignee_active&&!warehouseTask(row))unmet.push(taskAssigneeBlocker(row,Boolean(row.source_id&&(DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(row.task_kind))));
   for(const key of row.condition_keys){
    if(row.task_kind==='warehouse_preshrink'&&key==='handover_received')continue;
    if(key==='pattern_assignment_ready'&&row.source_id)unmet.push(...await patternExecutionBlockers(db,row,false));
    else unmet.push({condition:key,...digitalConditionGuidance(key,row.required_role,row.task_kind),evidenceId:null,verified:true});
   }
   for(const prior of row.predecessors)unmet.push({condition:'predecessor',name:prior.name,missing:prior.name+(prior.state==='cancelled'?'已取消，不能作为完成依据':'尚未完成'),responsibleRole:prior.role,action:`请该岗位从「我的待办」办理本单${prior.name}；已取消的上游由本单管理人员核对当前轮次`,evidenceId:null,verified:true});
  }
  const legacyReady=row.task_kind==='warehouse_preshrink'&&row.state==='pending'&&row.condition_keys.includes('handover_received')&&!unmet.length;
  const responsibility=row.source_id?developmentResponsibilityWindow(row,row.sla_basis?row.sla_entered_at:row.entered_at,row.sla_basis,row.responsibility_proof):null;
  const value:SummaryTask={...(row.deadline_kind?{deadlineMode:row.deadline_kind,...(row.deadline_kind==='date_target'?{deadlineExclusive:true}:{})}:{}),...(time?.scenarioId&&row.sla_basis?{deadlineExclusive:row.sla_basis.exclusive===true}:{}),...(responsibility?developmentClockReading(row.state,responsibility.at,row):{}),unmetConditions:unmet,completionKeys:row.completion_keys,completion:row.completion,laterOwner:row.later_owner,previousOwnerName:row.previous_owner_name,identity:null,priority:'normal',taskId:row.task_id,orderId:row.production_order_id,sourceId:row.source_id,taskKind:row.task_kind,...craftDisplay,routeProgress,
   assigneeName:row.assignee_name??null,requiredRole:row.required_role,hasHandover:false,canManage:false,canControl:false,canCorrect:false,assigneeId:row.assignee_id,
   state:legacyReady?'ready':row.state,routeVersion:row.route_version,occurrence:row.occurrence,enteredAt:responsibility?responsibility.at:iso(row.sla_basis?row.sla_entered_at:row.entered_at),recordedAt:iso(row.created_at)!,completedAt:iso(row.completed_at),paused:Boolean(row.paused),dueAt:responsibility&&!responsibility.at?null:iso(row.due_at),warningAt:responsibility&&!responsibility.at?null:iso(row.warning_at),slaHours:row.sla_seconds===null?null:Number(row.sla_seconds)/3600,policyVersion:row.policy_version,timeQuality:responsibility?.quality??(row.sla_basis?(row.sla_entered_at?"现场登记":"缺失"):row.entered_quality),blockedReason:row.blocked_reason,canExecute:false};
  result.set(value.taskId,value);
 }
 return result;
}

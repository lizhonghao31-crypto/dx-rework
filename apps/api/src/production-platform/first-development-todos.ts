import type {FirstDevelopmentClerkDispatch} from "./first-development-clerk-dispatch.js";
import type {TodoResponse} from "@dx-rework/contracts";
import type {Pool,PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import {shiftFixedTimeline} from "./first-development-time-calendar.js";
import {OrderTimeRuleSchema} from "@dx-rework/contracts/first-development-order-time";
import {ApplicationError} from "../platform/errors.js";
import {readC2MaterialEvidence} from "./c2-native-cutting-readiness.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {stoppedPureChangesReviewScope,stoppedPureSizeReviewScope,stoppedSizeReviewScope} from "./c2-stopped-size-review-scope.js";
import {nativeChangesReviewScope} from "./c2-native-first-revision-scope.js";
import {stoppedAdmittedFirstRound,stoppedPublishedPureFirstRound,stoppedPublishedCraftBoardFirstRound,stoppedFirstPublicationPending,stoppedFinalApprovalPending,stoppedOriginalConfirmation} from "./c2-stopped-first-round-scope.js";

const labels={
  development_materials:"文员核配委派",
  development_pattern:"开发纸样",
  development_cutting:"固定裁板",
  development_size_review:"纸样尺寸复核",
  development_sewing:"开发车板",
  development_tail_check:"板房尾查",
  development_pre_wash_check:"洗前实测",
  development_washing_dispatch:"登记实际送洗",
  development_washing:"登记外洗回收",
  development_positioning:"确认定位图",
  development_craft_dispatch:"发工艺",
  development_printing:"登记工艺完工",
  development_embroidery:"登记工艺完工",
  development_craft_confirmation:"确认工艺回样",
  development_craft_clerk_receipt:"实收工艺样板",
  development_confirmation:"最终设计确认",
  bulk_pattern:"大货纸样与唛架",
} as const;
type TaskKind=keyof typeof labels;
type AssignedTask={
  task_id:string;
  task_kind:TaskKind;
  craft_label?:string;
  required_role:string;
  occurrence:number;
  route_version?:number;
  board_arrangement?:boolean;
  design_style_no:string;
  source_id:string;
  state:"ready"|"blocked"|"completed"|"cancelled";
  completed_at:Date|null;
  created_at:Date;
  entered_at:Date|null;
  entered_quality:string;
  blocked_reason:string|null;
  customer_code:string|null;
  assignee_name:string;
  policy_version:number|null;
  order_id?:string;
  instruction_version?:number;
  material_order_id?:string|null;
  material_version?:number|null;
  material_source_version?:number|null;
  material_preshrink?:boolean;
  route_progress:{applicable:number;completed:number;cancelled:number};
  plan_rule:unknown;
};

/** Narrow native todo provider. No row is copied to the legacy queue. The
 * assignee and active role are both rechecked in this read snapshot. This
 * provider is independent of intake (stopping new designs cannot hide work). */
export class FirstDevelopmentTodoProvider{
  constructor(private readonly db:Pool,private readonly sizeReview=false,private readonly fixedCutting=false,private readonly nativeSewing=false,private readonly nativeTail=false,private readonly nativeTailReview=false,private readonly nativeBulk=false,private readonly stoppedContinuation=false,private readonly stoppedPureDevelopment=false,private readonly clerkDispatch?:FirstDevelopmentClerkDispatch,private readonly boardRevisions=false){}
  private async assigned(client:Pick<PoolClient,"query">,actor:TrustedActorContext,id?:string,includeReviewHistory=false){
    const applicable=actor.actorRoles.filter(role=>role==="development_clerk"||role==="pattern_room_worker"||this.nativeTail&&role==="pattern_room_tail_inspector"||role==="sample_designer");
    if(!applicable.length||!actor.authorizationCapabilities?.includes("todo:view"))return [];
    // Reuse the same development task for the original technician, even after
    // paper was completed. Only an adopted, currently published version can
    // expose the existing order-scoped material form.
    const materialFields=this.nativeBulk?`material.id AS material_order_id, material.version AS material_version,
       material.source_version AS material_source_version,material.preshrink AS material_preshrink,`:"";
    const materialJoin=this.nativeBulk?`LEFT JOIN LATERAL (
      SELECT o.production_order_id AS id,v.version,o.source_version,(v.document->>'preshrink'='需要预缩') AS preshrink
      FROM digital_production_orders o
      JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order' AND adopted.resource_id=o.production_order_id
        AND adopted.creation_event_id=o.creation_event_id AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
      JOIN digital_instruction_documents doc USING(production_order_id)
      JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id AND v.version=doc.published_version
        AND v.source_round=o.source_round AND v.source_version=o.source_version
      WHERE a.task_kind='development_pattern' AND a.required_role='pattern_room_worker' AND o.source_id=s.source_id
        AND o.source_round=t.route_version AND o.source_version=d.version
        AND doc.source_round=o.source_round AND doc.source_version=o.source_version
        AND ($2::uuid IS NOT NULL OR NOT EXISTS(
          SELECT 1 FROM digital_bulk_preparations p JOIN digital_production_tasks cut ON cut.route_instance_id=p.preparation_id
          WHERE p.production_order_id=o.production_order_id AND p.instruction_version=v.version
            AND cut.node_key='bulk_cutting' AND cut.state='completed'))
      ) material ON true`:"";
    const technicalCarry=this.nativeBulk?`OR (t.state='completed' AND material.id IS NOT NULL)`:"";
    return (await client.query<AssignedTask>(`SELECT t.task_id,a.task_kind,a.required_role,t.occurrence,s.design_style_no,s.source_id,
       t.state,t.created_at,t.entered_at,t.completed_at,t.entered_quality,t.blocked_reason,s.customer_code,
       ${materialFields}
       u.display_name AS assignee_name, (p.input_snapshot#>>'{plan,company,revision}')::integer AS policy_version,
       p.input_snapshot#>ARRAY['plan','company','nodes',a.task_kind] AS plan_rule,
       (SELECT jsonb_build_object('applicable',count(*)::integer,
         'completed',count(*) FILTER (WHERE EXISTS(SELECT 1 FROM digital_production_tasks q
           WHERE q.route_instance_id=t.route_instance_id AND q.route_version=1 AND q.node_key=(node->>'id') AND q.state='completed'))::integer,
         'cancelled',count(*) FILTER (WHERE EXISTS(SELECT 1 FROM digital_production_tasks q
           WHERE q.route_instance_id=t.route_instance_id AND q.route_version=1 AND q.node_key=(node->>'id') AND q.state='cancelled'))::integer)
        FROM jsonb_array_elements(p.input_snapshot->'work') node WHERE node->>'id' IN
         ('development_materials','development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation'))
        AS route_progress
       FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
       JOIN digital_production_sources s ON s.source_id=a.source_id
       JOIN digital_development_first_publications first ON first.source_id=s.source_id
       JOIN digital_development_documents d ON d.source_id=s.source_id AND d.status='published'
       JOIN audit_events e ON e.id=first.event_id
       JOIN digital_order_time_plan_versions p ON p.source_id=s.source_id AND p.revision=1
       JOIN app_users u ON u.id=a.assignee_id AND u.enabled
       ${materialJoin}
       WHERE a.assignee_id=$1 AND ($2::uuid IS NULL OR t.task_id=$2) AND a.required_role=ANY($3::text[])
         AND a.production_order_id IS NULL AND t.route_version=1
         AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle stopped
           WHERE stopped.source_id=a.source_id AND stopped.state<>'active' AND t.state IN ('ready','blocked'))
         AND (t.state IN ('ready','blocked') OR ($6::boolean AND $2::uuid IS NOT NULL
           AND (($5::boolean AND a.task_kind='development_size_review' AND t.state IN ('completed','cancelled'))
             OR ($7::boolean AND a.task_kind='development_cutting' AND t.state='completed')
             OR ($8::boolean AND a.task_kind='development_sewing' AND t.state='completed')
             OR ($9::boolean AND a.task_kind='development_tail_check' AND t.state='completed')
             OR ($10::boolean AND a.task_kind='development_confirmation' AND t.state='completed')
             OR (a.task_kind IN ('development_positioning','development_craft_dispatch','development_pre_wash_check','development_washing_dispatch','development_washing') AND t.state='completed'))) ${technicalCarry})
         AND ((t.occurrence=1 AND a.task_kind IN ('development_materials','development_pattern','development_cutting'))
           OR ($5::boolean AND a.task_kind='development_size_review')
           OR ($8::boolean AND a.task_kind='development_sewing' AND t.occurrence=1)
           OR ($9::boolean AND a.task_kind='development_tail_check' AND t.occurrence=1)
           OR ($10::boolean AND a.task_kind='development_confirmation' AND t.occurrence=1)
           OR (a.task_kind IN ('development_positioning','development_craft_dispatch','development_pre_wash_check','development_washing_dispatch','development_washing') AND t.occurrence=1))
         AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
         AND e.after_state->>'workflowScope'=$4
         AND (a.task_kind<>'development_materials' OR d.task_id=t.task_id)
         ${this.stoppedPureDevelopment?`AND CASE a.task_kind
           WHEN 'development_tail_check' THEN (${stoppedPublishedPureFirstRound} OR ${stoppedPublishedCraftBoardFirstRound})
           WHEN 'development_confirmation' THEN (${stoppedPublishedPureFirstRound} OR ${stoppedPublishedCraftBoardFirstRound}) AND ${stoppedOriginalConfirmation}
             AND ($2::uuid IS NOT NULL OR t.state='ready' OR ${stoppedFinalApprovalPending})
           WHEN 'development_size_review' THEN EXISTS(
             SELECT 1 FROM digital_development_size_review_requests q
             WHERE q.task_id=t.task_id AND q.source_id=a.source_id AND (${stoppedPureSizeReviewScope} OR ${stoppedPureChangesReviewScope}))
           ELSE TRUE END`:this.stoppedContinuation?`AND CASE a.task_kind
           WHEN 'development_size_review' THEN EXISTS(
             SELECT 1 FROM digital_development_size_review_requests q
             WHERE q.task_id=t.task_id AND q.source_id=a.source_id AND q.round_number=t.route_version
               AND q.scope_ref='整款' AND (${stoppedSizeReviewScope} OR ${nativeChangesReviewScope}))
           WHEN 'development_tail_check' THEN ${stoppedAdmittedFirstRound}
             AND (t.state='completed' OR ${stoppedFirstPublicationPending})
           WHEN 'development_confirmation' THEN ${stoppedAdmittedFirstRound} AND ${stoppedOriginalConfirmation}
             AND ($2::uuid IS NOT NULL OR t.state='ready' OR ${stoppedFinalApprovalPending})
           ELSE TRUE END`:""}
         AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
         AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
         AND EXISTS(SELECT 1 FROM user_role_assignments r JOIN business_roles role USING(role_code)
          WHERE r.user_id=u.id AND r.role_code=a.required_role AND r.revoked_at IS NULL AND role.enabled)
       ORDER BY t.created_at,t.task_id`,[actor.actorId,id??null,applicable,nativeFirstDevelopmentScope,this.sizeReview,includeReviewHistory,this.fixedCutting,this.nativeSewing,this.nativeTail,this.nativeTailReview])).rows;
  }
  private async assignedCraft(actor:TrustedActorContext,id?:string,history=false){
    if(!actor.authorizationCapabilities?.includes("todo:view"))return [];
    const roles=actor.actorRoles.filter(role=>["pattern_room_worker","sample_designer","development_clerk"].includes(role));
    if(!roles.length)return [];
    return (await this.db.query<AssignedTask>(`SELECT t.task_id,a.task_kind,a.required_role,t.occurrence,t.route_version,
      s.design_style_no,s.source_id,t.state,t.created_at,t.entered_at,t.completed_at,t.entered_quality,t.blocked_reason,s.customer_code,
      u.display_name AS assignee_name,step.basis->>'label' AS craft_label,NULL::integer AS policy_version,NULL::jsonb AS plan_rule,
      (SELECT jsonb_build_object('applicable',count(*)::integer,'completed',count(*) FILTER(WHERE phase_task.state='completed')::integer,
        'cancelled',count(*) FILTER(WHERE phase_task.state='cancelled')::integer)
       FROM digital_development_craft_task_positions phase_pos JOIN digital_production_tasks phase_task USING(task_id)
       WHERE phase_pos.attempt_id=w.attempt_id) AS route_progress
      FROM digital_development_craft_task_positions pos JOIN digital_development_craft_attempts w USING(attempt_id)
      JOIN digital_development_craft_steps step USING(step_id) JOIN digital_production_sources s USING(source_id)
      JOIN digital_development_first_publications pub USING(source_id)
      JOIN audit_events e ON e.id=pub.event_id AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
        AND e.after_state->>'workflowScope'=$4
      JOIN digital_production_tasks t ON t.task_id=pos.task_id AND t.route_instance_id=w.attempt_id AND t.route_version=step.round_number
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL AND a.task_kind=t.node_key
      JOIN app_users u ON u.id=a.assignee_id AND u.enabled AND NOT u.manual_access_disabled
      WHERE a.assignee_id=$1 AND a.required_role=ANY($3::text[]) AND ($2::uuid IS NULL OR t.task_id=$2)
       AND (w.ended_at IS NULL AND t.state='ready' OR $5 AND $2::uuid IS NOT NULL AND t.state='completed')
       AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
       AND EXISTS(SELECT 1 FROM user_role_assignments r JOIN business_roles rdef USING(role_code)
         WHERE r.user_id=u.id AND r.role_code=a.required_role AND r.revoked_at IS NULL AND rdef.enabled)
      ORDER BY t.created_at,t.task_id`,[actor.actorId,id??null,roles,nativeFirstDevelopmentScope,history])).rows;
  }
  private async assignedBulkPaper(actor:TrustedActorContext,id?:string){
    if(!this.nativeBulk||!actor.actorRoles.includes("pattern_room_worker")||!actor.authorizationCapabilities?.includes("todo:view"))return [];
    return (await this.db.query<AssignedTask>(`SELECT t.task_id,a.task_kind,a.required_role,t.occurrence,o.design_style_no,o.source_id,
      t.state,t.created_at,t.entered_at,t.completed_at,t.entered_quality,t.blocked_reason,o.customer_code,u.display_name AS assignee_name,
      o.production_order_id AS order_id,p.instruction_version,
      NULL AS policy_version,NULL AS plan_rule,
      jsonb_build_object('applicable',1,'completed',(t.state='completed')::int,'cancelled',0) AS route_progress
      FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      JOIN digital_bulk_preparations p ON p.preparation_id=t.route_instance_id AND p.instruction_version=t.route_version
      JOIN digital_production_orders o ON o.production_order_id=p.production_order_id AND o.production_order_id=a.production_order_id
      JOIN digital_instruction_documents d ON d.production_order_id=o.production_order_id AND d.published_version=p.instruction_version
      JOIN app_users u ON u.id=a.assignee_id AND u.enabled
      WHERE a.assignee_id=$1 AND a.task_kind='bulk_pattern' AND a.required_role='pattern_room_worker'
       AND ($2::uuid IS NULL OR t.task_id=$2) AND (t.state='ready' OR ($2::uuid IS NOT NULL AND t.state='completed'))
       AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
       AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
       AND EXISTS(SELECT 1 FROM user_role_assignments r JOIN business_roles role USING(role_code)
        WHERE r.user_id=u.id AND r.role_code=a.required_role AND r.revoked_at IS NULL AND role.enabled)
      ORDER BY t.created_at,t.task_id`,[actor.actorId,id??null])).rows;
  }
  private async assignedBoard(actor:TrustedActorContext,id?:string,history=false){
    if(!this.boardRevisions||!actor.authorizationCapabilities?.includes("todo:view"))return [];
    const roles=actor.actorRoles.filter(role=>["pattern_room_worker","pattern_room_tail_inspector","sample_designer","development_clerk"].includes(role));
    if(!roles.length)return [];
    return (await this.db.query<AssignedTask>(`SELECT t.task_id,a.task_kind,
      CASE WHEN management.can_arrange THEN 'development_clerk' ELSE a.required_role END required_role,
      t.occurrence,t.route_version,s.design_style_no,s.source_id,t.state,t.created_at,t.entered_at,t.completed_at,
      t.entered_quality,t.blocked_reason,s.customer_code,u.display_name assignee_name,
      management.can_arrange board_arrangement,NULL::integer policy_version,NULL::jsonb plan_rule,
      (SELECT jsonb_build_object('applicable',5,
         'completed',count(*) FILTER(WHERE q.state='completed')::integer,'cancelled',count(*) FILTER(WHERE q.state='cancelled')::integer)
       FROM digital_production_tasks q WHERE q.route_instance_id=r.route_id AND q.route_version=r.round_number) route_progress
      FROM digital_development_rounds r JOIN digital_production_sources s USING(source_id)
      JOIN pattern_room_rounds pr ON pr.round_id=r.native_round_id AND pr.order_id=r.native_order_id AND pr.cancelled_at IS NULL
      JOIN pattern_room_orders po ON po.order_id=r.native_order_id AND po.deleted_at IS NULL
      JOIN digital_production_tasks t ON t.route_instance_id=r.route_id AND t.route_version=r.round_number
      JOIN digital_production_task_access a ON a.source_id=s.source_id AND a.task_id=t.task_id AND a.task_kind=t.node_key
      JOIN digital_production_task_access clerk ON clerk.task_id=r.material_task_id AND clerk.source_id=s.source_id
      JOIN LATERAL (SELECT t.state='pending' AND a.task_kind IN ('development_pattern','development_tail_check') AND a.assignee_id IS NULL AND clerk.assignee_id=$1
        AND clerk.required_role='development_clerk' AND 'development_clerk'=ANY($3::text[]) AS can_arrange) management ON true
      JOIN app_users u ON u.id=$1 AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
      WHERE ($2::uuid IS NULL OR t.task_id=$2) AND a.production_order_id IS NULL
        AND (management.can_arrange OR a.assignee_id=$1 AND a.required_role=ANY($3::text[])
           AND (t.state='ready' OR ($4::boolean AND $2::uuid IS NOT NULL AND t.state='completed')))
        AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
        AND EXISTS(SELECT 1 FROM user_role_assignments ua JOIN business_roles role USING(role_code)
          WHERE ua.user_id=u.id AND ua.role_code=CASE WHEN management.can_arrange THEN 'development_clerk' ELSE a.required_role END
            AND ua.revoked_at IS NULL AND role.enabled)
      ORDER BY t.created_at,t.task_id`,[actor.actorId,id??null,roles,history])).rows;
  }
  private async assignedTailPatch(actor:TrustedActorContext,id?:string,history=false){
    if(!this.boardRevisions||!actor.authorizationCapabilities?.includes("todo:view"))return [];
    const roles=actor.actorRoles.filter(r=>r==="pattern_room_worker"||r==="pattern_room_tail_inspector"||r==="sample_designer");
    if(!roles.length)return [];
    return (await this.db.query<AssignedTask>(`SELECT t.task_id,a.task_kind,a.required_role,t.occurrence,t.route_version,s.design_style_no,
      s.source_id,t.state,t.created_at,t.entered_at,t.completed_at,t.entered_quality,t.blocked_reason,s.customer_code,u.display_name assignee_name,
      NULL::integer policy_version,NULL::jsonb plan_rule,NULL::jsonb route_progress
      FROM digital_development_patch_tasks p JOIN digital_development_patch_issues issue USING(issue_id)
      JOIN digital_development_patch_decisions d ON d.issue_id=issue.issue_id AND d.decision='patch'
      JOIN digital_production_sources s ON s.source_id=issue.source_id
      JOIN pattern_room_orders o ON o.order_id=d.native_order_id AND o.deleted_at IS NULL
      JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_version=issue.round_number
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL
      JOIN app_users u ON u.id=a.assignee_id AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
      WHERE a.assignee_id=$1 AND a.required_role=ANY($3::text[]) AND ($2::uuid IS NULL OR t.task_id=$2)
       AND (t.state='ready' AND o.current_round_id=d.native_round_id OR $4::boolean AND t.state='completed')
       AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
       AND EXISTS(SELECT 1 FROM user_role_assignments ua JOIN business_roles role USING(role_code)
         WHERE ua.user_id=u.id AND ua.role_code=a.required_role AND ua.revoked_at IS NULL AND role.enabled)
      ORDER BY t.created_at,t.task_id`,[actor.actorId,id??null,roles,history])).rows;
  }
  private taskTitle(task:AssignedTask){
    if(String(task.task_kind)==="development_patch")return "原轮次局部补做";
    if(String(task.task_kind)==="development_patch_tail_check")return "补做后原尾查复检";
    if(task.board_arrangement)return task.task_kind==="development_tail_check"?"本轮复版尾查安排":"本轮复版纸样安排";
    if(task.route_version&&task.route_version>1){
      if(task.task_kind==="development_pattern")return "复版纸样";
      if(task.task_kind==="development_cutting")return "复版裁板";
      if(task.task_kind==="development_sewing")return "复版车板";
    }
    return labels[task.task_kind]+(task.craft_label?" · "+task.craft_label:"");
  }
  private toTodo(task:AssignedTask,actor:TrustedActorContext):TodoResponse{
    const at=task.created_at.toISOString();
    const adopted=task.plan_rule?OrderTimeRuleSchema.parse(task.plan_rule):null;
    const dueAt=task.entered_at&&adopted?.kind==="work"&&adopted.calendar&&adopted.minutes!==null?
      shiftFixedTimeline(task.entered_at.toISOString(),adopted.minutes,adopted.calendar):null;
    return {todoId:task.task_id,taskTitle:task.state==="completed"&&task.material_order_id?"开发纸样 · 物料技术依据":this.taskTitle(task),todoType:"business_action",category:"digital_task",
      sourceEventId:task.task_id,sourceAction:"digital_task",entityType:"digital_task",entityId:task.task_id,
      recipientUserId:actor.actorId,requiredRole:task.required_role,requiredCapability:null,
      route:{routeName:"digital_production_task",entityId:task.task_id,todoId:task.task_id,developmentRound:task.route_version??1},
      policyKey:null,dueAt,reminderCount:0,status:"pending",blockedReason:null,
      orderContext:{reworkNo:null,orderNo:null,styleNo:task.design_style_no,supplierName:null,status:task.state,updatedAt:at},
      unread:true,version:1,createdAt:at,updatedAt:at};
  }
  private dispatchTodo(task:{task_id:string;created_at:Date;design_style_no:string;state:string},actor:TrustedActorContext):TodoResponse{
    const at=task.created_at.toISOString();
    return {todoId:task.task_id,taskTitle:"分派原核料任务",todoType:"business_action",category:"digital_task",
      sourceEventId:task.task_id,sourceAction:"digital_task",entityType:"digital_task",entityId:task.task_id,
      recipientUserId:actor.actorId,requiredRole:null,requiredCapability:"todo:view",
      route:{routeName:"digital_production_task",entityId:task.task_id,todoId:task.task_id,developmentRound:1},
      policyKey:null,dueAt:null,reminderCount:0,status:"pending",blockedReason:null,
      orderContext:{reworkNo:null,orderNo:null,styleNo:task.design_style_no,supplierName:null,status:task.state,updatedAt:at},
      unread:true,version:1,createdAt:at,updatedAt:at};
  }

  /** Native current assigned task endpoint. Never infer permissions from the
   * URL, the task title or source ownership alone. This is the same selected
   * task returned by the original My Tasks provider, not a second work item. */
  async readWorkItem(actor:TrustedActorContext,id:string){
    const task=(await this.assigned(this.db,actor,id,true))[0]??(await this.assignedBoard(actor,id,true))[0]??(await this.assignedTailPatch(actor,id,true))[0]??(await this.assignedBulkPaper(actor,id))[0]??(await this.assignedCraft(actor,id,true))[0];
    if(!task){
      const dispatch=(await this.clerkDispatch?.unassigned(actor,id))?.[0];
      if(!dispatch)throw new ApplicationError("NOT_FOUND","任务不存在或不在授权范围",404);
      return {taskId:dispatch.task_id,sourceId:dispatch.source_id,taskKind:"development_materials",state:dispatch.state,
        routeVersion:1,paused:false,dispatchOnly:true,canManage:true,canExecute:false,assigneeId:null,
        identity:{designStyleNo:dispatch.design_style_no,customerCode:dispatch.customer_code}};
    }
    const todo=this.toTodo(task,actor),adopted=task.plan_rule?OrderTimeRuleSchema.parse(task.plan_rule):null;
    const minutes=adopted?.kind==="work"?adopted.minutes:null;
    const warningAt=task.entered_at&&adopted?.kind==="work"&&adopted.minutes!==null&&adopted.calendar&&adopted.reminder.enabled?
      shiftFixedTimeline(task.entered_at.toISOString(),Math.round(adopted.minutes*60000*adopted.reminder.percent/100)/60000,adopted.calendar):null;
    return {taskId:task.task_id,orderId:task.order_id??null,sourceId:task.source_id,taskKind:task.task_kind,label:this.taskTitle(task),
      identity:{designStyleNo:task.design_style_no,customerCode:task.customer_code},assigneeId:actor.actorId,
      state:task.state,routeVersion:task.route_version??task.instruction_version??1,occurrence:task.occurrence,enteredAt:task.entered_at?.toISOString()??null,
      recordedAt:task.created_at.toISOString(),completedAt:task.completed_at?.toISOString()??null,paused:false,
      dueAt:todo.dueAt,warningAt,slaHours:minutes===null?null:minutes/60,policyVersion:task.policy_version,
      routeProgress:task.route_progress,assigneeName:task.assignee_name,requiredRole:task.required_role,hasHandover:false,
      canManage:false,canCorrect:false,canControl:false,timeQuality:task.entered_quality,
      blockedReason:task.blocked_reason,canExecute:task.state==="ready",
      ...(task.board_arrangement?{boardArrangement:true}:{}),
      ...(task.material_order_id?{materialReadinessOrderId:task.material_order_id}:{}),
      ...(this.fixedCutting&&task.task_kind==="development_cutting"?{fixedCuttingEnabled:true}:{})};
  }
  async todos(actor:TrustedActorContext){
    const tasks=await this.assigned(this.db,actor),visible=[];
    for(const task of tasks){
      if(task.state==="completed"&&task.material_order_id&&task.material_version&&task.material_source_version){
        if(!(await readC2MaterialEvidence(this.db,{production_order_id:task.material_order_id,
          source_id:task.source_id,source_round:1,source_version:task.material_source_version},task.material_version,Boolean(task.material_preshrink))).reason)continue;
      }
      visible.push(task);
    }
    const dispatch=await this.clerkDispatch?.unassigned(actor)??[];
    return [...Array.from(new Map([...visible,...await this.assignedBoard(actor),...await this.assignedTailPatch(actor),...await this.assignedBulkPaper(actor),...await this.assignedCraft(actor)].map(row=>[row.task_id,row])).values(),row=>this.toTodo(row,actor)),
      ...dispatch.map(row=>this.dispatchTodo(row,actor))];
  }
  async todo(actor:TrustedActorContext,id:string){
    const row=(await this.assigned(this.db,actor,id))[0]??(await this.assignedBoard(actor,id))[0]??(await this.assignedTailPatch(actor,id))[0]??(await this.assignedBulkPaper(actor,id))[0]??(await this.assignedCraft(actor,id))[0];
    if(row)return this.toTodo(row,actor);
    const dispatch=(await this.clerkDispatch?.unassigned(actor,id))?.[0];
    return dispatch?this.dispatchTodo(dispatch,actor):null;
  }
}

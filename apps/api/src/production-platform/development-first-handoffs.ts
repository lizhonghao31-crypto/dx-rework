import {ApplicationError} from "../platform/errors.js";
import type { PoolClient } from "pg";
import type { TrustedActorContext } from "../tools/repositories.js";

type FirstDevelopmentTask = Readonly<{
  resource: { kind: "source"; id: string };
  authorizingTaskId?: string;
  kind: "development_materials" | "development_pattern" | "development_cutting";
  routeId: string;
  routeVersion: number;
  occurrence: number;
  assigneeId: string | null;
  predecessors?: string[];
}>;

type TaskWrites = Readonly<{
  createWithClient(db: PoolClient, actor: TrustedActorContext, input: FirstDevelopmentTask): Promise<{ taskId: string }>;
  setConditionWithClient(
    db: PoolClient, actor: TrustedActorContext, taskId: string, condition: "materials_ready" | "handover_received",
    satisfied: boolean, at?: string | null, note?: string,
  ): Promise<boolean>;
}>;

type ActiveRole = (actorId: string, role: "development_clerk" | "pattern_room_worker") => Promise<boolean>;

/** Native first-round handoffs only. The originating command owns access,
 * material/attachment validation, the audit receipt and the transaction. */
export async function resolveFirstDevelopmentClerk(db:PoolClient,activeRole:ActiveRole):Promise<string> {
  const candidates = (await db.query<{ id: string }>(`SELECT DISTINCT u.id FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id AND r.revoked_at IS NULL
    WHERE u.enabled AND r.role_code='development_clerk' ORDER BY u.id`)).rows;
  const eligible: string[] = [];
  for (const user of candidates) if (await activeRole(user.id, "development_clerk")) eligible.push(user.id);
  if(eligible.length!==1)throw new ApplicationError("DEVELOPMENT_CLERK_CONFIGURATION",eligible.length===0
    ?"没有当前可办理本样板核料的开发文员，请由授权管理人检查分派配置，尚未发号"
    :"当前存在多名可办理的开发文员，无法唯一确认本单经办人，请由授权管理人确认归属，尚未发号",409);
  return eligible[0]!;
}

export async function createFirstDevelopmentClerkTask(
  db: PoolClient, actor: TrustedActorContext, tasks: TaskWrites, activeRole: ActiveRole,
  sourceId: string, routeId: string, verifiedAssignee?:string,
): Promise<{ taskId: string }> {
  const assigneeId=verifiedAssignee??await resolveFirstDevelopmentClerk(db,activeRole);
  return tasks.createWithClient(db, actor, {
    resource: { kind: "source", id: sourceId }, kind: "development_materials", routeId,
    routeVersion: 1, occurrence: 1, assigneeId,
  });
}

export async function prepareFirstDevelopmentBoardTasks(
  db: PoolClient, actor: TrustedActorContext, tasks: TaskWrites, activeRole: ActiveRole,
  input: Readonly<{
    sourceId: string; routeId: string; authorizingTaskId: string; roundNumber: number;
    dispatch: { pattern_worker_id: string | null; cutting_worker_id: string | null } | undefined;
    clerkReceiptRequired: boolean; fixedCutter: { assigneeId: string | null; valid: boolean } | null;
  }>,
): Promise<void> {
  const fixedAssignee=input.fixedCutter?.valid?input.fixedCutter.assigneeId:null;
  if(input.clerkReceiptRequired&&!fixedAssignee)
    throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT","固定裁板人员无效，尚未生成首轮后继任务",409);
  const base = {
    resource: { kind: "source" as const, id: input.sourceId }, authorizingTaskId: input.authorizingTaskId,
    routeId: input.routeId, routeVersion: input.roundNumber, occurrence: input.roundNumber,
  };
  const paperId = input.dispatch?.pattern_worker_id;
  const pattern = await tasks.createWithClient(db, actor, {
    ...base, kind: "development_pattern", predecessors: [input.authorizingTaskId],
    assigneeId: paperId && await activeRole(paperId, "pattern_room_worker") ? paperId : null,
  });
  const cutterId = input.dispatch?.cutting_worker_id;
  await tasks.createWithClient(db, actor, {
    ...base, kind: "development_cutting", predecessors: [pattern.taskId],
    assigneeId: input.clerkReceiptRequired ? fixedAssignee
      : cutterId && await activeRole(cutterId, "pattern_room_worker") ? cutterId : null,
  });
  await tasks.setConditionWithClient(db, actor, pattern.taskId, "materials_ready", true);
  await tasks.setConditionWithClient(db, actor, pattern.taskId, "handover_received", true, undefined, "核配通过并交纸样");
}

export async function releaseFirstDevelopmentCutter(
  db: PoolClient, actor: TrustedActorContext, tasks: TaskWrites, paperTaskId: string,
): Promise<void> {
  const next = (await db.query<{ task_id: string }>(`SELECT d.task_id FROM digital_production_task_dependencies d JOIN digital_production_task_access a USING(task_id) WHERE d.predecessor_id=$1 AND a.task_kind='development_cutting'`, [paperTaskId])).rows[0];
  if (next) await tasks.setConditionWithClient(db, actor, next.task_id, "handover_received", true, undefined, "纸样完成并交裁板");
}

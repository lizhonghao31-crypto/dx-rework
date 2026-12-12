import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

export type TaskResource = Readonly<{ kind: "order" | "source"; id: string }>;
export type TaskTimeQuality = "现场登记" | "补报未核实" | "已核实" | "缺失";
type CommandReceipt = Readonly<{ payload_hash: string; response: unknown }>;

/**
 * Native task facts written by an already authorized business service.
 * Caller owns the transaction, policy checks, task scope and deadline engine.
 * This repository neither registers routes nor dispatches notifications.
 */
export class TaskLifecycleRepository {
  constructor(private readonly client: PoolClient) {}

  async holdLifecycleLock(): Promise<void> {
    await this.client.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
  }

  async readReceipt(actorId: string, command: string, key: string): Promise<CommandReceipt | undefined> {
    const { rows } = await this.client.query<CommandReceipt>(
      "SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3",
      [actorId, command, key],
    );
    return rows[0];
  }

  async appendReceipt(actorId: string, command: string, key: string, payloadHash: string, response: unknown): Promise<void> {
    await this.client.query(
      "INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)",
      [actorId, command, key, payloadHash, JSON.stringify(response)],
    );
  }

  async conditionsReady(taskId: string, completion: boolean): Promise<boolean> {
    const unmet = await this.client.query(
      `SELECT 1 FROM digital_production_task_conditions WHERE task_id=$1 AND NOT satisfied AND (stage='activation' OR $2::boolean)
      UNION ALL SELECT 1 FROM digital_production_task_dependencies d JOIN digital_production_tasks p ON p.task_id=d.predecessor_id WHERE d.task_id=$1 AND p.state<>'completed' AND p.node_key<>'factory_material_count' LIMIT 1`,
      [taskId, completion],
    );
    return !unmet.rowCount;
  }

  async appendEvent(input: Readonly<{
    actorId: string; taskId: string | null; resource: TaskResource; kind: string;
    occurredAt: string | null; quality: TaskTimeQuality; payload: unknown; corrects: string | null;
  }>): Promise<string> {
    const eventId = randomUUID();
    await this.client.query(
      `INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload,corrects_event_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [eventId, input.taskId, input.resource.kind, input.resource.id, input.kind, input.actorId, input.occurredAt,
        input.quality, JSON.stringify(input.payload), input.corrects],
    );
    await this.client.query("INSERT INTO digital_production_event_intents(event_id,task_id,event_kind) VALUES($1,$2,$3)",
      [eventId, input.taskId, input.kind]);
    return eventId;
  }

  async insertTask(taskId: string, nodeKey: string, routeId: string, routeVersion: number, occurrence: number): Promise<void> {
    await this.client.query(
      "INSERT INTO digital_production_tasks(task_id,node_key,route_instance_id,route_version,occurrence) VALUES($1,$2,$3,$4,$5)",
      [taskId, nodeKey, routeId, routeVersion, occurrence],
    );
  }

  async addPredecessor(taskId: string, predecessorId: string): Promise<void> {
    await this.client.query("INSERT INTO digital_production_task_dependencies(task_id,predecessor_id) VALUES($1,$2)",
      [taskId, predecessorId]);
  }

  async addCondition(taskId: string, condition: string, stage: "activation" | "completion"): Promise<void> {
    await this.client.query("INSERT INTO digital_production_task_conditions(task_id,condition_key,stage) VALUES($1,$2,$3)",
      [taskId, condition, stage]);
  }

  async setCondition(taskId: string, condition: string, satisfied: boolean, at: string | null): Promise<boolean> {
    const result = await this.client.query(
      "UPDATE digital_production_task_conditions SET satisfied=$3,occurred_at=$4 WHERE task_id=$1 AND condition_key=$2 RETURNING task_id",
      [taskId, condition, satisfied, at],
    );
    return Boolean(result.rowCount);
  }

  async markReady(taskId: string, occurredAt: string | null, quality: TaskTimeQuality, clockId: string | null): Promise<void> {
    await this.client.query("UPDATE digital_production_tasks SET state='ready',entered_at=$2,entered_quality=$3,baseline_clock_id=$4 WHERE task_id=$1",
      [taskId, occurredAt, quality, clockId]);
  }

  async markCompleted(taskId: string, occurredAt: string | null, quality: TaskTimeQuality): Promise<void> {
    await this.client.query("UPDATE digital_production_tasks SET state='completed',completed_at=$2,completed_quality=$3,terminal_recorded_at=CURRENT_TIMESTAMP WHERE task_id=$1",
      [taskId, occurredAt, quality]);
  }

  async successors(taskId: string): Promise<string[]> {
    const { rows } = await this.client.query<{ task_id: string }>(
      "SELECT task_id FROM digital_production_task_dependencies WHERE predecessor_id=$1 ORDER BY task_id", [taskId],
    );
    return rows.map((row) => row.task_id);
  }
}

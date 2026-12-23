import type {PoolClient} from 'pg';

type Basis={taskId:string;id:string;version:number;scopeRef:string;round:number;inherited:boolean};

/** The paper completion names the published set/version. A carried pattern
 * instead has an explicit adoption row. An already completed cut may also name an
 * intervening paper version in a recorded completion. Never infer it from the head. */
export async function completedCuttingBasis(db:Pick<PoolClient,'query'>,sourceId:string,ids:string[]){
 if(!ids.length)return [];
 const rows=await db.query<Basis>(`
  WITH cuts AS (
   SELECT t.task_id,t.route_version,(SELECT f.task_id FROM digital_development_execution_facts f
     JOIN digital_production_tasks p ON p.task_id=f.task_id
     JOIN digital_production_task_access pa ON pa.task_id=p.task_id AND pa.source_id=f.source_id AND pa.task_kind='development_pattern'
     WHERE f.source_id=$1 AND f.kind='纸样完成' AND f.payload->>'cutId'=t.task_id::text AND p.state='completed'
       AND p.route_version=t.route_version AND p.route_instance_id=t.route_instance_id ORDER BY f.sequence DESC LIMIT 1) AS supplement FROM digital_production_tasks t
    JOIN digital_production_task_access a USING(task_id)
   WHERE t.task_id=ANY($2::uuid[]) AND a.source_id=$1 AND a.task_kind='development_cutting' AND t.state='completed'
  )
  SELECT c.task_id AS "taskId",v.artifact_set_id AS id,v.version,v.scope_ref AS "scopeRef",c.route_version AS round,false AS inherited
  FROM cuts c LEFT JOIN digital_production_task_dependencies d ON d.task_id=c.task_id AND c.supplement IS NULL
   JOIN digital_development_execution_facts f ON f.task_id=coalesce(c.supplement,d.predecessor_id) AND f.source_id=$1 AND f.kind='纸样完成'
   JOIN digital_development_artifact_versions v ON v.source_id=f.source_id AND v.task_id=f.task_id AND v.round_number=c.route_version
    AND v.artifact_set_id::text=f.payload#>>'{artifactRef,id}' AND v.version::text=f.payload#>>'{artifactRef,version}'
    AND v.scope_ref=coalesce(f.payload#>>'{artifactRef,scopeRef}','整款') AND v.status='published'
  UNION
  SELECT c.task_id,v.artifact_set_id,v.version,i.scope_ref,c.route_version,true
  FROM cuts c JOIN digital_development_artifact_inheritances i ON i.source_id=$1 AND i.round_number=c.route_version AND i.scope_ref='整款'
   JOIN digital_development_artifact_versions v ON v.artifact_set_id=i.artifact_set_id AND v.version=i.artifact_version AND v.status='published'
  WHERE c.supplement IS NULL AND NOT EXISTS (SELECT 1 FROM digital_production_task_dependencies d
    JOIN digital_production_task_access a ON a.task_id=d.predecessor_id
    WHERE d.task_id=c.task_id AND a.task_kind='development_pattern')
 `,[sourceId,ids]);
 return rows.rows;
}

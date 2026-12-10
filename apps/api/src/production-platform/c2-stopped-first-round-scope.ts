import {nativeRevisedForLatestFeedback} from "./c2-native-first-revision-scope.js";

// These predicates are embedded only in native first-round queries with the
// fixed aliases s (source), d (current published document), t (original task).
export const stoppedAdmittedFirstRound = `EXISTS(
 SELECT 1 FROM digital_production_orders o
 JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order'
   AND adopted.resource_id=o.production_order_id AND adopted.creation_event_id=o.creation_event_id
   AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
 WHERE o.source_id=s.source_id AND o.source_round=1 AND o.source_version=d.version)`;

export const stoppedFirstPublicationPending = `NOT EXISTS(
 SELECT 1 FROM digital_production_orders o JOIN digital_instruction_documents doc USING(production_order_id)
 WHERE o.source_id=s.source_id AND doc.published_version IS NOT NULL)`;

export const stoppedFinalApprovalPending = `(${stoppedFirstPublicationPending} AND (NOT EXISTS(
 SELECT 1 FROM digital_development_final_comments c
 WHERE c.source_id=s.source_id AND c.round_number=1 AND c.scope_ref='整款' AND c.is_final)
 OR ${nativeRevisedForLatestFeedback}))`;

export const stoppedOriginalConfirmation = `(t.node_key='development_confirmation' AND t.route_version=1
 AND t.occurrence=1 AND t.state IN ('ready','completed') AND EXISTS(
  SELECT 1 FROM digital_production_task_dependencies edge
  JOIN digital_production_tasks tail ON tail.task_id=edge.predecessor_id
    AND tail.route_instance_id=t.route_instance_id AND tail.route_version=1
    AND tail.occurrence=1 AND tail.node_key='development_tail_check' AND tail.state='completed'
  JOIN digital_production_task_access tail_access ON tail_access.task_id=tail.task_id AND tail_access.source_id=s.source_id
    AND tail_access.task_kind='development_tail_check' AND tail_access.production_order_id IS NULL
  JOIN digital_development_route_facts f ON f.task_id=tail.task_id AND f.source_id=s.source_id
    AND f.route_version=1 AND f.kind='尾查通过'
  JOIN digital_development_artifact_versions inspected ON inspected.artifact_set_id::text=f.payload#>>'{inspection,artifactRef,id}'
    AND inspected.version::text=f.payload#>>'{inspection,artifactRef,version}' AND inspected.document_version=d.version
  WHERE edge.task_id=t.task_id))`;

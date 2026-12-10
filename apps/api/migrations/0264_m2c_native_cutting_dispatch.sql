-- Reuse the original formal production row, lines, first transition and
-- immutable operation event. A native dispatch does not use a second ledger.
CREATE VIEW c2_factory_dispatch_basis AS
 SELECT b.production_order_id AS order_id,b.sourcing_case_id,p.preparation_id,
   p.instruction_version,a.sourcing_approval_snapshot_id AS approval_id,a.supplier_id,
   d.sourcing_contract_document_id AS contract_id,d.status AS contract_status,
   responsible.warehouse_worker_id,cuts.lines,cuts.last_cut_at
 FROM digital_sourcing_budget_bindings b
 JOIN sourcing_cases s USING(sourcing_case_id)
 JOIN digital_production_orders o USING(production_order_id)
 JOIN digital_instruction_documents i USING(production_order_id)
 JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id
   AND v.version=i.published_version AND v.source_round=o.source_round
 JOIN digital_bulk_preparations p ON p.production_order_id=o.production_order_id
   AND p.source_id=o.source_id AND p.source_round=o.source_round AND p.instruction_version=v.version
 JOIN digital_development_documents dev ON dev.source_id=o.source_id
   AND dev.version=o.source_version AND dev.status='published'
 JOIN sourcing_approval_snapshots a USING(sourcing_case_id)
 JOIN sourcing_decisions decision ON decision.sourcing_decision_id=a.sourcing_decision_id
   AND decision.cutting_process='in_house'
   AND decision.sourcing_decision_id=(SELECT latest.sourcing_decision_id FROM sourcing_decisions latest
     WHERE latest.sourcing_case_id=b.sourcing_case_id ORDER BY latest.decision_version DESC LIMIT 1)
 JOIN sourcing_owner_decisions owner ON owner.sourcing_case_id=s.sourcing_case_id
   AND owner.sourcing_decision_id=decision.sourcing_decision_id AND owner.decision='approved'
 JOIN LATERAL (SELECT doc.sourcing_contract_document_id,doc.status
   FROM sourcing_contract_documents doc WHERE doc.sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id
   ORDER BY doc.contract_version DESC LIMIT 1) d ON true
 JOIN LATERAL (SELECT r.warehouse_worker_id FROM digital_preparation_responsibilities r
   WHERE r.production_order_id=o.production_order_id ORDER BY version DESC LIMIT 1) responsible ON true
 JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id
   AND t.node_key='bulk_cutting' AND t.state='completed' AND t.route_version=v.version
 JOIN digital_production_task_access task_scope ON task_scope.task_id=t.task_id
   AND task_scope.production_order_id=o.production_order_id AND task_scope.source_id=o.source_id
 JOIN LATERAL (
   SELECT jsonb_agg(jsonb_build_object('lineId',po.line_id,'position',po.position,'poNumber',po.po_number,
     'cuttingRecordId',r.cutting_record_id,'version',r.version,'quantity',r.actual_cut_count)
     ORDER BY po.position) AS lines, max(original.recorded_at) AS last_cut_at
   FROM digital_sourcing_po_bindings m
   JOIN digital_production_po_lines po ON po.line_id=m.line_id AND po.production_order_id=m.production_order_id
   JOIN cutting_orders c ON c.sourcing_case_id=m.sourcing_case_id AND c.sourcing_line_position=m.position
     AND c.approval_snapshot_id=a.sourcing_approval_snapshot_id
   JOIN cutting_records original ON original.cutting_order_id=c.cutting_order_id
   JOIN current_cutting_records r ON r.cutting_record_id=original.cutting_record_id AND r.actual_cut_count>0
   JOIN operation_events cut ON cut.event_id=original.operation_event_id AND cut.action='cutting.record.create'
     AND cut.entity_type='cutting_order' AND cut.entity_id=c.cutting_order_id::text AND cut.actor_id=original.recorded_by
     AND cut.after_state#>>'{preparation,taskId}'=t.task_id::text
     AND cut.after_state#>>'{preparation,lineId}'=po.line_id::text
     AND cut.after_state#>>'{preparation,productionOrderId}'=o.production_order_id::text
     AND cut.after_state#>>'{preparation,instructionVersion}'=v.version::text
     AND cut.after_state#>>'{preparation,approvalId}'=a.sourcing_approval_snapshot_id::text
   WHERE m.sourcing_case_id=b.sourcing_case_id AND m.production_order_id=o.production_order_id
   HAVING count(*)>0 AND count(*)=(SELECT count(*) FROM digital_production_po_lines all_po
     WHERE all_po.production_order_id=o.production_order_id)
 ) cuts ON true
 WHERE s.deleted_at IS NULL AND i.source_round=o.source_round AND i.source_version=o.source_version
   AND (v.document->>'secondaryCraft'='无' OR
     (coalesce(v.document->>'secondaryCraft','沿用开发')='沿用开发' AND dev.document->>'craft'='无'
      AND jsonb_array_length(coalesce(dev.document->'craftSteps','[]'::jsonb))=0));

REVOKE ALL ON c2_factory_dispatch_basis FROM PUBLIC;

CREATE OR REPLACE FUNCTION guard_sourcing_production_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_case sourcing_cases%ROWTYPE;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF source_case.deleted_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM sourcing_approval_snapshots snapshot
    JOIN sourcing_contract_documents document USING(sourcing_approval_snapshot_id)
    JOIN operation_events event ON event.event_id=NEW.operation_event_id
    WHERE snapshot.sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id
      AND snapshot.sourcing_case_id=NEW.sourcing_case_id
      AND snapshot.sourcing_decision_id=NEW.sourcing_decision_id
      AND snapshot.decision_version=NEW.decision_version
      AND snapshot.sourcing_decision_id=(SELECT sourcing_decision_id FROM sourcing_decisions
        WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)
      AND document.sourcing_contract_document_id=NEW.sourcing_contract_document_id
      AND document.status='ready' AND document.pdf_attachment_id IS NOT NULL
      AND document.contract_number=NEW.contract_number AND document.contract_version=NEW.contract_version
      AND snapshot.supplier_id=NEW.supplier_id AND snapshot.supplier_name_snapshot=NEW.supplier_name_snapshot
      AND snapshot.quantity=NEW.quantity AND snapshot.processes=NEW.processes
      AND snapshot.delivery_date IS NOT DISTINCT FROM NEW.delivery_date
      AND snapshot.gender IS NOT DISTINCT FROM NEW.gender
      AND snapshot.style_name_snapshot IS NOT DISTINCT FROM NEW.style_name_snapshot
      AND NEW.first_style_no=(SELECT style_no FROM sourcing_approval_snapshot_lines
        WHERE sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id ORDER BY position LIMIT 1)
      AND event.action='sourcing.production.dispatch' AND event.entity_type='sourcing_production_order'
      AND event.entity_id=NEW.production_order_id::text AND event.actor_id=NEW.dispatched_by
      AND (
        (event.authorization_capability='sourcing:contract:record'
          AND (event.actor_roles @> ARRAY['root_superuser']::text[] OR
            (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=source_case.created_by))
          AND NOT EXISTS (SELECT 1 FROM digital_sourcing_budget_bindings b WHERE b.sourcing_case_id=NEW.sourcing_case_id))
        OR
        (event.authorization_capability='digital_production:view'
          AND event.actor_roles @> ARRAY['warehouse_receiver']::text[]
          AND EXISTS (SELECT 1 FROM c2_factory_dispatch_basis f
            JOIN app_users u ON u.id=f.warehouse_worker_id AND u.enabled
              AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
            JOIN user_role_assignments role ON role.user_id=u.id
              AND role.role_code='warehouse_receiver' AND role.revoked_at IS NULL
            JOIN business_roles active_role ON active_role.role_code=role.role_code AND active_role.enabled
            JOIN identity_mappings identity ON identity.user_id=u.id AND identity.active AND identity.employed
            WHERE f.sourcing_case_id=NEW.sourcing_case_id AND f.warehouse_worker_id=NEW.dispatched_by
              AND f.approval_id=NEW.sourcing_approval_snapshot_id AND f.contract_id=NEW.sourcing_contract_document_id
              AND f.supplier_id=NEW.supplier_id AND f.contract_status='ready'
              AND NEW.dispatched_at>=f.last_cut_at AND NEW.dispatched_at<=CURRENT_TIMESTAMP
              AND event.after_state#>>'{nativeDispatch,orderId}'=f.order_id::text
              AND event.after_state#>>'{nativeDispatch,preparationId}'=f.preparation_id::text
              AND event.after_state#>>'{nativeDispatch,instructionVersion}'=f.instruction_version::text
              AND event.after_state#>'{nativeDispatch,lines}'=f.lines
              AND (event.after_state#>>'{nativeDispatch,occurredAt}')::timestamptz=NEW.dispatched_at))
      )
      AND event.after_state->>'contractDocumentId'=NEW.sourcing_contract_document_id::text
  ) THEN RAISE EXCEPTION 'dispatch requires current approved ready contract and authorized audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

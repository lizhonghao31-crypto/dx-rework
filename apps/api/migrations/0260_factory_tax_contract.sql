-- Existing templates, approvals and generated PDFs stay on their original version.
-- Seed the second form under the migration lock. No supplier/customer rate is applied.
ALTER TABLE sourcing_contract_template_versions ADD COLUMN tax_included boolean NOT NULL DEFAULT false;
ALTER TABLE sourcing_contract_template_versions DISABLE TRIGGER sourcing_template_creation;
INSERT INTO sourcing_contract_template_versions(template_version,template_name,party_a_name,party_a_address,signing_place,terms,effective_from,tax_included)
SELECT (SELECT max(template_version)+1 FROM sourcing_contract_template_versions),'服装加工合同（含税）',
 '广州市传麒制衣有限公司','广州市白云区江高镇大田高田大街40号401房','广州市',
 jsonb_build_object(
  'processingResponsibility',terms->>'processingResponsibility',
  'qualityRequirements',E'1. 乙方开货前必须做一件产前板经甲方确认才可以开货。\n2. 乙方按甲方确认的产前批办之款式、材料、尺寸、尺码分配进行生产。\n3. 交货前甲方派QC到乙方进行抽查，检验合格后方可出货。\n4. 因此款客户要查货，乙方必须保证质量。若因质量问题造成扣款的，费用由乙方承担。',
  'delayPenalty','如上表，若延期一天按加工费的0.5%扣款，若延期两天按加工费的1%扣款，若延期三天按加工费的2%扣款，以此类推，若延期五天以上（含五天），所有损失由乙方负责。',
  'logistics',terms->>'logistics',
  'reasonableLoss','允许按订单数量+-1%。不可遗失甲方的样板，若遗失按500元/件赔偿。',
  'defectRate','甲方接受1%损耗，若乙方超过损耗问题，扣回成本价。并且次品不算加工费，次品还要退回甲方。',
  'payment','本月出货，下个月5号前对帐，30号前收到对应发票后付款。',
  'effectiveness','本合同一式两份，甲乙双方各执一份，自甲乙双方签字盖章后即生效。未尽事宜双方另行补充协议，补充协议为本合同有效组成部分，与本合同具有同等法律效力。',
  'validity','本合同有效期为一年。'),CURRENT_TIMESTAMP,true
FROM sourcing_contract_template_versions WHERE effective_from<=CURRENT_TIMESTAMP ORDER BY template_version DESC LIMIT 1;
ALTER TABLE sourcing_contract_template_versions ENABLE TRIGGER sourcing_template_creation;

CREATE OR REPLACE FUNCTION guard_sourcing_template_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event operation_events%ROWTYPE;
BEGIN
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF event.event_id IS NULL OR NOT event.actor_roles @> ARRAY['root_superuser']::text[]
    OR event.action<>'sourcing.contract.template.save' OR event.entity_type<>'sourcing_contract_template'
    OR event.entity_id<>NEW.template_version::text
    OR (event.after_state->>'templateVersion')::integer<>NEW.template_version
    OR event.after_state->>'templateName' IS DISTINCT FROM NEW.template_name
    OR event.after_state->>'partyAName' IS DISTINCT FROM NEW.party_a_name
    OR event.after_state->>'partyAAddress' IS DISTINCT FROM NEW.party_a_address
    OR event.after_state->>'signingPlace' IS DISTINCT FROM NEW.signing_place
    OR coalesce((event.after_state->>'taxIncluded')::boolean,false) IS DISTINCT FROM NEW.tax_included
    OR (NEW.tax_included AND NEW.party_a_name<>'广州市传麒制衣有限公司')
    OR event.after_state->'terms' IS DISTINCT FROM NEW.terms THEN
    RAISE EXCEPTION 'contract template requires root creation audit' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_sourcing_contract_information_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous sourcing_contract_documents%ROWTYPE; event operation_events%ROWTYPE;
  creator uuid; returned boolean; fields text[]:=ARRAY['supplierName','supplierCode','address','contractEntityName','partyBRepresentative','payeeName','bankAccount','bankName'];
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.information_revision<>OLD.information_revision OR NEW.information_refresh_event_id IS DISTINCT FROM OLD.information_refresh_event_id THEN
      RAISE EXCEPTION 'contract supplier revision is immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.information_revision=0 AND NEW.information_refresh_event_id IS NULL THEN RETURN NEW; END IF;
  SELECT created_by INTO creator FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id AND deleted_at IS NULL FOR UPDATE;
  PERFORM 1 FROM sourcing_contract_return_monitors WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  returned:=EXISTS(SELECT 1 FROM sourcing_contract_return_submissions WHERE sourcing_case_id=NEW.sourcing_case_id);
  SELECT * INTO previous FROM sourcing_contract_documents WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1;
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.information_refresh_event_id;
  IF event.action='sourcing.contract.schedule.publish' THEN
    IF NOT EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change
      WHERE change.reserved_document_id=NEW.sourcing_contract_document_id AND change.status='generating'
        AND change.sourcing_case_id=NEW.sourcing_case_id AND change.base_document_id=previous.sourcing_contract_document_id
        AND change.reserved_number=NEW.contract_number AND event.entity_type='sourcing_case' AND event.entity_id=NEW.sourcing_case_id::text
        AND event.actor_id=NEW.prepared_by AND event.actor_roles @> ARRAY['production_management']::text[]
        AND event.authorization_capability='sourcing:decision:record' AND sourcing_schedule_actor_can_write(event.actor_id)
        AND event.reason=change.reason AND event.after_state->>'scheduleId'=change.schedule_change_id::text
        AND event.after_state->>'attemptId'=change.attempt_id::text
        AND sourcing_schedule_basis_current(change.sourcing_case_id,change.base_document_id,change.base_fingerprint))
      OR NEW.revision_of IS DISTINCT FROM previous.sourcing_contract_document_id
      OR NEW.information_revision<>previous.information_revision+1 OR NEW.contract_version<>previous.contract_version+1
      OR (NEW.sourcing_approval_snapshot_id,NEW.sourcing_decision_id,NEW.identity_version,NEW.template_version,NEW.approval_snapshot)
         IS DISTINCT FROM (previous.sourcing_approval_snapshot_id,previous.sourcing_decision_id,previous.identity_version,previous.template_version,previous.approval_snapshot)
      OR NEW.status<>'generation_pending' OR cardinality(NEW.missing_fields)<>0
    THEN RAISE EXCEPTION 'schedule publication must use the reserved current contract and original template' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  IF creator IS NULL OR previous.sourcing_contract_document_id IS NULL OR event.event_id IS NULL
    OR event.action<>'sourcing.contract.information.refresh' OR event.entity_type<>'sourcing_contract_document'
    OR event.entity_id<>NEW.sourcing_contract_document_id::text OR event.actor_id<>NEW.prepared_by
    OR event.before_state->>'documentId' IS DISTINCT FROM previous.sourcing_contract_document_id::text
    OR event.after_state->'supplierValues' IS DISTINCT FROM (
      SELECT jsonb_object_agg(key,value) FROM jsonb_each(NEW.approval_snapshot) WHERE key=ANY(fields))
    OR NOT (event.actor_roles @> ARRAY['root_superuser']::text[] OR (NOT returned AND (
      event.actor_roles @> ARRAY['production_management']::text[] AND event.authorization_capability='sourcing:decision:record'
      OR event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=creator AND event.authorization_capability='sourcing:contract:record')))
    OR NEW.revision_of IS DISTINCT FROM previous.sourcing_contract_document_id
    OR NEW.information_revision<>previous.information_revision+1 OR NEW.contract_version<>previous.contract_version+1
    OR NEW.sourcing_approval_snapshot_id<>previous.sourcing_approval_snapshot_id
    OR NEW.sourcing_decision_id<>previous.sourcing_decision_id OR NEW.identity_version<>previous.identity_version
    OR (event.after_state->>'mode'='manual_content' AND (
      NOT event.actor_roles @> ARRAY['root_superuser']::text[]
      OR EXISTS(SELECT 1 FROM sourcing_finance_reconciliations WHERE sourcing_contract_document_id=previous.sourcing_contract_document_id)))
    OR NEW.template_version IS DISTINCT FROM (CASE WHEN event.after_state->>'mode'='manual_content'
      THEN previous.template_version
      ELSE (SELECT max(template_version) FROM sourcing_contract_template_versions WHERE effective_from<=CURRENT_TIMESTAMP AND tax_included=(SELECT tax_included FROM sourcing_contract_template_versions WHERE template_version=previous.template_version)) END)
    OR (event.after_state->>'templateVersion')::integer IS DISTINCT FROM NEW.template_version
    OR (NEW.approval_snapshot-fields) IS DISTINCT FROM (previous.approval_snapshot-fields)
  THEN RAISE EXCEPTION 'supplier refresh requires authorized unchanged contract and audit' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

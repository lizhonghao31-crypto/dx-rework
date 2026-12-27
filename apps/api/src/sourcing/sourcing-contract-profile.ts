import type {PoolClient} from "pg";
type Db = Pick<PoolClient,"query">;

// Record the selected profile once. A change to a template cannot silently change a pending offer.
export async function chooseContractTemplate(db:Db,taxIncluded:boolean) {
  const row=(await db.query<{version:number}>(
    `SELECT template_version AS version FROM sourcing_contract_template_versions
      WHERE effective_from<=CURRENT_TIMESTAMP AND tax_included=$1 ORDER BY template_version DESC LIMIT 1`,[taxIncluded])).rows[0];
  if(!row) throw new Error("合同模板尚未完成初始化");
  return {taxIncluded,contractTemplateVersion:row.version};
}

// An existing document wins, including an explicit refresh. A price-only revision stays
// on its original contract. Pre-migration offers have no election and remain untaxed.
export async function decisionContractTemplate(db:Db,decisionId:string) {
  return (await db.query<{version:number;taxIncluded:boolean;partyAName:string}>(`
    SELECT t.template_version AS version,t.tax_included AS "taxIncluded",
      coalesce(manual.content->>'partyAName',t.party_a_name) AS "partyAName"
    FROM sourcing_decisions d JOIN operation_events orig ON orig.event_id=d.operation_event_id
    LEFT JOIN sourcing_factory_change_requests r ON r.factory_change_request_id=d.source_change_request_id
    LEFT JOIN operation_events req ON req.event_id=r.operation_event_id
    LEFT JOIN sourcing_factory_change_decisions m ON m.factory_change_request_id=r.factory_change_request_id
      AND m.decision_role='production_management' AND m.decision='approved'
    LEFT JOIN operation_events mgr ON mgr.event_id=m.operation_event_id
    LEFT JOIN LATERAL (
      SELECT template_version,sourcing_contract_document_id FROM sourcing_contract_documents
      WHERE sourcing_decision_id=d.sourcing_decision_id OR
        (d.source_type='price_reapplication' AND sourcing_decision_id=d.supersedes_decision_id)
      ORDER BY contract_version DESC LIMIT 1
    ) doc ON true
    LEFT JOIN sourcing_contract_content_overrides manual USING(sourcing_contract_document_id)
    JOIN sourcing_contract_template_versions t ON t.template_version=coalesce(
      doc.template_version,(mgr.after_state->>'contractTemplateVersion')::int,
      (req.after_state->>'contractTemplateVersion')::int,(orig.after_state->>'contractTemplateVersion')::int,
      (SELECT max(template_version) FROM sourcing_contract_template_versions
        WHERE NOT tax_included AND effective_from<=CURRENT_TIMESTAMP))
    WHERE d.sourcing_decision_id=$1`,[decisionId])).rows[0];
}
export async function transferContractTemplate(db:Db,requestId:string) {
  return (await db.query<{taxIncluded:boolean;partyAName:string}>(`
    SELECT t.tax_included AS "taxIncluded",t.party_a_name AS "partyAName"
    FROM sourcing_factory_change_requests r JOIN operation_events req ON req.event_id=r.operation_event_id
    LEFT JOIN sourcing_factory_change_decisions m ON m.factory_change_request_id=r.factory_change_request_id
      AND m.decision_role='production_management' AND m.decision='approved'
    LEFT JOIN operation_events mgr ON mgr.event_id=m.operation_event_id
    JOIN sourcing_contract_template_versions t ON t.template_version=coalesce(
      (mgr.after_state->>'contractTemplateVersion')::int,(req.after_state->>'contractTemplateVersion')::int)
    WHERE r.factory_change_request_id=$1`,[requestId])).rows[0];
}

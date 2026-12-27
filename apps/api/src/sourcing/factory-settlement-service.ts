import {createHash,randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import type {OperationEventRepository} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import type {RecordSourcingFinanceReconciliation} from "@dx-rework/contracts";

type Settlement = {
  decision_id:string; approved_id:string; decision_version:number; current_factory:boolean;
  supplier_id:string; supplier_code:string; supplier_name:string; quantity:number;
  unit_price:string; total_amount:string; document_id:string; contract_version:number; contract_fingerprint:string;
  tax_included:boolean; party_a_name:string; contract_number:string; pdf_attachment_id:string|null; status:string; result:string|null;
  lines:{position:number;styleNo:string;color:string|null;quantity:number;unitPrice:string;totalAmount:string}[];
};
type Query=Pick<PoolClient,"query">;
export async function factorySettlements(client:Query,caseId:string){
 const result=await client.query<Settlement>(`SELECT f.*, f.execution_id AS decision_id, r.result, t.tax_included,
     coalesce(o.content->>'partyAName',t.party_a_name) AS party_a_name
   FROM sourcing_execution_settlements($1) f
   JOIN sourcing_contract_documents doc ON doc.sourcing_contract_document_id=f.document_id
   JOIN sourcing_contract_template_versions t ON t.template_version=doc.template_version
   LEFT JOIN sourcing_contract_content_overrides o ON o.sourcing_contract_document_id=f.document_id
   LEFT JOIN LATERAL (
     SELECT result FROM sourcing_finance_reconciliations
     WHERE sourcing_case_id=$1 AND sourcing_contract_document_id=f.document_id
       AND factory_decision_id=f.execution_id AND approved_lines=f.lines
     ORDER BY reconciliation_version DESC LIMIT 1
   ) r ON true ORDER BY f.decision_version`,[caseId]);
 return result.rows.map(row=>{
   if (!row.lines?.length || !row.document_id)
     throw new ApplicationError("CONFLICT","工厂份额与批准明细未能逐行对应，请核对转厂和合同记录",409);
   const allocation=createHash("sha256").update(JSON.stringify([
     row.decision_id,row.approved_id,row.document_id,row.contract_fingerprint,row.lines,
   ])).digest("hex");
   return {...row,allocation};
 });
}
export async function reconcileFactory(client:PoolClient,actor:TrustedActorContext,caseId:string,
 input:RecordSourcingFinanceReconciliation & {factoryDecisionId:string},events:OperationEventRepository){
 const source=(await factorySettlements(client,caseId)).find(s=>s.decision_id===input.factoryDecisionId);
 if(!source || source.current_factory || source.document_id!==input.expectedContractDocumentId || source.allocation!==input.expectedAllocation)
   throw new ApplicationError("CONFLICT","工厂份额或合同已更新，请重新读取本厂明细再核对",409);
 if(source.status!=="ready"||!source.pdf_attachment_id)throw new ApplicationError("INVALID_STATE_TRANSITION","本厂合同 PDF 尚未就绪；请订单跟单在本单合同页核对当前工厂对应的合同生成结果，财务取得有效合同后再核对",409);
 const id=randomUUID(),version=Number((await client.query("SELECT COALESCE(max(reconciliation_version),0)+1 AS version FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1",[caseId])).rows[0].version);
 const difference=input.result==="difference",reason=difference?input.differenceReason!.trim():null,fields=input.differenceFields??[];
 const event=await events.append(client,actor,{action:difference?"sourcing.finance.difference":"sourcing.finance.matched",entityType:"sourcing_case",entityId:caseId,
  after:{factoryDecisionId:input.factoryDecisionId,contractDocumentId:source.document_id,approvedId:source.approved_id,allocation:source.allocation,reconciliationId:id,reconciliationVersion:version,result:input.result,differenceFields:fields},...(reason?{reason}:{})});
 await client.query(`INSERT INTO sourcing_finance_reconciliations(sourcing_reconciliation_id,sourcing_case_id,reconciliation_version,sourcing_decision_id,
  sourcing_contract_document_id,contract_version,contract_fingerprint,actual_supplier_id,actual_supplier_code_snapshot,actual_supplier_name_snapshot,
  actual_unit_price,actual_quantity,actual_total_amount,result,difference_fields,difference_reason,reconciled_by,operation_event_id,request_id,factory_decision_id)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
  [id,caseId,version,source.approved_id,source.document_id,source.contract_version,source.contract_fingerprint,source.supplier_id,source.supplier_code,source.supplier_name,
   source.unit_price,source.quantity,source.total_amount,input.result,fields,reason,actor.actorId,event,actor.requestId,input.factoryDecisionId]);
}

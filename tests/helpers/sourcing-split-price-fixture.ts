import {randomUUID} from "node:crypto";
import {OperationEventRepository} from "../../apps/api/src/tools/repositories.js";
import {factoryTransferLines,transferProductionFactory} from "../../apps/api/src/sourcing/factory-transfer-service.js";
import type {businessAnchorFixture} from "./business-anchor-fixture.js";

// Synthetic input for the finance reader. The current transfer form only takes one price.
// Insert both approved lines once, before generating the real document. No prewritten
// finance entries, rewritten approvals, replacement views or disabled constraints.
export async function seedTwoPriceTransfer(f:Awaited<ReturnType<typeof businessAnchorFixture>>,id:string,supplierId:string) {
  const reason="TEST 历史分厂合同，黑30×14，蓝40×11";
  const merch={...f.people.merchandiser!,authorizationCapability:"sourcing:factory_change:request"};
  const manager={...f.people["production-management"]!,authorizationCapability:"sourcing:factory_change:verify",requestId:randomUUID()};
  // The old request header stores a single four-place rate. 860 / 70 = 12.2857.
  await f.sourcing.requestFactoryChange(merch,id,{supplierId,unitPrice:"12.2857",changeReason:reason},randomUUID());
  const client=await f.db.connect();
  const decision=randomUUID(),snapshot=randomUUID();
  let document:string|null;
  try{
    await client.query("BEGIN");
    const request=(await client.query(`SELECT r.* FROM sourcing_factory_change_requests r
      JOIN sourcing_cases c USING(sourcing_case_id)
      WHERE r.sourcing_case_id=$1 AND r.proposed_supplier_id=$2 AND r.change_reason=$3 AND NOT r.requires_owner_approval
        AND r.proposed_quantity=70 AND r.proposed_total_amount=860 FOR UPDATE OF c`,[id,supplierId,reason])).rows[0];
    if(!request)throw Error("TEST requires the 70-unit transfer proposal");
    const {from_decision_id:previous,factory_change_request_id:requestId}=request;
    const lines=await factoryTransferLines(client,id,previous);
    if(lines.length!==2||lines[0]!.quantity!==30||lines[1]!.quantity!==40)throw Error("TEST transfer quantities changed");
    const event=await new OperationEventRepository().append(client,manager,{
      action:"sourcing.factory_change.effective",entityType:"sourcing_case",entityId:id,reason,
      before:{status:"pending_finance_reconciliation",decisionId:previous,factoryChangeRequestId:requestId},
      after:{status:"pending_finance_reconciliation",decision:"approved",reviewerRole:"production_management",effective:true,
        requiresOwnerApproval:false,supplierId,quantity:70,unitPrice:request.proposed_unit_price,totalAmount:request.proposed_total_amount,
        linePrices:[{position:1,unitPrice:"14"},{position:2,unitPrice:"11"}]}});
    await client.query(`INSERT INTO sourcing_factory_change_decisions(factory_change_decision_id,factory_change_request_id,decision,
      verification_reason,verified_by,operation_event_id,request_id,decision_role)
      VALUES($1,$2,'approved',$3,$4,$5,$6,'production_management')`,[randomUUID(),requestId,reason,manager.actorId,event,manager.requestId]);
    await client.query(`INSERT INTO sourcing_decisions(sourcing_decision_id,sourcing_case_id,decision_version,source_type,
      supersedes_decision_id,source_change_request_id,supplier_id,supplier_code_snapshot,supplier_name_snapshot,
      unit_price,quantity,total_amount,decision_reason,decided_by,operation_event_id,request_id,crafts,cutting_process,cutting_process_other)
      SELECT $1,r.sourcing_case_id,d.decision_version+1,'factory_change',d.sourcing_decision_id,r.factory_change_request_id,
        r.proposed_supplier_id,r.proposed_supplier_code_snapshot,r.proposed_supplier_name_snapshot,r.proposed_unit_price,
        r.proposed_quantity,r.proposed_total_amount,r.change_reason,$3,$4,$5,d.crafts,d.cutting_process,d.cutting_process_other
      FROM sourcing_factory_change_requests r JOIN sourcing_decisions d ON d.sourcing_decision_id=r.from_decision_id
      WHERE r.factory_change_request_id=$2`,[decision,requestId,manager.actorId,event,manager.requestId]);
    await client.query(`INSERT INTO sourcing_decision_lines(sourcing_decision_id,sourcing_case_id,position,quantity,unit_price,total_amount)
      VALUES($1,$2,1,30,14,420),($1,$2,2,40,11,440)`,[decision,id]);
    await client.query(`INSERT INTO sourcing_approval_snapshots(sourcing_approval_snapshot_id,sourcing_case_id,sourcing_decision_id,
      decision_version,supplier_id,supplier_code_snapshot,supplier_name_snapshot,supplier_address,contract_entity_name,
      party_b_representative,payee_name,bank_account,bank_name,quantity,total_amount,daxing_unit_price,estimated_cut_piece_send_date,
      delivery_date,processes,approved_by,operation_event_id,request_id,gender,style_name_snapshot)
      SELECT $1,d.sourcing_case_id,d.sourcing_decision_id,d.decision_version,d.supplier_id,d.supplier_code_snapshot,d.supplier_name_snapshot,
        s.address,s.contract_entity_name,s.party_b_representative,s.payee_name,s.bank_account,s.bank_name,d.quantity,d.total_amount,
        a.daxing_unit_price,sourcing_effective_send_date(d.sourcing_case_id,a.estimated_cut_piece_send_date),
        sourcing_effective_delivery_date(d.sourcing_case_id,a.delivery_date),a.processes,d.decided_by,d.operation_event_id,d.request_id,
        a.gender,a.style_name_snapshot
      FROM sourcing_decisions d JOIN current_supplier_catalog s USING(supplier_id)
      JOIN sourcing_approval_snapshots a ON a.sourcing_decision_id=d.supersedes_decision_id WHERE d.sourcing_decision_id=$2`,[snapshot,decision]);
    await client.query(`INSERT INTO sourcing_approval_snapshot_lines(sourcing_approval_snapshot_id,position,style_no,alternate_style_no,color,quantity,unit_price,total_amount)
      SELECT $1,l.position,c.style_no,c.alternate_style_no,c.color,l.quantity,l.unit_price,l.total_amount
      FROM sourcing_decision_lines l JOIN current_sourcing_case_lines c USING(sourcing_case_id,position) WHERE l.sourcing_decision_id=$2`,[snapshot,decision]);
    document=await f.contracts.prepareForApproval(client,snapshot,manager,true);
    if(!document)throw Error("TEST missing transfer document");
    await transferProductionFactory(client,id,previous,decision,event);
    await client.query("COMMIT");
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
  return (await f.contracts.generateIfReady(manager,id,document)).item;
}

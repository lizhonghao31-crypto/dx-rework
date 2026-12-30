import type {PoolClient} from 'pg';
import type {FactoryScope} from './factory-batch-ledger.js';

type CutScope=FactoryScope&{cuttingOrderId:string;factory?:{decisionId:string;approvalId:string;supplierId:string;contractId:string}};
type CutRow={lineId:string;cuttingOrderId:string|null;actual:number|null};
export type WarehouseFactoryDispatchEvidence={
 sourcingCaseId:string;sourcingDecisionId:string;approvalSnapshotId:string;contractDocumentId:string;cuts:CutScope[];
};

/** Capture only certified original line-to-cut links. Do not reconstruct a
 * missing or ambiguous legacy link from style, factory name or PO text. */
export async function warehouseFactoryDispatchEvidence(db:Pick<PoolClient,'query'>,orderId:string,
 approval:Omit<WarehouseFactoryDispatchEvidence,'cuts'>,requested?:readonly FactoryScope[]):Promise<WarehouseFactoryDispatchEvidence|null>{
 const rows=(await db.query<CutRow>(`SELECT po.line_id AS "lineId",cut.cutting_order_id AS "cuttingOrderId",actual.actual_cut_count::int AS actual
  FROM digital_production_po_lines po
  LEFT JOIN digital_production_child_lines link ON link.module='cutting' AND link.production_order_id=po.production_order_id AND link.line_id=po.line_id
  LEFT JOIN cutting_orders cut ON cut.cutting_order_id=link.child_id AND cut.sourcing_case_id=$2
  LEFT JOIN current_cutting_records actual ON actual.cutting_order_id=cut.cutting_order_id
  WHERE po.production_order_id=$1 ORDER BY po.position,cut.cutting_order_id`,[orderId,approval.sourcingCaseId])).rows;
 const scope=requested??rows.map(row=>({lineId:row.lineId,quantity:row.actual??0}));
 if(!scope.length||new Set(scope.map(row=>row.lineId)).size!==scope.length)return null;
 const cuts:CutScope[]=[];
 for(const item of scope){
  const linked=rows.filter(row=>row.lineId===item.lineId);
  if(linked.length!==1||!linked[0]?.cuttingOrderId||linked[0].actual===null||
     !Number.isSafeInteger(item.quantity)||item.quantity<=0||item.quantity>linked[0].actual)return null;
  cuts.push({...item,cuttingOrderId:linked[0].cuttingOrderId});
 }
 if(new Set(cuts.map(row=>row.cuttingOrderId)).size!==cuts.length)return null;
 // A single trip can include untouched POs retained by the original factory.
 // Persist the approval on each cut instead of reassigning earlier trips later.
 const allocations=await db.query(`SELECT cut.cutting_order_id,share.current_factory,share.approved_id,a.sourcing_approval_snapshot_id,
    share.document_id,share.supplier_id,share.status
   FROM sourcing_execution_settlements($1) share
   JOIN sourcing_approval_snapshots a ON a.sourcing_decision_id=share.approved_id
   CROSS JOIN LATERAL jsonb_array_elements(share.lines) line
   JOIN cutting_orders cut ON cut.sourcing_case_id=$1 AND cut.sourcing_line_position=(line->>'position')::int
   WHERE cut.cutting_order_id=ANY($2::uuid[])`,[approval.sourcingCaseId,cuts.map(l=>l.cuttingOrderId)]);
 for(const cut of cuts){
  const matches=allocations.rows.filter(r=>r.cutting_order_id===cut.cuttingOrderId);
  // A partially completed PO transfers its uncompleted remainder only.
  const actual=matches.find(r=>r.current_factory)??matches[0];
  if(matches.length===1&&actual&&!actual.current_factory){
   cut.factory={decisionId:actual.approved_id,approvalId:actual.sourcing_approval_snapshot_id,
    supplierId:actual.supplier_id,contractId:actual.document_id};
  }
 }
 return {...approval,cuts};
}

type DispatchScopeRow=CutScope&{orderId:string;factId:string;productionId:string;factoryDecisionId:string|null;dispatchedAt:Date;eligibleAt:Date};
/** The physical dispatch date is immutable. A transferred portion can be
 * received by its new owner only after the transfer takes effect. */
async function scopes(db:Pick<PoolClient,'query'>,orderIds:readonly string[],followTransfers:boolean){
 if(!orderIds.length)return [];
 const rows=(await db.query<DispatchScopeRow>(`SELECT master_id AS "orderId",fact_id AS "factId",dispatched_at AS "dispatchedAt",
  production_id AS "productionId",factory_id AS "factoryDecisionId",cut_id AS "cuttingOrderId",line_id AS "lineId",
  units AS quantity,eligible_at AS "eligibleAt" FROM sourcing_receiving_dispatches($1::uuid[],$2)`,[[...new Set(orderIds)],followTransfers])).rows;
 return rows.map(row=>({...row,dispatchedAt:row.dispatchedAt.toISOString(),eligibleAt:row.eligibleAt.toISOString()}));
}

export async function readWarehouseReturnScopesForOrders(db:Pick<PoolClient,'query'>,orderIds:readonly string[]){
 return scopes(db,orderIds,true);
}

export async function readWarehouseFactoryDispatchScopesForOrders(db:Pick<PoolClient,'query'>,orderIds:readonly string[]){
 return (await scopes(db,orderIds,false)).map(({orderId,factId,productionId,factoryDecisionId,cuttingOrderId,lineId,quantity,dispatchedAt})=>
  ({orderId,factId,productionId,factoryDecisionId,cuttingOrderId,lineId,quantity,dispatchedAt}));
}

export async function readWarehouseFactoryDispatchScopes(db:Pick<PoolClient,'query'>,orderId:string){
 return readWarehouseFactoryDispatchScopesForOrders(db,[orderId]);
}

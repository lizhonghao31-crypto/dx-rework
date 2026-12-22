import type {PoolClient} from 'pg';
import type {DigitalOrder} from '@dx-rework/contracts/digital-production';
import type {InstructionExecutionLine} from '@dx-rework/contracts/production-instruction';
import {craftStepLabel} from '@dx-rework/contracts/digital-craft';
import {journeyCutScopes} from './journey-cut-scopes.js';
import {scopes,type BatchFact} from './factory-batch-ledger.js';
import {fixedCraftSteps} from './fixed-craft-steps.js';

type Movement=Pick<BatchFact,'fact_id'|'kind'|'payload'>;
type Db=Pick<PoolClient,'query'>;

// The original instruction and production changes must stop replacing the
// physical route at the same first real cut, even before the last PO is cut.
export async function instructionCutStarted(db:Db,id:string){
    return Boolean((await db.query(`SELECT 1 FROM digital_production_child_links l JOIN cutting_orders c ON c.sourcing_case_id=l.child_id
      JOIN cutting_records r ON r.cutting_order_id=c.cutting_order_id WHERE l.module='sourcing' AND l.production_order_id=$1 LIMIT 1`, [id])).rowCount);
}

// A receipt, an issue and an approval may advance while the editable workbook
// and its displayed factory name remain exactly the same. Only immutable keys
// join the existing revision check. No values or prices enter the factory copy.
export async function instructionExecutionRevision(db:Db,order:Pick<DigitalOrder,'productionOrderId'|'sourceId'>){
 const {rows}=await db.query(`SELECT
  ARRAY(SELECT a.sourcing_approval_snapshot_id FROM sourcing_approval_snapshots a
    JOIN digital_production_child_links l ON l.module='sourcing' AND l.child_id=a.sourcing_case_id
    WHERE l.production_order_id=$1 ORDER BY 1) AS approvals,
  ARRAY(SELECT event_id FROM digital_production_task_events WHERE resource_kind='order'
    AND resource_id=$1 AND event_kind='bulk_materials_dispatched' ORDER BY 1) AS issued,
  ARRAY(SELECT record_id::text||':'||max(version) FROM digital_preparation_material_versions
   WHERE kind IN ('fabric_receipt','accessories_ready') AND ((resource_kind='order' AND resource_id=$1)
    OR (resource_kind='source' AND resource_id=$2)) GROUP BY record_id ORDER BY 1) AS received`,
 [order.productionOrderId,order.sourceId??null]);
 return rows[0];
}

type Step={ref:string|null;label:string};
type Progress={lineId:string;ordered:number;cut:number|null};
export function executionLines(lines:Progress[],steps:Step[],facts:Movement[]):InstructionExecutionLine[]{
 const returns=new Map(facts.filter(f=>f.kind==='工艺回仓').map(f=>[f.fact_id,f.payload.stepRef??null]));
 return lines.map(({lineId,ordered,cut})=>{
  // Never add rework, a return or a later step to first-pass pieces.
  // An unscoped legacy movement does not prove that zero pieces were sent.
  function issued(kind:string,step?:Step){
   let total=0;
   for(const fact of facts){
    if(fact.kind!==kind)continue;
    const data=fact.payload;
    if(step&&data.stepRef!=null&&data.stepRef!==step.ref&&steps.some(s=>s.ref===data.stepRef))continue;
    const rows=scopes(data.lines);
    if(!rows.length||!Array.isArray(data.lines)||rows.length!==data.lines.length)return null;
    const own=rows.filter(row=>row.lineId===lineId);
    if(!own.length)continue;
    if(own.length!==1||step&&(data.stepRef??null)!==step.ref)return null;
    if(step&&data.fromReturnId){
     const from=returns.get(String(data.fromReturnId));
     if(from===undefined)return null;
     if(from===step.ref)continue;
     if(!steps.some(entry=>entry.ref===from))return null;
    }
    total+=own[0]!.quantity;
   }
   return cut===null||total>cut?null:total;
  }
  const dispatched=issued('仓库实际发厂');
  const processes=steps.map(step=>{
   const sent=issued('工艺发出',step);
   // In-flight work stays protected along with completed work. Only the
   // ordered portion of a cut surplus can be in an order change.
   const remaining=sent===null||dispatched===null||dispatched>sent?null:Math.max(0,ordered-sent);
   return {label:step.label,sent,remaining};
  });
  return {lineId,ordered,cut,uncut:cut===null?null:Math.max(0,ordered-cut),dispatched,processes};
 });
}

// Caller has checked internal instruction access. Explicit historical versions
// and factory printouts never acquire live production state.
export async function instructionExecution(db:Db,order:DigitalOrder,craft:string){
 const id=order.productionOrderId;
 const identities=await journeyCutScopes(db,id);
 const records=(await db.query(`SELECT c.cutting_order_id,c.actual_cut_count::int AS quantity
  FROM current_cutting_records c JOIN digital_production_child_lines l ON l.child_id=c.cutting_order_id
  WHERE l.module='cutting' AND l.production_order_id=$1`,[id])).rows;
 const route=(await db.query('SELECT preparation_id,secondary_craft FROM digital_factory_routes WHERE production_order_id=$1',[id])).rows[0];
 const facts=route?(await db.query<Movement>(`SELECT fact_id,kind,payload FROM digital_factory_facts
   WHERE preparation_id=$1 ORDER BY sequence`,[route.preparation_id])).rows:[];
 const fixed=route?await fixedCraftSteps(db,route.preparation_id):[];
 const name=route?.secondary_craft??craft;
 const steps:Step[]=fixed.length?fixed.map(step=>({ref:step.stepId,label:craftStepLabel(step)})):
  name&&name!=='无'&&name!=='沿用开发'?[{ref:null,label:name}]:[];
 const lines=order.lines.map(row=>{
  const identity=identities.find(scope=>scope.lineId===row.lineId);
  const cut=identity?.status==='verified'?records.find(rec=>rec.cutting_order_id===identity.cuts[0]!.cuttingOrderId)?.quantity??0:null;
  return {lineId:row.lineId,ordered:row.sizes.reduce((n,size)=>n+size.quantity,0),cut};
 });
 return executionLines(lines,steps,facts);
}

import {activeCountedCraftChecks,factoryBatchLedger,factoryBatchReleaseAvailable,scopes,type BatchCheck,type BatchFact} from './factory-batch-ledger.js';
import {fixedCraftSteps} from './fixed-craft-steps.js';
import type {WarehouseCraftOccupationReader} from './warehouse-craft-movement.js';

/** Exact occupation projection for the selected returns in one snapshot. */
async function readReturnOccupations(db:Parameters<WarehouseCraftOccupationReader>[0],scope:Parameters<NonNullable<WarehouseCraftOccupationReader['readReturns']>>[1],ids:readonly string[]){
 const result=new Map<string,NonNullable<Awaited<ReturnType<WarehouseCraftOccupationReader>>>>();
 if(!ids.length)return result;
 const route=(await db.query(`SELECT 1 FROM digital_factory_routes
  WHERE preparation_id=$1 AND production_order_id=$2 AND route_schema_version=2`,[scope.preparationId,scope.orderId])).rowCount;
 if(!route)return result;
 const steps=await fixedCraftSteps(db,scope.preparationId),position=steps.findIndex(step=>step.stepId===scope.stepRef);
 if(position<0)return result;
 const {rows:facts}=await db.query<BatchFact>(`SELECT fact_id,kind,payload,occurred_at FROM digital_factory_facts
  WHERE preparation_id=$1 AND kind IN ('工艺发出','工艺回仓','仓库实际发厂') ORDER BY sequence`,[scope.preparationId]);
 const byId=new Map(facts.map(fact=>[fact.fact_id,fact]));
 const returns=ids.map(id=>byId.get(id)).filter((fact):fact is BatchFact=>fact?.kind==='工艺回仓'&&typeof fact.payload.stepRef==='string'&&
  (fact.payload.stepRef===scope.stepRef||fact.payload.stepRef===steps[position-1]?.stepId));
 if(!returns.length)return result;
 const keys=returns.map(fact=>fact.fact_id);
 const {rows:allChecks}=await db.query<BatchCheck>(`SELECT check_id,return_fact_id,line_id,result,allow_dispatch,dispatch_reason,checked_at,quantity_scope,supersedes_check_id
  FROM digital_factory_qc WHERE preparation_id=$1 AND return_fact_id=ANY($2::uuid[]) ORDER BY sequence`,[scope.preparationId,keys]);
 const {rows:allHolds}=await db.query<{rework_id:string;return_fact_id:string;check_id:string;line_id:string;quantity:number}>(`SELECT r.rework_order_id AS rework_id,
  q.check_id,q.return_fact_id,q.line_id,r.rework_quantity::int AS quantity FROM rework_orders r JOIN digital_factory_qc q ON q.check_id=r.source_craft_qc_check_id
  WHERE q.preparation_id=$1 AND q.return_fact_id=ANY($2::uuid[]) AND r.status NOT IN ('cancelled','deleted')`,[scope.preparationId,keys]);
 for(const source of returns){
  const original=scopes(source.payload.lines);
  if(!original.length||new Set(original.map(line=>line.lineId)).size!==original.length)continue;
  const checks=allChecks.filter(check=>check.return_fact_id===source.fact_id),holds=allHolds.filter(hold=>hold.return_fact_id===source.fact_id);
  const rows=factoryBatchLedger(original,facts,checks,false).batches.find(batch=>batch.factId===source.fact_id)?.rows;
  if(!rows)continue;
  const lines=rows.flatMap(row=>{
   const active=activeCountedCraftChecks(checks.filter(item=>item.line_id===row.lineId));
   // A valid exceptional release never transfers pieces held by original
   // rework; deduct only what remains here after actual repair issues.
   if(!active.length)return [];
   const reserved=holds.filter(hold=>hold.line_id===row.lineId&&active.some(check=>check.allow_dispatch&&hold.check_id===check.check_id)).reduce((sum,hold)=>{
    const moved=facts.filter(fact=>fact.kind==='工艺发出'&&fact.payload.fromReturnId===source.fact_id&&
     (fact.payload.warehouseMotion as {reworkId?:string}|undefined)?.reworkId===hold.rework_id)
     .reduce((count,fact)=>count+(scopes(fact.payload.lines).find(line=>line.lineId===row.lineId)?.quantity??0),0);
    return sum+Math.max(0,hold.quantity-moved);
   },0);
   const releasable=Math.max(0,factoryBatchReleaseAvailable(row)-reserved);
   return releasable<row.available?[{lineId:row.lineId,quantity:row.available-releasable}]:[];
  });
  result.set(source.fact_id,{...scope,sourceFactId:source.fact_id,lines});
 }
 return result;
}

/** Authoritative X5 disposition for an exact X3 write. The caller owns the
 * existing order lock; reading this projection provides no write authority. */
export const readQualityWarehouseCraftOccupation:WarehouseCraftOccupationReader=Object.assign(async(db:Parameters<WarehouseCraftOccupationReader>[0],scope:Parameters<WarehouseCraftOccupationReader>[1])=>{
 if(scope.sourceFactId){
  const fact=(await db.query<{kind:string;stepRef:string}>(`SELECT f.kind,f.payload->>'stepRef' AS "stepRef" FROM digital_factory_facts f
   JOIN digital_factory_routes r USING(preparation_id) WHERE f.fact_id=$1 AND r.preparation_id=$2 AND r.production_order_id=$3 AND r.route_schema_version=2`,
   [scope.sourceFactId,scope.preparationId,scope.orderId])).rows[0];
  if(fact?.kind==='工艺回仓')return (await readReturnOccupations(db,scope,[scope.sourceFactId])).get(scope.sourceFactId)??null;
  if(fact?.kind!=='工艺发出'||fact.stepRef!==scope.stepRef)return null;
 }else if(!(await db.query(`SELECT 1 FROM digital_factory_routes WHERE preparation_id=$1 AND production_order_id=$2 AND route_schema_version=2`,
   [scope.preparationId,scope.orderId])).rowCount)return null;
 const position=(await fixedCraftSteps(db,scope.preparationId)).findIndex(step=>step.stepId===scope.stepRef);
 return position>=0&&(scope.sourceFactId!==null||position===0)?{...scope,lines:[]}:null;
},{readReturns:readReturnOccupations});

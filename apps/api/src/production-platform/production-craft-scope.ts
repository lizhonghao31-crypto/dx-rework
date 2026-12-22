import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {productionTrials} from './production-trials.js';
import type {PoolClient} from 'pg';
import type {ProductionLine} from '@dx-rework/contracts/digital-development';
import {craftStepIdentity,craftStepLabel,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {ApplicationError} from '../platform/errors.js';
import {fixedCraftSteps} from './fixed-craft-steps.js';
import {executionLines} from './instruction-execution-scope.js';
import {productionLines} from './production-change-scope.js';
import type {BatchFact} from './factory-batch-ledger.js';

type DB=Pick<PoolClient,'query'>;
export type Range={total:number;lines:ProductionLine[]};
const fail=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_CONFLICT',message,409);};
// A label such as 特殊工艺 can survive adding a second operation. Match the
// newly adopted operations to this preparation, never to an earlier version.
export async function hasAdoptedCraftSteps(db:DB,sourceId:string,round:number,preparationId:string,instruction:InstructionDocument){
 const active=(await productionTrials(db,sourceId)).filter(t=>t.round===round&&t.adopted&&!t.stopped);
 if(!active.length)return true;
 const fixed=await fixedCraftSteps(db,preparationId);
 const required=fixed.length?fixed:instruction.craftSteps??[];
 return active.every(({step})=>required.length
  ?required.some(item=>craftStepIdentity(item)===craftStepIdentity(step)&&item.specialCraft?.version===step.specialCraft?.version)
  :step.craftKind!=='special'&&instruction.secondaryCraft===craftStepLabel(step));
}
export async function currentCraftRanges(db:DB,sourceId:string,orderId:string|null,version?:number,includeRemoved=false){
 const map=new Map<string,Range>();
 if(!orderId||!(await db.query("SELECT to_regclass('digital_development_amendments') AS available")).rows[0].available)return map;
 const rows=await db.query(`SELECT changes->0 AS change FROM digital_development_amendments WHERE source_id=$1
  AND changes->0->>'field'='productionCraft' AND ($2::integer IS NULL OR document_version<=$2) ORDER BY document_version`,[sourceId,version??null]);
 for(const {change} of rows.rows){
  if(change.removedKey){
   if(includeRemoved)map.set(change.removedKey,{total:0,lines:[]});else map.delete(change.removedKey);
  }
  if(change.stepKey&&change.after&&!change.range)map.delete(change.stepKey);
  if(change.range&&change.stepKey)map.set(change.stepKey,change.range);
 }
 return map;
}
export function checkedRange(range:Range,lines:ProductionLine[]){
 if(lines.reduce((n,l)=>n+l.quantity,0)!==range.total||range.lines.some(item=>!lines.some(l=>l.lineId===item.lineId&&l.quantity>=item.quantity&&l.color===item.color)))
  fail('工艺适用 PO 或数量有变化，请核对原依据');
 return range;
}
export async function craftRange(db:DB,sourceId:string,orderId:string|null,oldStep:CraftStepChoice|undefined,selected:string[]|undefined,remove:boolean){
 if(!orderId){
  if(selected?.length)fail('开发单不能引用其他订单的 PO');
  return;
 }
 const lines=await productionLines(db,orderId);
 const key=oldStep&&craftStepIdentity(oldStep);
 const existing=key&&(await currentCraftRanges(db,sourceId,orderId)).get(key);
 const scope=existing?checkedRange(existing,lines).lines:lines;
 const ids=selected??scope.map(l=>l.lineId);
 const own=scope.filter(l=>ids.includes(l.lineId));
 if(!ids.length||ids.length!==own.length)fail('请选择本工艺适用的 PO');
 const total=lines.reduce((n,l)=>n+l.quantity,0);
 if(!remove&&!oldStep)return own.length===lines.length?undefined:{total,lines:own};
 if(!remove&&own.length!==scope.length)fail('替换须按原工艺适用范围办理');
 const quantities=new Map<string,number>();
 const route=(await db.query('SELECT preparation_id,secondary_craft FROM digital_factory_routes WHERE production_order_id=$1',[orderId])).rows[0];
 if(route&&oldStep){
  const fixed=await fixedCraftSteps(db,route.preparation_id);
  const steps=fixed.length?fixed.map(s=>({ref:s.stepId,label:craftStepIdentity(s)})):route.secondary_craft===craftStepLabel(oldStep)?[{ref:null,label:key!}]:[];
  const facts=(await db.query<BatchFact>('SELECT fact_id,kind,payload FROM digital_factory_facts WHERE preparation_id=$1 ORDER BY sequence',[route.preparation_id])).rows;
  if(!steps.length&&facts.some(f=>f.kind==='工艺发出')&&!fixed.length)fail('原工艺发出未留存独立依据，请先核对本项');
  const limits=executionLines(lines.map(l=>({lineId:l.lineId,ordered:l.quantity,cut:l.quantity})),steps,facts);
  for(const row of limits){
   if(!ids.includes(row.lineId))continue;
   const status=row.processes.find(s=>s.label===key);
   if(!status)continue;
   if(status.remaining===null||status.sent===null)fail('原批次发出或回仓范围待核，请核对本项');
   if(!remove&&status.sent)fail('已有原工艺发出，请先核对未做范围，原记录不会被替换');
   quantities.set(row.lineId,status.sent!);
  }
 }
 if(!remove)return existing||undefined;
 return remainingCraftScope(lines,scope,ids,quantities);
}
export function remainingCraftScope(lines:ProductionLine[],previous:ProductionLine[],ids:string[],issued:ReadonlyMap<string,number>){
 const kept=previous.flatMap(line=>{
  if(!ids.includes(line.lineId))return [line];
  const quantity=issued.get(line.lineId)??0;
  if(!Number.isSafeInteger(quantity)||quantity<0||quantity>line.quantity)fail('工艺已发数量超过本项范围，请核对原记录');
  return quantity?[{...line,quantity}]:[];
 });
 if(kept.reduce((n,l)=>n+l.quantity,0)===previous.reduce((n,l)=>n+l.quantity,0))fail('本项没有可取消的未做数量');
 return kept.length?{total:lines.reduce((n,l)=>n+l.quantity,0),lines:kept}:undefined;
}

export async function orderCraftScope(db:DB,orderId:string){
 const source=(await db.query('SELECT source_id FROM digital_production_orders WHERE production_order_id=$1',[orderId])).rows[0]?.source_id;
 const ranges=source?await currentCraftRanges(db,source,orderId,undefined,true):new Map<string,Range>();
 const ordered=ranges.size?await productionLines(db,orderId):[];
 for(const range of ranges.values())if(range.total)checkedRange(range,ordered);
 return {ranges,ordered};
}

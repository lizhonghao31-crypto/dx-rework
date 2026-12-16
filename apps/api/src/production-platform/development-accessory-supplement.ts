import type {PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {developmentReturnNeed,type DevelopmentReturnIssue} from '@dx-rework/contracts/digital-development-amendments';
import {orderTimeRule} from '@dx-rework/contracts/order-time-plan';
import {businessNow} from '../acceptance-clock/business-time.js';
import {developmentSlaPlan} from './development-sla-enrollment.js';
import type {materialReadiness} from './development-material-readiness.js';
import {OrderTimePlanRepository} from './order-time-plan-repository.js';
import {orderTimePolicyAt} from './order-time-native-timing.js';

type DB=Pick<PoolClient,'query'>;
export type AccessoryReceipt={priorTaskId:string;materialIds:string[];ruleRef:string};

// The creation event predates the first deadline revision. Do not reclassify an
// existing check from today's document, receipt state or company configuration.
export const accessoryReceiptSql=(alias:'t'|'prior')=>`(${alias}.node_key='development_material_recheck' AND EXISTS(
 SELECT 1 FROM digital_production_task_events receipt WHERE receipt.task_id=${alias}.task_id
 AND receipt.event_kind='created' AND receipt.payload ? 'accessoryReceipt'))`;

export async function accessoryReceipt(db:DB,sourceId:string,round:number,priorTaskId:string,document:DevelopmentDocument,
 readiness:Awaited<ReturnType<typeof materialReadiness>>):Promise<AccessoryReceipt|null>{
 const missing=readiness.sewingMissing;
 if(!readiness.earlyReady||!missing.length||!missing.every(m=>m.earlyAllowed&&m.usage==='use'&&
  document.materials.some(item=>item.materialId===m.materialId&&item.category==='辅料')))return null;
 const check=(await db.query(`SELECT f.fact_id,f.task_id FROM digital_development_execution_facts f
  JOIN digital_production_tasks t USING(task_id) JOIN digital_production_task_access a USING(task_id)
  WHERE f.source_id=$1 AND a.source_id=$1 AND t.route_version=$2 AND t.state='completed'
   AND f.kind='核配通过' AND a.task_kind IN ('development_materials','development_material_recheck')
  ORDER BY f.sequence DESC LIMIT 1`,[sourceId,round])).rows[0];
 if(!check||missing.some(m=>m.evidenceId!==check.fact_id))return null;
 const prior=await db.query("SELECT 1 FROM digital_development_execution_facts WHERE source_id=$1 AND task_id=$2 AND kind='核配通过'",[sourceId,priorTaskId]);
 if(!prior.rowCount)return null;
 const saved=await developmentSlaPlan(db,sourceId);
 if(!saved?.route_nodes.length)return null;
 const chosen=await new OrderTimePlanRepository(db).available()?await orderTimePolicyAt(db,{kind:'source',id:sourceId},businessNow().toISOString()):null;
 const rule=chosen&&orderTimeRule(chosen.plan,'development_accessories')?.rule;
 if(chosen?rule?.kind!=='forecast'||rule.minutes!==null:saved.parameters_json?.development_accessories?.value?.kind!=='unlimited')return null;
 return {priorTaskId:check.task_id,materialIds:missing.map(m=>m.materialId),ruleRef:chosen?.id??saved.configuration_id};
}

export async function readAccessoryReceipt(db:DB,taskId:string):Promise<AccessoryReceipt|null>{
 return (await db.query("SELECT payload->'accessoryReceipt' AS receipt FROM digital_production_task_events WHERE task_id=$1 AND event_kind='created'",[taskId])).rows[0]?.receipt??null;
}

// A returned document, fabric or specification introduces a different duty.
export async function continuedAccessoryReceipt(db:DB,requirements:{checkTaskId:string;issues:DevelopmentReturnIssue[]}|null){
 if(!requirements?.issues.length)return null;
 const receipt=await readAccessoryReceipt(db,requirements.checkTaskId);
 return receipt&&requirements.issues.every(issue=>issue.field==='physical'&&developmentReturnNeed(issue)==='supply'
  &&issue.materialId&&receipt.materialIds.includes(issue.materialId))?receipt:null;
}

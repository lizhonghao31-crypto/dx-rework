import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {AdvanceApplication,PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import {quotationExact} from '@dx-rework/contracts/digital-quotation';
import {businessNow} from '../acceptance-clock/business-time.js';
import {digitalForbidden} from './access-policy.js';
import {currentPreparationMaterials,preparationContext,preparationMaterialHistory} from './preparation-material-repository.js';
import {moneyTotal,purchaseAmount,purchaseError,purchasePlan,type PurchaseContext,type RequestRecord} from './purchase-plan.js';

export async function submitAdvance(db:PoolClient,context:PurchaseContext,facts:PreparationMaterialFact[],actor:TrustedActorContext,input:AdvanceApplication){
 const handover=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
 const plan=await purchasePlan(db,context,facts,true);
 if(!plan||plan.mode!=='advance'||plan.basis!==input.basis||!handover)
  return purchaseError('交接或采购依据已变化，请刷新后核对');
 // The assignee owns the allowance even when Root submits on their behalf.
 const merchant=context.order?.primary_merchandiser_id??handover.recipientId;
 if(!merchant||merchant!==actor.actorId&&!isRootActor(actor))digitalForbidden();
 if(plan.requests.some(x=>x.status==='pending'))purchaseError('已有待财务审核的预投料联系单');
 const seen=new Set<string>();
 const rows=input.rows.map(({materialId,quantity})=>{
  const item=plan.rows.find(r=>r.materialId===materialId);
  if(!item||item.issue||seen.has(materialId))return purchaseError(item?.issue??'请选择本次交接的物料，每项只填一次');
  seen.add(materialId);
  const {name,unit,supplier,supplierId,price,color,specification,identity}=item;
  const amount=purchaseAmount(quantity,price);
  if(quotationExact(amount)<=0n)purchaseError('请核对预投料数量及单价，金额应大于零');
  return {materialId,name,unit,supplier,supplierId,price,color,specification,identity,amount,quantity};
 });
 const snapshot={merchant,rows,reason:input.reason,total:moneyTotal(rows.map(x=>x.amount)),orderId:context.orderId,
  handoverId:handover.recordId,handoverVersion:handover.version,style:context.source.design_style_no,
  number:context.source.temporary_style_no||context.source.design_style_no,
  applicant:(await db.query('SELECT display_name FROM app_users WHERE id=$1',[merchant])).rows[0].display_name};
 await db.query(`INSERT INTO digital_advance_requests(request_id,source_id,revision,submitted_by,submitted_at,snapshot)
 VALUES($1,$2,$3,$4,$5,$6)`,[randomUUID(),context.sourceId,(plan.requests[0]?.revision??0)+1,actor.actorId,businessNow(),snapshot]);
}

export async function validateAdvance(db:PoolClient,r:RequestRecord){
 const ctx=await preparationContext(db,{kind:'source',id:r.sourceId});
 const facts=currentPreparationMaterials(await preparationMaterialHistory(db,ctx),ctx.orderId);
 const plan=await purchasePlan(db,ctx,facts,true);
 const handover=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
 if(!plan||plan.mode!=='advance'||ctx.orderId!==r.orderId||!handover||handover.recordId!==r.handoverId||
    handover.version!==r.handoverVersion||(ctx.order?.primary_merchandiser_id??handover.recipientId)!==r.merchant||
    r.rows.some(row=>!plan.rows.some(x=>x.identity===row.identity&&!x.issue)))
  purchaseError('交接、物料或采购依据已变更，请退回跟单核对');
}

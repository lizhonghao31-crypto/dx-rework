import {firstStage} from './cost-review-stage.js';
import {readSecondaryCraftApprover as readYunfeng,lockSecondaryCraftApprover as lockYunfeng} from './secondary-craft-approval-authority.js';
import {syncCostHandoff} from './cost-handoff.js';
import type {AdvanceDecision} from '@dx-rework/contracts/production-readiness';
import {advanceSelect,purchaseSchema,requestRecord} from './purchase-plan.js';
import {validateAdvance} from './advance-purchases.js';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import type {z} from 'zod';
import type {CostDecisionSchema,CostSubmissionSchema,CostReviewHeader,CostReview,CostSnapshot} from '@dx-rework/contracts/digital-quotation';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {businessNow,acceptanceBusinessContext,acceptanceIncludesNative} from '../acceptance-clock/business-time.js';
import {DigitalProductionAccessPolicy,digitalForbidden,digitalNotFound} from './access-policy.js';
import {planQuotationBasis,type AssembledQuotation} from './quotation-assembly.js';
import {assertWholeOrderActive,wholeOrderActiveSql} from './whole-order-visibility.js';
import {inheritedDevelopmentFile} from './development-revision-source.js';
import {costSnapshot,reviewConflict} from './cost-snapshot.js';

type Db=Pick<PoolClient,'query'>;
type Stored={approved_at:Date|null;approved_by:string|null;review_id:string;revision:number;source_id:string;submitted_at:Date;submitted_by:string;confirmation_version:number;
 snapshot:CostSnapshot;reason:string|null;returned_row:string|null;decided_at:Date|null;quote_id:string};
// A development sheet may have become an order since submission. Check
// the live relationship, without substituting current data into its snapshot.
const actionable=`NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l
 WHERE l.state<>'active' AND ((l.resource_kind='source' AND l.resource_id=r.source_id)
 OR (l.resource_kind='order' AND l.resource_id IN
   (SELECT production_order_id FROM digital_production_orders WHERE source_id=r.source_id))))`;
async function records(db:Db){
 return `SELECT r.*,d.reason,d.returned_row,d.decided_at,f.approved_at,f.approved_by,${actionable} AS active
 FROM digital_cost_reviews r LEFT JOIN digital_cost_decisions d USING(review_id) LEFT JOIN ${await firstStage(db)} f USING(review_id)`;
}
async function finalReviewer(db:Db,actor:TrustedActorContext){
 return isRootActor(actor)||actor.actorRoles.includes('owner_group')&&await readYunfeng(db)===actor.actorId;
}
function header(r:Stored):CostReviewHeader{
 const {version,number,style,customer,cost,pieces,orderCost,net,rate,taxBasis,gross}=r.snapshot;
 return {...(r.approved_at?{financeApprovedAt:r.approved_at.toISOString()}:{}),id:r.review_id,revision:r.revision,version,number,style,customer,cost,pieces,orderCost,net,rate,taxBasis,gross,
  submittedAt:r.submitted_at.toISOString(),confirmationVersion:r.confirmation_version,
  status:!r.decided_at?'pending':r.returned_row?'returned':'approved',reason:r.reason,rowId:r.returned_row,
  rowName:r.snapshot.rows.find(row=>row.rowId===r.returned_row)?.name??null,decidedAt:r.decided_at?.toISOString()??null};
}
export async function reviewSchema(db:Db){
 return Boolean((await db.query("SELECT to_regclass('digital_cost_reviews') AS ready")).rows[0].ready);
}
export async function designerReviews(db:Db,quoteId:string){
 if(!await reviewSchema(db))return undefined;
 return (await db.query<Stored>(await records(db)+' WHERE r.quote_id=$1 ORDER BY revision DESC',[quoteId])).rows.map(header);
}
export async function submitCostReview(db:PoolClient,q:AssembledQuotation,designer:string,input:z.infer<typeof CostSubmissionSchema>){
 if(!q.source_id||q.confirmed_version!==input.confirmationVersion||q.version!==input.expectedVersion||
  q.assembly?.roundNumber!==input.round||q.assembly?.sourceVersion!==input.documentVersion)
  reviewConflict('送审依据已变化，请重新读取核价单');
 const prev=(await db.query<Stored>(await records(db)+' WHERE r.quote_id=$1 ORDER BY revision DESC LIMIT 1',[q.quote_id])).rows[0];
 if(input.previousReview!==(prev?.review_id??null)||prev&&!prev.decided_at)reviewConflict('财务审核状态已变化，请重新读取');
 const snapshot=await costSnapshot(db,q,designer);
 if(prev&&!prev.returned_row&&prev.confirmation_version===q.confirmed_version&&isDeepStrictEqual(snapshot,prev.snapshot))
  reviewConflict('本版已经通过，无需重复送审');
 await db.query(`INSERT INTO digital_cost_reviews(review_id,quote_id,confirmation_version,revision,source_id,submitted_by,submitted_at,snapshot)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),q.quote_id,q.confirmed_version,(prev?.revision??0)+1,q.source_id,designer,businessNow(),snapshot]);
}
export const costRole='finance_director',costGrant='cost_sheet:review';
export function canReview(actor:TrustedActorContext){
 return isRootActor(actor)||actor.actorRoles.includes(costRole)&&!!actor.authorizationCapabilities?.includes(costGrant);
}
export async function pendingReviews(pool:Pool,actor:TrustedActorContext,id?:string){
 const finance=isRootActor(actor)||actor.actorRoles.includes(costRole);
 if(!(finance||actor.actorRoles.includes('owner_group'))||!await reviewSchema(pool))return [];
 const owner=await finalReviewer(pool,actor);
 if(!finance&&!owner)return [];
 const list=(await pool.query<Pick<Stored,'source_id'|'revision'|'review_id'|'submitted_at'>&{style:string;number:string;final:boolean}>(`
 SELECT r.source_id,r.review_id,r.revision,COALESCE(f.approved_at,r.submitted_at) AS submitted_at,
  r.snapshot->>'style' AS style,r.snapshot->>'number' AS number,f.review_id IS NOT NULL AS final
 FROM digital_cost_reviews r LEFT JOIN digital_cost_decisions d USING(review_id)
 LEFT JOIN ${await firstStage(pool)} f USING(review_id)
 WHERE d.review_id IS NULL AND ${actionable} AND ${await wholeOrderActiveSql(pool,'source','r.source_id')}
 AND ($1::uuid IS NULL OR r.review_id=$1) AND CASE WHEN f.review_id IS NOT NULL THEN $2 OR ($5 AND f.approved_by<>$6)
 ELSE $2 OR ($7 AND EXISTS(SELECT 1 FROM role_capabilities WHERE role_code=$3 AND capability=$4)) END`,
 [id??null,isRootActor(actor),costRole,costGrant,owner,actor.actorId,finance])).rows;
 const result=[];
 for(const row of list)if(await acceptanceIncludesNative(pool,row.source_id))result.push(row);
 if(finance&&await purchaseSchema(pool)){
  const advance=(await pool.query(`SELECT r.source_id,r.request_id AS review_id,r.revision,r.submitted_at,
    r.snapshot->>'style' AS style,r.snapshot->>'number' AS number FROM digital_advance_requests r
    LEFT JOIN digital_advance_decisions d USING(request_id) WHERE d.request_id IS NULL AND ${actionable}
    AND ${await wholeOrderActiveSql(pool,'source','r.source_id')} AND ($1::uuid IS NULL OR r.request_id=$1)
    AND ($2 OR EXISTS(SELECT 1 FROM role_capabilities WHERE role_code=$3 AND capability=$4))`,
    [id??null,isRootActor(actor),costRole,costGrant])).rows;
  for(const row of advance)if(await acceptanceIncludesNative(pool,row.source_id))result.push({...row,advance:true} as typeof list[number]&{advance:true});
 }
 return result;
}
export class FinanceCostReviews{
 constructor(private pool:Pool,private enabled:boolean){}
 async advances(actor:TrustedActorContext,status:string,q:string){
  if(!canReview(actor))return digitalForbidden();
  if(!await purchaseSchema(this.pool))return [];
  const result=[];
  const rows=await this.pool.query(advanceSelect()+` WHERE ${await wholeOrderActiveSql(this.pool,'source','r.source_id')}
   AND (d.decided_at IS NOT NULL OR ${actionable})
   AND (CASE WHEN d.decided_at IS NULL THEN 'pending' WHEN d.return_reason IS NULL THEN 'approved' ELSE 'returned' END)=$1
   AND strpos(lower(concat_ws(' ',snapshot->>'number',snapshot->>'style',snapshot->>'applicant')),lower($2))>0
   ORDER BY r.submitted_at DESC,r.request_id`,[status,q]);
  for(const r of rows.rows)if(await acceptanceIncludesNative(this.pool,r.source_id))result.push(requestRecord(r));
  return result;
 }
 private async advance(db:Db,actor:TrustedActorContext,id:string){
  if(!canReview(actor))return digitalForbidden();
  if(!await purchaseSchema(db))return;
  const r=(await db.query(advanceSelect(actionable)+' WHERE r.request_id=$1',[id])).rows[0];
  if(!r)return;
  if(!await acceptanceIncludesNative(this.pool,r.source_id))return digitalNotFound();
  await assertWholeOrderActive(db,'source',r.source_id);
  await acceptanceBusinessContext()?.assertScope({kind:'source',id:r.source_id});
  return {...requestRecord(r),active:Boolean(r.active)};
 }
 async open(actor:TrustedActorContext,id:string){
  return (canReview(actor)?await this.advance(this.pool,actor,id):undefined)??this.detail(actor,id);
 }
 async decideAdvance(actor:TrustedActorContext,id:string,input:AdvanceDecision){
  return this.financeWrite(actor,async db=>{
   const r=await this.advance(db,actor,id);
   if(!r)return digitalNotFound();
   if(r.status==='pending'){
    if(!r.active)reviewConflict('原单已暂停或取消，不能审核或退回');
    if(input.action==='approve')await validateAdvance(db,r);
    await db.query(`INSERT INTO digital_advance_decisions(request_id,decided_by,decided_at,return_reason)
     VALUES($1,$2,$3,$4)`,[id,actor.actorId,businessNow(),input.action==='return'?input.reason:null]);
    await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
     VALUES($1,$2,$3,$4,'advance_purchase',$5,$6)`,[randomUUID(),actor.requestId,actor.actorId,'advance_purchase_'+input.action,id,JSON.stringify({revision:r.revision})]);
   }
   return (await this.advance(db,actor,id))!;
  });
 }
 async matchesImage(snapshot:CostSnapshot,file:{entityId:string;attachmentId:string}){
  return file.attachmentId===snapshot.image&&(file.entityId===snapshot.sourceId||
   await inheritedDevelopmentFile(this.pool,snapshot.sourceId,file.attachmentId));
 }
 async list(actor:TrustedActorContext,status:string,search:string){
  const finance=canReview(actor);
  if(!finance&&!await finalReviewer(this.pool,actor))return digitalForbidden();
  const rows=await this.pool.query<Stored>(await records(this.pool)+` WHERE ($3 OR f.review_id IS NOT NULL) AND ${await wholeOrderActiveSql(this.pool,'source','r.source_id')}
   AND (d.decided_at IS NOT NULL OR ${actionable})
   AND (CASE WHEN d.decided_at IS NULL THEN 'pending' WHEN d.reason IS NULL THEN 'approved' ELSE 'returned' END)=$1
   AND strpos(lower(concat_ws(' ',snapshot->>'number',snapshot->>'style',snapshot->>'customer',
    (SELECT string_agg(l->>'poNumber',' ') FROM jsonb_array_elements(snapshot->'lines') l))),lower($2))>0
   ORDER BY r.submitted_at DESC,r.review_id`,[status,search,finance]);
  const result=[];
  for(const row of rows.rows)if(await acceptanceIncludesNative(this.pool,row.source_id))result.push(header(row));
  return result;
 }
 private async load(db:Db,actor:TrustedActorContext,id:string){
  const finance=canReview(actor);
  if(!finance&&!await finalReviewer(db,actor))return digitalForbidden();
  const row=(await db.query<Stored&{active:boolean}>(await records(db)+' WHERE r.review_id=$1 AND ($2 OR f.review_id IS NOT NULL)',[id,finance])).rows[0];
  if(!row||!await acceptanceIncludesNative(this.pool,row.source_id))return digitalNotFound();
  await assertWholeOrderActive(db,'source',row.source_id);
  await acceptanceBusinessContext()?.assertScope({kind:'source',id:row.source_id});
  return row;
 }
 async detail(actor:TrustedActorContext,id:string):Promise<CostReview>{
  const row=await this.load(this.pool,actor,id);
  const prior=row.revision>1?(await this.pool.query<Stored>(await records(this.pool)+' WHERE r.quote_id=$1 AND r.revision=$2 AND ($3 OR f.review_id IS NOT NULL)',[row.quote_id,row.revision-1,canReview(actor)])).rows[0]:null;
  const actionStage=row.decided_at||!row.active?undefined:row.approved_at
   ?(isRootActor(actor)||row.approved_by!==actor.actorId)&&await finalReviewer(this.pool,actor)?'owner' as const:undefined
   :canReview(actor)?'finance' as const:undefined;
  return {...header(row),...(actionStage?{actionStage}:{}),active:row.active,snapshot:row.snapshot,previous:prior?header(prior):null};
 }
 private async financeWrite<T>(actor:TrustedActorContext,run:(db:PoolClient)=>Promise<T>,owner=false){
  if(!this.enabled||(!isRootActor(actor)&&!(owner?actor.actorRoles.includes("owner_group"):canReview(actor))))return digitalForbidden();
  const db=await this.pool.connect();
  try{
   await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   if(owner){
    if(!isRootActor(actor)&&await lockYunfeng(db)!==actor.actorId)digitalForbidden();
   }else if(!isRootActor(actor)&&(!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,costRole)||
     !(await db.query('SELECT 1 FROM role_capabilities WHERE role_code=$1 AND capability=$2 FOR SHARE',[costRole,costGrant])).rowCount))
    digitalForbidden();
   const value=await run(db);
   await db.query('COMMIT');
   return value;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async decide(actor:TrustedActorContext,id:string,input:z.infer<typeof CostDecisionSchema>,owner=false){
  await this.financeWrite(actor,async db=>{
   const r=await this.load(db,actor,id);
   // A second finance tab cannot turn a retry into a final decision.
   if(owner&&(!r.approved_at||(!isRootActor(actor)&&r.approved_by===actor.actorId)))return digitalForbidden();
   if(!owner&&r.approved_at)return;
   // A retry or a second finance tab must read the committed outcome.
   if(!r.decided_at){
    if(!r.active)reviewConflict('原单已暂停或取消，不能审核或退回');
    if(input.action==='return'){
     if(!r.snapshot.rows.some(line=>line.rowId===input.rowId))reviewConflict('请选择本次送审的明细行');
    }else{
     const plan=await planQuotationBasis(db,r.source_id);
     if(!plan||plan.kind!=='unchanged'||plan.quote.quote_id!==r.quote_id||
        plan.quote.confirmed_version!==r.confirmation_version||
        !isDeepStrictEqual(await costSnapshot(db,plan.quote,r.submitted_by),r.snapshot))
      reviewConflict('送审依据已变化，请退回设计师核对后重新送审');
    }
    if(!owner&&input.action==='approve'){
     await db.query('INSERT INTO digital_cost_finance_approvals(review_id,approved_by,approved_at) VALUES ($1,$2,$3)',[id,actor.actorId,businessNow()]);
     await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
       VALUES($1,$2,$3,'cost_review_finance_approve','cost_review',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({revision:r.revision})]);
     return;
    }
    await db.query(`INSERT INTO digital_cost_decisions(review_id,decided_by,decided_at,returned_row,reason)
     VALUES ($1,$2,$3,$4,$5)`,[id,actor.actorId,businessNow(),input.action==='return'?input.rowId:null,input.action==='return'?input.reason:null]);
    if(input.action!=='return'){
     const order=(await db.query('SELECT production_order_id FROM digital_production_orders WHERE source_id=$1',[r.source_id])).rows[0];
     if(order)await syncCostHandoff(db,this.pool,actor,order.production_order_id);
    }
    await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
     VALUES($1,$2,$3,$4,'cost_review',$5,$6)`,[randomUUID(),actor.requestId,actor.actorId,'cost_review_'+input.action,id,JSON.stringify({revision:r.revision,stage:owner?'owner':'finance'})]);
   }
  },owner);
  return this.detail(actor,id);
 }
}

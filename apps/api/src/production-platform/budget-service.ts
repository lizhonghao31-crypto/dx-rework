import {costHandoff} from './cost-handoff.js';
import {confirmedIeBudgetBasis} from './quotation-ie-budget-basis.js';
import type {Pool,PoolClient} from 'pg';
import type {BudgetSheet,BudgetSourcingPreparation} from '@dx-rework/contracts/digital-budget';
import type {AttachmentService} from '../tools/attachments.js';
import {readBudgetSourcing} from './budget-sourcing-adapter.js';
import {isRootActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalNotFound} from './access-policy.js';
import {DigitalProductionIdentityService} from './identity-service.js';
type Database=Pick<Pool|PoolClient,'query'>;
const conflict=(message:string):never=>{throw new ApplicationError('COST_CHANGED',message,409);};

// The legacy document key remains resolvable for pinned originals. Live reads are
// projections of a finance decision. There is no editable or publishable copy.
export class DigitalBudgetService {
  constructor(private readonly database: Pool, private readonly creationEnabled: boolean) {}
  async prepareSourcing(actor: TrustedActorContext, orderId: string, expectedVersion: number, attachments: AttachmentService): Promise<BudgetSourcingPreparation> {
    const source = await readBudgetSourcing(this.database, actor, orderId);
    if (source.budgetVersion !== expectedVersion) conflict("核价已变化，请重新打开外发申请");
    const images: BudgetSourcingPreparation["images"] = [];
    for (const id of source.document.imageAttachmentIds) {
      const copy = await attachments.copyDigitalBudgetImage(actor, orderId, expectedVersion, id);
      images.push({ attachmentId: copy.attachmentId, filename: copy.filename, mimeType: copy.mimeType });
    }
    return {reviewId:source.ieBasis.reviewId, productionOrderId: orderId, budgetVersion: source.budgetVersion, orderVersion: source.order.version,
      gender: ["男装", "男童"].includes(source.order.product_group) ? "男装" : "女装", styleName: source.document.productCategory,
      contractDeliveryDate: source.order.delivery, daxingUnitPrice: source.document.outsourcingUnitPrice,customerCode:source.order.customer_code,
      lineItems: source.lines.map(line => ({ lineId: line.line_id, styleNo: line.formal_style_no ?? "", alternateStyleNo: line.temporary_style_no || source.order.temporary_style_no || source.order.design_style_no, color: line.color, quantity: line.quantity, customerDeliveryDate: line.customer })), images };
  }
  private async order(db: Database, actor: TrustedActorContext, orderId: string) {
    await new DigitalProductionAccessPolicy(db).assert(actor, "order", orderId, "budget");
    const order = (await db.query(`SELECT o.*,u.display_name AS designer_name,m.display_name AS merchandiser_name
      FROM digital_production_orders o JOIN app_users u ON u.id=o.created_by
      LEFT JOIN app_users m ON m.id=o.primary_merchandiser_id WHERE o.production_order_id=$1`, [orderId])).rows[0] ?? digitalNotFound();
    const ownMerchandiser = actor.actorRoles.includes("order_merchandiser") && order.primary_merchandiser_id === actor.actorId
      && await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,"order_merchandiser");
    return { ...order, canPublish: isRootActor(actor) || ownMerchandiser };
  }

  async read(actor:TrustedActorContext,orderId:string,db:Database=this.database,version?:number):Promise<BudgetSheet>{
    const order=await this.order(db,actor,orderId);
    const base={productionOrderId:orderId,canEdit:false,canAdoptQuotation:false,canPublish:false,canSubmitSourcing:false,
     sourcingCaseId:null,designerName:order.designer_name,merchandiserName:order.merchandiser_name??null};
    if(version!==undefined){
      const row=(await db.query(`SELECT document,original,published_at FROM digital_cost_history WHERE production_order_id=$1
       AND version=$2 AND published_at IS NOT NULL`,[orderId,version])).rows[0]??digitalNotFound();
      return {...base,status:'published',version,document:row.document,totals:row.original.totals,publishedAt:row.published_at.toISOString()};
    }
    const state=await costHandoff(db,orderId),r=state.approved;
    const current=state.linked?(await db.query(`SELECT sourcing_current_status(i.sourcing_case_id) AS status,
     i.adopted_cost_review_id FROM sourcing_ie_quotes i WHERE i.sourcing_case_id=$1 ORDER BY quote_version DESC LIMIT 1`,[state.linked])).rows[0]:null;
    const canSubmit=order.canPublish&&this.creationEnabled&&!!state.ie&&!state.linked;
    const correction=order.canPublish&&this.creationEnabled&&state.linked&&state.ie&&r&&current?.status==='pending_merchandiser_correction'&&current.adopted_cost_review_id!==r.review_id;
    return {...base,status:r?'published':'draft',version:r?.revision??0,document:r?{fabricType:'',productCategory:r.snapshot.name,monthSeries:'',date:null,currency:'人民币',freight:'',cm:'',salePrice:'',outsourcingScope:'',rows:r.snapshot.rows,
       imageAttachmentIds:r.snapshot.image?[r.snapshot.image]:[],outsourcingUnitPrice:confirmedIeBudgetBasis(r.quote)?.unitPrice??""}:null,
      totals:null,publishedAt:r?.decided_at?new Date(r.decided_at).toISOString():null,
      ...(r?{reviewId:r.review_id,approvedCost:r.snapshot.cost,orderVersion:order.version}:{}),
      ...(state.reason?{sourcingBlockedReason:state.reason}:{}),canSubmitSourcing:canSubmit,
      ...(correction?{linkedIeCorrection:{sourcingCaseId:state.linked!,budgetVersion:r!.revision,orderVersion:order.version}}:{}),
      sourcingCaseId:state.linked??null};
  }
  async originalVersions(actor:TrustedActorContext,orderId:string,page:number,q:string){
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await this.order(db,actor,orderId);
      const row=(await db.query(`WITH matching AS (SELECT version,published_at FROM digital_cost_history WHERE published_at IS NOT NULL AND production_order_id=$1 AND ($2::text='' OR strpos(lower('成本预算表 已发布版本 '||version),lower($2))>0)),
       chosen AS (SELECT * FROM matching ORDER BY version DESC LIMIT 15 OFFSET $3)
       SELECT (SELECT count(*)::int FROM matching) AS total,COALESCE(jsonb_agg(jsonb_build_object('version',version,'publishedAt',published_at) ORDER BY version DESC),'[]'::jsonb) AS items FROM chosen`,[orderId,q,(page-1)*15])).rows[0]!;
      await db.query('COMMIT');return {id:orderId,page,pageSize:15,total:row.total,items:row.items};
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async originalVersion(actor:TrustedActorContext,orderId:string,version:number){
    const db=await this.database.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const sheet=await this.read(actor,orderId,db,version),order=await new DigitalProductionIdentityService(this.database,this.creationEnabled).readWithClient(actor,orderId,db);
      await db.query('COMMIT');return {order,sheet:{...sheet,canEdit:false,canPublish:false,canAdoptQuotation:false,canSubmitSourcing:false}};
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }
  async canDownloadOriginal(actor:TrustedActorContext,orderId:string,version:number,attachmentId:string){
    const {sheet}=await this.originalVersion(actor,orderId,version);
    return Boolean(sheet.document?.imageAttachmentIds.includes(attachmentId));
  }
}

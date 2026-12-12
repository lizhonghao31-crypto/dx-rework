import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {isRootActor} from "../access/business-authority.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {BudgetDocumentSchema,budgetPublishErrors,calculateBudget,type BudgetDocument} from "@dx-rework/contracts/first-development-budget";
import {QuotationConfirmationSchema,calculateQuotationPricing,calculateQuotationUnitCost,compareQuotationBudget,quotationExact,
 type QuotationConfirmation,type QuotationConsumptionSource,type QuotationAssembly} from "@dx-rework/contracts/first-development-quotation";
import {beijingCalendarDate} from "@dx-rework/contracts/first-development-calendar";
import type {FormalQuoteMaterialUnit} from "@dx-rework/contracts/first-development-formal";
import {TechnicalArtifactBodySchema} from "@dx-rework/contracts/first-development-paper";
import {confirmedIeBudgetBasis,type ConfirmedIeQuote} from "./quotation-ie-budget-basis.js";

type Row=ConfirmedIeQuote&{assembly:QuotationAssembly;source_id:string;production_order_id:string;confirmed_version:number|null;
 consumption_sources:Record<string,QuotationConsumptionSource>;created_by:string;primary_merchandiser_id:string;customer_code:string;
 design_style_no:string;source_version:number;sales_series:string|null;order_version:number};
type Version=ConfirmedIeQuote&{confirmation:QuotationConfirmation;confirmed_quote_total:string};
type BudgetRow={version:number;quote_id:string;quote_version:number;status:"draft"|"published";document:BudgetDocument;published_at:Date|null};
const fail=(message:string,code="FORMAL_COMMERCIAL_CONFLICT",status=409):never=>{throw new ApplicationError(code,message,status);};
const forbidden=()=>fail("无权办理本单报价或预算","FORBIDDEN",403);
const missing=()=>fail("本单正式报价不存在或不在授权范围","NOT_FOUND",404);
type BudgetInput={expectedVersion:number;sourceQuoteVersion:number;fabricType:string;productCategory:string;outsourcingScope:string;freight:string;cm:string;date:string};

export class FormalCommercialService {
 constructor(private readonly database:Pool, private readonly now:()=>Date=()=>new Date(),private readonly sourcingIntake=false) {}
 private async scope<T>(write:boolean,work:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.database.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const result=await work(db,ledger);await db.query("COMMIT");return result;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 private async command<T>(db:PoolClient,ledger:TaskLifecycleRepository,a:TrustedActorContext,id:string,action:string,key:string,
  input:unknown,work:()=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))fail("缺少有效操作标识", "VALIDATION_ERROR",400);
  const name="formal-commercial:"+action+":"+id;
  const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const before=await ledger.readReceipt(a.actorId,name,key);
  if(before){if(before.payload_hash!==hash)fail("同一操作标识不可办理不同内容");return before.response as T;}
  const result=await work();
  await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,$4,'digital_production',$5,$6)`,
   [randomUUID(),a.requestId,a.actorId,"digital_formal_"+action,id,JSON.stringify(result)]);
  await ledger.appendReceipt(a.actorId,name,key,hash,result);
  return result;
 }
 private role(db:PoolClient,a:TrustedActorContext,role:string,lock=false){
  return a.actorRoles.includes(role)?firstDevelopmentActiveRole(db,a.actorId,role,lock):Promise.resolve(false);
 }
 private async row(db:PoolClient,id:string,lock=false){
  return (await db.query<Row>(`SELECT q.*,o.created_by,o.primary_merchandiser_id,o.customer_code,o.design_style_no,o.source_version,
    o.sales_series,o.version AS order_version FROM digital_production_orders o
    JOIN digital_quotation_documents q ON q.production_order_id=o.production_order_id AND q.source_id=o.source_id
    WHERE o.source_id=$1 ${lock?"FOR UPDATE OF q":""}`,[id])).rows[0]??missing();
 }
 private async permissions(db:PoolClient,a:TrustedActorContext,r:Row,lock=false){
  const root=isRootActor(a)&&(await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[a.actorId])).rows[0]?.allowed===true;
  const designer=r.created_by===a.actorId&&await this.role(db,a,"sample_designer",lock);
  const merch=r.primary_merchandiser_id===a.actorId&&await this.role(db,a,"order_merchandiser",lock);
  const ieAssignment=r.assignments.find(x=>r.assembly.rows[x.rowId]?.kind==="ie");
  const ie=ieAssignment?.priceAssigneeId===a.actorId&&await this.role(db,a,"ie_reviewer",lock);
  return {root,designer,merch,ie:Boolean(ie),full:root||designer||merch};
 }
 private async budget(db:PoolClient,r:Row) {
  return (await db.query<BudgetRow>("SELECT version,quote_id,quote_version,status,document,published_at FROM digital_budget_documents WHERE production_order_id=$1",[r.production_order_id])).rows[0];
 }
 private async publishedTechnical(db:PoolClient,r:Row) {
  const result=(await db.query<{artifact_set_id:string;version:number;body:unknown;created_by:string;created_at:Date;document_fingerprint:string}>(`
   SELECT v.artifact_set_id,v.version,v.body,v.created_by,v.created_at,v.document_fingerprint
    FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
      ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
    JOIN digital_production_tasks t ON t.task_id=v.task_id AND t.state='completed'
    WHERE h.source_id=$1 AND h.round_number=1 AND v.document_version=$2 AND v.status='published'`,[r.source_id,r.source_version])).rows[0];
  return result?{...result,body:TechnicalArtifactBodySchema.parse(result.body)}:null;
 }
 private async technical(db:PoolClient,r:Row) {
  return await this.publishedTechnical(db,r)??fail("请先由原纸样人员完成同轮制作并发布原结构单件用量");
 }
 private missingMaterialRows(r:Row){
  return r.document.rows.filter(row=>{
   const ref=r.assembly.rows[row.rowId];
   return !row.unit.trim()&&ref?.kind==="material"&&ref.sourceRef===row.rowId;
  });
 }
 private requireVersion(r:Row,version:number) {
  if(r.version!==version)fail("报价已变，请刷新后核对");
  if(r.confirmed_version!==null)fail("本轮原报价已经确认，不能改价或改派");
 }
 async sourceByOrderId(orderId:string) {
  return (await this.database.query<{source_id:string}>("SELECT source_id FROM digital_production_orders WHERE production_order_id=$1",[orderId])).rows[0]?.source_id??missing();
 }
 readBudget(a:TrustedActorContext,id:string){
  return this.scope(false,async db=>{
   const r=await this.row(db,id),p=await this.permissions(db,a,r);
   if(!p.full)missing();
   const b=await this.budget(db,r);
   return {productionOrderId:r.production_order_id,orderVersion:r.order_version,version:b?.version??0,
    quoteVersion:b?.quote_version??null,status:b?.status??"draft",document:b?.document??null,publishedAt:b?.published_at?.toISOString()??null};
  });
 }
 list(a:TrustedActorContext){
  return this.scope(false,async db=>{
   const root=isRootActor(a)&&(await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[a.actorId])).rows[0]?.allowed===true;
   const [designer,merch,ie]=await Promise.all([this.role(db,a,"sample_designer"),this.role(db,a,"order_merchandiser"),this.role(db,a,"ie_reviewer")]);
   if(!root&&!designer&&!merch&&!ie)forbidden();
   return {items:(await db.query(`SELECT o.source_id AS "sourceId",o.design_style_no AS "styleNo" FROM digital_production_orders o
    JOIN digital_quotation_documents q ON q.production_order_id=o.production_order_id
    WHERE $1::boolean OR ($2::boolean AND o.created_by=$5) OR ($3::boolean AND o.primary_merchandiser_id=$5)
    OR ($4::boolean AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) a WHERE a->>'priceRole'='ie_reviewer' AND a->>'priceAssigneeId'=$5::text))
    ORDER BY o.created_at DESC,o.production_order_id LIMIT 50`,[root,designer,merch,ie,a.actorId])).rows};
  });
 }
 read(a:TrustedActorContext,id:string) {
  return this.scope(false,async db=>{
   const r=await this.row(db,id),p=await this.permissions(db,a,r);
   if(!p.full&&!p.ie)missing();
   const ie=r.assignments.find(x=>r.assembly.rows[x.rowId]?.kind==="ie");
   const b=p.full?await this.budget(db,r):undefined;
   const people=p.designer&&r.confirmed_version===null?(await db.query(`SELECT DISTINCT u.id,u.display_name AS name FROM app_users u
     JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL AND a.role_code='ie_reviewer'
     JOIN business_roles roles ON roles.role_code=a.role_code AND roles.enabled
     JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed WHERE u.enabled AND NOT
      coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false) ORDER BY name,u.id`)).rows:[];
   const pendingUnits=p.designer&&r.confirmed_version===null?this.missingMaterialRows(r):[];
   const technical=pendingUnits.length?await this.publishedTechnical(db,r):null;
   const materialUnitChoices=pendingUnits.flatMap(row=>{
    const usage=technical?.body.consumptionRows.find(x=>x.materialId===row.rowId&&x.unit&&x.consumption!=="");
    return technical&&usage?[{rowId:row.rowId,pricingUnit:usage.unit,artifactId:technical.artifact_set_id,artifactVersion:technical.version}]:[];
   });
   return {productionOrderId:r.production_order_id,orderVersion:r.order_version,styleNo:r.design_style_no,materialUnitChoices,
    serverToday:beijingCalendarDate(this.now()),version:r.version,confirmedVersion:p.full?r.confirmed_version:null,
    customerCode:p.full?r.customer_code:null,permissions:p,
    canStartSourcing:this.sourcingIntake&&b?.status==="published"&&(p.merch||p.root),
    rows:p.full?r.document.rows:r.document.rows.filter(row=>row.rowId===ie?.rowId),
    ieRowId:ie?.rowId??null,ieAssigneeId:ie?.priceAssigneeId??null,people,
    quoteUnitCost:p.full?calculateQuotationUnitCost(r.document):null,
    budget:b?{version:b.version,status:b.status,document:b.document,publishedAt:b.published_at?.toISOString()??null,quoteVersion:b.quote_version}:null};
  });
 }
 prepare(a:TrustedActorContext,id:string,input:{expectedVersion:number;ieId:string},key:string){
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(!p.designer)forbidden();
   return this.command(db,ledger,a,id,"assign_ie",key,input,async()=>{
    this.requireVersion(r,input.expectedVersion);
    if(!await firstDevelopmentActiveRole(db,input.ieId,"ie_reviewer",true))fail("选择的 IE 岗位已失效");
    const tech=await this.technical(db,r),version=r.version+1;
    const sameArtifact=r.document.rows.filter(x=>r.assembly.rows[x.rowId]?.kind==="material").every(x=>{
     const ref=r.consumption_sources[x.rowId]?.artifactRef;
     return ref?.id===tech.artifact_set_id&&ref.version===tech.version&&ref.materialId===x.rowId;
    });
    const rows=r.document.rows.filter(row=>r.assembly.rows[row.rowId]?.kind==="material").map(row=>{
     const usage=tech.body.consumptionRows.find(x=>x.materialId===row.rowId);
     if(!usage?.consumption||!usage.unit) return fail("原纸样缺少本物料单件用量："+row.name);
     if(!row.unit.trim())fail("请由本单设计先从同一物料的已发布纸样采用原计价单位："+row.name);
     if(row.unit!==usage.unit)fail("原报价计价单位与纸样不一致："+row.name);
     r.consumption_sources[row.rowId]={kind:"technical_artifact",actorId:tech.created_by,version,recordedAt:tech.created_at.toISOString(),
      artifactRef:{id:tech.artifact_set_id,version:tech.version,materialId:row.rowId}};
     return {...row,consumption:usage.consumption};
    });
    if(!rows.length)fail("原设计没有可核算的材料");
    const h=createHash("sha256").update(JSON.stringify([id,"ie:processing"])).digest("hex"),
     rowId=`${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
    const old=r.assignments.find(x=>x.rowId===rowId);
    if(sameArtifact&&old?.priceAssigneeId===input.ieId&&rows.every(x=>r.document.rows.find(y=>y.rowId===x.rowId)?.consumption===x.consumption))
     return {version:r.version};
    delete r.price_sources[rowId];
    const assignments=[...r.assignments.filter(x=>x.rowId!==rowId),{rowId,technicalAssigneeId:null,priceAssigneeId:input.ieId,priceRole:"ie_reviewer"}];
    const doc=BudgetDocumentSchema.parse({...r.document,rows:[...rows,{rowId,section:"外发工序",category:"IE加工",name:"IE加工单价",
     specification:"",unit:"件",supplier:"",consumption:"1",unitPrice:""}]});
    r.assembly.rows[rowId]={kind:"ie",sourceRef:"ie:processing",basis:tech.document_fingerprint,stage:"development",dependencyVersion:2};
    await db.query(`UPDATE digital_quotation_documents SET document=$2,version=$3,assignments=$4,updated_by=$5,updated_at=CURRENT_TIMESTAMP,
     consumption_sources=$6,price_sources=$7,assembly=$8 WHERE quote_id=$1`,[r.quote_id,JSON.stringify(doc),version,JSON.stringify(assignments),a.actorId,
      JSON.stringify(r.consumption_sources),JSON.stringify(r.price_sources),JSON.stringify(r.assembly)]);
    return {version};
   });
  });
 }
 adoptMissingPricingUnit(a:TrustedActorContext,id:string,input:FormalQuoteMaterialUnit,key:string){
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(!p.designer)forbidden();
   return this.command(db,ledger,a,id,"material_unit",key,input,async()=>{
    this.requireVersion(r,input.expectedVersion);
    const row=this.missingMaterialRows(r).find(x=>x.rowId===input.rowId);
    if(!row)return fail("只能补齐本单尚无计价单位的原材料报价，不改已有单位");
    const original=await this.technical(db,r);
    const usage=original.body.consumptionRows.find(x=>x.materialId===input.rowId);
    if(original.artifact_set_id!==input.artifactId||original.version!==input.artifactVersion||
       !usage?.unit||usage.consumption===""||usage.unit!==input.pricingUnit)
     return fail("请采用同单同料当前已发布纸样的实际单位，不换算或猜测");
    const version=r.version+1;
    const doc=BudgetDocumentSchema.parse({...r.document,rows:r.document.rows.map(x=>x.rowId===row.rowId?
     {...x,unit:usage.unit,consumption:"",unitPrice:""}:x)});
    // An old number without a unit was not a verified price per the adopted
    // unit. Confirm it separately on this mutable quotation; retain the
    // original development facts and every confirmed version unchanged.
    delete r.price_sources[row.rowId];delete r.consumption_sources[row.rowId];
    const assembly={...r.assembly,materialPricingUnits:{
     ...r.assembly.materialPricingUnits,[row.rowId]:{unit:usage.unit,sourceUnit:"",materialBasis:original.document_fingerprint,
      actorId:a.actorId,version,recordedAt:this.now().toISOString()},
    }};
    await db.query(`UPDATE digital_quotation_documents SET document=$2,version=$3,price_sources=$4,consumption_sources=$5,
     assembly=$6,updated_by=$7,updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1`,[r.quote_id,JSON.stringify(doc),version,JSON.stringify(r.price_sources),
      JSON.stringify(r.consumption_sources),JSON.stringify(assembly),a.actorId]);
    return {version,rowId:row.rowId,pricingUnit:usage.unit,artifactId:original.artifact_set_id,artifactVersion:original.version,priceRequiresConfirmation:true};
   });
  });
 }
 savePrice(a:TrustedActorContext,id:string,input:{expectedVersion:number;unitPrice:string;rowId?:string},key:string,kind:"material"|"ie"){
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(kind==="ie"?!p.ie:!p.designer)forbidden();
   return this.command(db,ledger,a,id,"price_"+kind,key,input,async()=>{
    this.requireVersion(r,input.expectedVersion);
    const assignment=r.assignments.find(x=>x.priceAssigneeId===a.actorId&&r.assembly.rows[x.rowId]?.kind===kind&&(kind==="ie"||x.rowId===input.rowId));
    if(!assignment)return forbidden();
    if(kind==="material"&&!r.document.rows.find(x=>x.rowId===assignment.rowId)?.unit.trim())
     return fail("请先采用同单同料纸样的实际计价单位，再确认材料价");
    const version=r.version+1,doc=BudgetDocumentSchema.parse({...r.document,rows:r.document.rows.map(row=>row.rowId===assignment.rowId?{...row,unitPrice:input.unitPrice}:row)});
    const prices={...r.price_sources,[assignment.rowId]:{actorId:a.actorId,role:assignment.priceRole,version,recordedAt:this.now().toISOString()}};
    if(kind==="ie"&&!confirmedIeBudgetBasis({...r,document:doc,version,price_sources:prices}))
     fail("IE 加工单价须大于零、按件、最多两位有效小数并保留原经办人");
    await db.query("UPDATE digital_quotation_documents SET document=$2,version=$3,price_sources=$4,updated_by=$5,updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1",
     [r.quote_id,JSON.stringify(doc),version,JSON.stringify(prices),a.actorId]);
    return {version};
   });
  });
 }
 confirm(a:TrustedActorContext,id:string,input:QuotationConfirmation,key:string){
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(!p.designer)forbidden();
   return this.command(db,ledger,a,id,"confirm_quotation",key,input,async()=>{
    this.requireVersion(r,input.expectedVersion);
    if(input.customerCode!==r.customer_code||Date.parse(input.confirmedAt)>this.now().getTime())fail("客户或确认时刻与本单不一致");
    const tech=await this.technical(db,r);
    if(r.document.rows.filter(x=>r.assembly.rows[x.rowId]?.kind==="material").some(x=>{
     const ref=r.consumption_sources[x.rowId]?.artifactRef;
     return !ref||ref.id!==tech.artifact_set_id||ref.version!==tech.version||ref.materialId!==x.rowId||!r.price_sources[x.rowId];
    }))fail("请核对原纸样结构单件用量与本单材料价依据");
    const ie=confirmedIeBudgetBasis(r);
    if(!ie||!await firstDevelopmentActiveRole(db,ie.actorId,"ie_reviewer",true))fail("原 IE 报价证据缺失或岗位已失效");
    if(!input.workbenchPricing||input.amountScope!=="per_piece"||input.taxBasis!=="excludes_tax")
     return fail("请采用本报价当前单位成本，再登记客户实际不含税每件确认金额");
    const quote=QuotationConfirmationSchema.parse(input),cost=calculateQuotationUnitCost(r.document),pricing=calculateQuotationPricing(cost,input.workbenchPricing);
    if(!pricing.customerUnitPrice||quotationExact(pricing.customerUnitPrice)!==quotationExact(input.customerConfirmedTotal))
     fail("客户确认金额与当前方案不一致");
    await db.query(`INSERT INTO digital_quotation_versions(quote_id,version,production_order_id,customer_code,document,assignments,consumption_sources,
     price_sources,assembly,workbench_pricing,confirmation,confirmed_quote_total,confirmed_by_internal)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[r.quote_id,r.version,r.production_order_id,r.customer_code,JSON.stringify(r.document),
      JSON.stringify(r.assignments),JSON.stringify(r.consumption_sources),JSON.stringify(r.price_sources),JSON.stringify(r.assembly),
      JSON.stringify({cost,quoteVersion:r.version,input:input.workbenchPricing,...pricing}),JSON.stringify(quote),quote.customerConfirmedTotal,a.actorId]);
    await db.query("UPDATE digital_quotation_documents SET confirmed_version=$2,updated_by=$3,updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1",[r.quote_id,r.version,a.actorId]);
    return {version:r.version,confirmed:true as const};
   });
  });
 }
 private async adopted(db:PoolClient,r:Row,version:number) {
  if(r.version!==version||r.confirmed_version!==version)fail("必须采用本单当前已确认报价，不能使用草稿或旧版本");
  return (await db.query<Version>(`SELECT * FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2 AND production_order_id=$3 AND customer_code=$4`,
   [r.quote_id,version,r.production_order_id,r.customer_code])).rows[0]??fail("没有同一客户的已确认报价");
 }
 saveBudget(a:TrustedActorContext,id:string,input:BudgetInput,key:string){
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(!p.designer&&!p.merch&&!p.root)forbidden();
   return this.command(db,ledger,a,id,"save_budget",key,input,async()=>{
    const current=await this.budget(db,r);
    if(current?.status==="published"||(current?.version??0)!==input.expectedVersion)fail("原预算已发布或版本变化，请回读原页");
    const basis=await this.adopted(db,r,input.sourceQuoteVersion),v=input.expectedVersion+1;
    const ie=confirmedIeBudgetBasis(basis)??fail("缺少本单正式 IE 加工报价依据");
    const doc=BudgetDocumentSchema.parse({...basis.document,fabricType:input.fabricType,productCategory:input.productCategory,monthSeries:r.sales_series??"",
      date:input.date,outsourcingScope:input.outsourcingScope,freight:input.freight,cm:input.cm,outsourcingUnitPrice:ie.unitPrice});
    await db.query(`INSERT INTO digital_budget_quote_conversions(production_order_id,quote_id,quote_version,created_budget_version) VALUES($1,$2,$3,$4)
      ON CONFLICT DO NOTHING`,[r.production_order_id,r.quote_id,basis.version,v]);
    await db.query(`INSERT INTO digital_budget_documents(production_order_id,version,status,document,updated_by,quote_id,quote_version)
     VALUES($1,$2,'draft',$3,$4,$5,$6)
     ON CONFLICT (production_order_id) DO UPDATE SET version=EXCLUDED.version,status='draft',document=EXCLUDED.document,
      updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP,quote_id=EXCLUDED.quote_id,quote_version=EXCLUDED.quote_version`,
     [r.production_order_id,v,JSON.stringify(doc),a.actorId,r.quote_id,basis.version]);
    return {version:v,status:"draft" as const};
   });
  });
 }
 publish(a:TrustedActorContext,id:string,input:{expectedVersion:number;sourceQuoteVersion?:number|undefined},key:string) {
  return this.scope(true,async(db,ledger)=>{
   const r=await this.row(db,id,true),p=await this.permissions(db,a,r,true);
   if(!p.merch&&!p.root)forbidden();
   return this.command(db,ledger,a,id,"publish_budget",key,input,async()=>{
    const b=await this.budget(db,r)??fail("请保存并核对正式预算草稿，草稿不是已发布预算");
    if(b.version!==input.expectedVersion||b.quote_version!==input.sourceQuoteVersion)fail("预算或原报价版本已更改");
    if(b.status==="published")return {version:b.version,status:"published" as const};
    const quoted=await this.adopted(db,r,b.quote_version),ie=confirmedIeBudgetBasis(quoted);
    if(!ie||quotationExact(ie.unitPrice)!==quotationExact(b.document.outsourcingUnitPrice))fail("外发预算价须沿用准确 IE 原价");
    const errors=budgetPublishErrors(b.document);
    if(errors.length)fail(errors.join("；"),"VALIDATION_ERROR",400);
    const quantity=Number((await db.query(`SELECT sum(s.quantity)::text AS quantity FROM digital_production_po_lines l
       JOIN digital_production_po_sizes s USING(line_id) WHERE l.production_order_id=$1`,[r.production_order_id])).rows[0]?.quantity);
    const comparison=compareQuotationBudget(b.document,quoted.confirmation,quantity);
    if(comparison.state!=="within_limit")fail(comparison.reason,"BUDGET_QUOTE_BASIS_CONFLICT");
    await db.query(`INSERT INTO digital_budget_versions(production_order_id,version,document,totals,published_by,quote_id,quote_version,budget_comparable_total,confirmed_quote_total)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[r.production_order_id,b.version,JSON.stringify(b.document),JSON.stringify(calculateBudget(b.document)),a.actorId,
       r.quote_id,b.quote_version,comparison.budgetComparableTotal,comparison.confirmedQuoteTotal]);
    await db.query("UPDATE digital_budget_documents SET status='published',published_at=CURRENT_TIMESTAMP,updated_by=$2 WHERE production_order_id=$1",[r.production_order_id,a.actorId]);
    await db.query("INSERT INTO digital_budget_preparations(production_order_id,budget_version) VALUES($1,$2)",[r.production_order_id,b.version]);
    return {version:b.version,status:"published" as const};
   });
  });
 }
}

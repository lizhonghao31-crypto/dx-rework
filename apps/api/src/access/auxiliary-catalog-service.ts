import {checkProfile,checkPack,normalizePreview} from './material-profile.js';
import {readDevelopmentMaterialSuppliers} from '../production-platform/development-material-suppliers.js';
import {PackInputSchema,type MaterialKind,type MaterialProfile} from '@dx-rework/contracts/auxiliary-catalog';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {AUXILIARY_CATALOG_ROLES,ChangeAuxiliaryReferencePricingSchema,CreateAuxiliarySchema,RenameAuxiliarySchema,DisableAuxiliarySchema,MergeAuxiliarySchema,AuxiliaryQuerySchema,AuxiliaryHistoryQuerySchema,type AuxiliaryItem,type AuxiliaryQuery} from '@dx-rework/contracts/auxiliary-catalog';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {ApplicationError} from '../platform/errors.js';
import {IdempotencyService,OperationEventRepository,type TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy} from '../production-platform/access-policy.js';
import {isRootActor} from './business-authority.js';
import type {RootAuthority} from './root-authority.js';
const fail=(message:string,status=409):never=>{throw new ApplicationError(status===403?'FORBIDDEN':'AUXILIARY_CATALOG_CONFLICT',message,status);};
const parse=<T>(schema:{parse(value:unknown):T},value:unknown):T=>schema.parse(value);
const normalize=(value:string)=>value.trim().toLocaleLowerCase('zh-CN');
const same=(a:string,b:string)=>normalize(a)===normalize(b);
type Row={material_profile?:MaterialProfile|null;auxiliary_id:string;version:number;name:string;specification:string;supplier:string;auxiliary_kind:AuxiliaryItem['auxiliaryKind'];active:boolean;merged_into:string|null;changed_at:Date;
 reference_unit_price?:string|null;reference_pricing_unit?:string|null;};
const commercialCapabilities={sample_designer:'pattern_room:orders:create',order_merchandiser:'sourcing:inquiry:create',
 production_management:'sourcing:decision:record',owner_group:'sourcing:owner:approve',
} as const satisfies Record<(typeof AUXILIARY_CATALOG_ROLES)[number],string>;
const amountText=(value:string)=>value.includes('.')?value.replace(/0+$/,'').replace(/\.$/,''):value;
const referencePrice=(row:Row)=>row.reference_unit_price!=null&&row.reference_pricing_unit
 ?{amount:amountText(row.reference_unit_price),unit:row.reference_pricing_unit}:null;
const item=(row:Row,prices=false):AuxiliaryItem=>({id:row.auxiliary_id,version:row.version,name:row.name,specification:row.specification,auxiliaryKind:row.auxiliary_kind,active:row.active,mergedInto:row.merged_into,changedAt:row.changed_at.toISOString(),
 ...(prices&&row.material_profile?{profile:row.material_profile}:{}),
 ...(prices&&Object.hasOwn(row,'reference_unit_price')?{referencePricing:referencePrice(row)}:{}),
});
export class AuxiliaryCatalogService{
 private readonly idem=new IdempotencyService();private readonly events=new OperationEventRepository();
 constructor(private readonly database:Pool,private readonly root:Pick<RootAuthority,'isRootUser'>){}
 private async authorize(db:PoolClient,actor:TrustedActorContext,write:boolean,lock=write){
  if(isRootActor(actor)&&await this.root.isRootUser(actor.actorId,db,lock))return true;
  const capability=`auxiliary_catalog:${write?'write':'read'}`,caps=actor.authorizationCapabilities??[actor.authorizationCapability];
  if(!caps.includes(capability))fail('当前账号无共享辅料目录权限，请由设计师、订单跟单、供应链总监或老板处理',403);
  const policy=new DigitalProductionAccessPolicy(db);
  let allowed=false;
  for(const role of AUXILIARY_CATALOG_ROLES){
   if(!actor.actorRoles.includes(role)||!await(lock?policy.lockActiveRole(actor.actorId,role):policy.activeRole(actor.actorId,role)))continue;
   const costCapability=commercialCapabilities[role];
   const allowedCapabilities=(await db.query<{capability:string}>(`SELECT capability FROM role_capabilities WHERE role_code=$1 AND capability=ANY($2::text[]) ${lock?'FOR SHARE':''}`,
    [role,caps.includes(costCapability)?[capability,costCapability]:[capability]])).rows.map(row=>row.capability);
   if(!allowedCapabilities.includes(capability))continue;
   allowed=true;
   if(allowedCapabilities.includes(costCapability))return true;
  }
  if(!allowed)fail('当前岗位已失效或没有共享辅料目录权限，请保留输入并联系有权岗位',403);
  return false;
 }
 async suppliers(actor:TrustedActorContext,query:string,kind:MaterialKind){
  const db=await this.database.connect();
  try{await this.authorize(db,actor,false);return {items:await readDevelopmentMaterialSuppliers(db,query,kind)};}
  finally{db.release();}
 }
 private async packAccess(db:PoolClient,actor:TrustedActorContext,write:boolean){
  const prices=await this.authorize(db,actor,write);
  const policy=new DigitalProductionAccessPolicy(db);
  const designer=actor.actorRoles.includes('sample_designer')&&(write?await policy.lockActiveRole(actor.actorId,'sample_designer'):await policy.activeRole(actor.actorId,'sample_designer'));
  if(!prices||!designer&&!(isRootActor(actor)&&await this.root.isRootUser(actor.actorId,db,write)))fail('请由有权的设计师维护客户辅料包',403);
 }
 async packs(actor:TrustedActorContext,customerCode:string){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await this.packAccess(db,actor,false);
   const customers=(await db.query('SELECT code,name FROM digital_production_customers WHERE enabled ORDER BY code')).rows;
   const packs=customers.some(c=>c.code===customerCode)?(await db.query(`SELECT DISTINCT ON(pack_id) pack_id AS id,name,version,lines
    FROM material_pack_versions WHERE customer_code=$1 ORDER BY pack_id,version DESC`,[customerCode])).rows:[];
   const ids=packs.flatMap(p=>p.lines.map((l:{id:string})=>l.id));
   const items=(await db.query<Row>('SELECT * FROM auxiliary_catalog_items WHERE active AND auxiliary_id=ANY($1::uuid[])',[ids])).rows;
   await db.query('COMMIT');
   return {customers,packs,items:items.map(r=>item(r,true))};
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
 }
 async savePack(actor:TrustedActorContext,raw:unknown,key:string){
  const input=PackInputSchema.parse(raw),db=await this.database.connect();
  try{
   await db.query('BEGIN');
   await this.packAccess(db,actor,true);
   const result=await this.idem.execute(db,{scope:'material-pack:save',actorKey:actor.actorId,key,
    requestHash:createHash('sha256').update(JSON.stringify(input)).digest('hex'),expiresAt:new Date(Date.now()+7*86400000)},async()=>{
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('shared-auxiliary-catalog-v1',0))");
    await checkPack(db,input);
    const {id,customerCode,name,lines}=input,version=input.expectedVersion+1;
    const event=await this.events.append(db,{...actor,authorizationCapability:'auxiliary_catalog:write'},
     {action:'material_pack.save',entityType:'material_pack',entityId:id,after:{customerCode,name,lines,version},reason:'保存客户辅料包'});
    await db.query('INSERT INTO material_pack_versions(pack_id,version,customer_code,name,lines,operation_event_id) VALUES($1,$2,$3,$4,$5,$6)',
      [id,version,customerCode,name,JSON.stringify(lines),event]);
    return {statusCode:200,response:{id,version}};
   });
   await db.query('COMMIT');return result.response;
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
 }
 async list(actor:TrustedActorContext,input:AuxiliaryQuery){
  const query=AuxiliaryQuerySchema.parse({...input,includeInactive:String(input.includeInactive)}),db=await this.database.connect();
  try{await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const canReadReferencePricing=await this.authorize(db,actor,false);
   const params=[query.includeInactive,query.q,query.kind??'辅料'],where=`coalesce(i.material_profile->>'kind','辅料')=$3 AND ($1 OR (i.active AND i.merged_into IS NULL)) AND ($2='' OR strpos(lower(i.name||' '||i.specification||' '||i.auxiliary_id::text),lower($2))>0 OR EXISTS(SELECT 1 FROM auxiliary_catalog_versions v WHERE v.auxiliary_id=i.auxiliary_id AND strpos(lower(v.name),lower($2))>0) OR EXISTS(WITH RECURSIVE aliases(id) AS (SELECT i.auxiliary_id UNION ALL SELECT s.auxiliary_id FROM auxiliary_catalog_items s JOIN aliases a ON s.merged_into=a.id) SELECT 1 FROM aliases a JOIN auxiliary_catalog_versions v ON v.auxiliary_id=a.id WHERE strpos(lower(v.name),lower($2))>0))`;
   const total=Number((await db.query(`SELECT count(*) n FROM auxiliary_catalog_items i WHERE ${where}`,params)).rows[0].n);
   const rows=(await db.query<Row>(`SELECT i.* FROM auxiliary_catalog_items i WHERE ${where} ORDER BY i.name,i.auxiliary_id LIMIT 15 OFFSET $4`,[...params,(query.page-1)*15])).rows;
   let canManage=false;try{await this.authorize(db,actor,true,false);canManage=true;}catch(error){if(!(error instanceof ApplicationError)||error.statusCode!==403)throw error;}
   await db.query('COMMIT');return{items:rows.map(row=>item(row,canReadReferencePricing)),total,page:query.page,pageSize:15,canManage,canReadReferencePricing};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async receipt(actor:TrustedActorContext,action:string,key:string){
  if(!['create','rename','disable','merge','reference-pricing'].includes(action)||!/^[A-Za-z0-9._:-]{1,128}$/.test(key))fail('缺少有效原操作标识',400);
  const db=await this.database.connect();try{const canReadReferencePricing=await this.authorize(db,actor,false);const found=(await db.query<{response:AuxiliaryItem}>("SELECT response FROM idempotency_records WHERE scope=$1 AND actor_key=$2 AND idempotency_key=$3 AND status='completed'",[`auxiliary-catalog:${action}`,actor.actorId,key])).rows[0];
   return {receipt:this.visibleReceipt(canReadReferencePricing,found?.response??null)};
  }finally{db.release();}
 }
 private visibleReceipt<T extends AuxiliaryItem|null>(canReadReferencePricing:boolean,value:T):T{
  if(!value)return value;
  const visible={...value} as AuxiliaryItem&{supplier?:string};
  delete visible.supplier; // Legacy receipts may contain the old catalog field.
  if(!canReadReferencePricing){delete visible.referencePricing;delete visible.profile;}
  return visible as T;
 }
 async history(actor:TrustedActorContext,id:string,page:number,version?:number){
  const query=AuxiliaryHistoryQuerySchema.parse({page,version});
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const canReadReferencePricing=await this.authorize(db,actor,false);
   if(!(await db.query('SELECT 1 FROM auxiliary_catalog_items WHERE auxiliary_id=$1',[id])).rowCount)fail('该辅料不存在',404);
   const total=Number((await db.query('SELECT count(*) n FROM auxiliary_catalog_versions WHERE auxiliary_id=$1 AND ($2::int IS NULL OR version=$2)',[id,query.version??null])).rows[0].n);
   const rows=(await db.query<Row&{reason:string|null;changed_by_name:string|null;action:string}>(`SELECT v.*,u.display_name AS changed_by_name,e.action FROM auxiliary_catalog_versions v
    JOIN app_users u ON u.id=v.changed_by JOIN operation_events e ON e.event_id=v.operation_event_id
    WHERE v.auxiliary_id=$1 AND ($2::int IS NULL OR v.version=$2) ORDER BY v.version DESC LIMIT 15 OFFSET $3`,[id,query.version??null,(query.page-1)*15])).rows;
   await db.query('COMMIT');
   return {items:rows.map(row=>({...item(row,canReadReferencePricing),reason:row.reason,changedBy:row.changed_by_name,action:row.action})),total,page:query.page,pageSize:15};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 private async command(actor:TrustedActorContext,action:string,key:string,input:unknown,work:(db:PoolClient,canReadReferencePricing:boolean)=>Promise<AuxiliaryItem>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))fail('缺少本次目录操作标识，请保留输入',400);
  const db=await this.database.connect();try{await db.query('BEGIN');const canReadReferencePricing=await this.authorize(db,actor,true);
   // All four directory operations use one short lock, then stable item locks.
   // Selection and order writes never take this lock or mutate order snapshots.
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('shared-auxiliary-catalog-v1',0))");
   const result=await this.idem.execute(db,{scope:`auxiliary-catalog:${action}`,actorKey:actor.actorId,key,requestHash:createHash('sha256').update(JSON.stringify(input)).digest('hex'),expiresAt:new Date(Date.now()+7*86400000)},async()=>({statusCode:200,response:await work(db,canReadReferencePricing)}));
   await db.query('COMMIT');return this.visibleReceipt(canReadReferencePricing,result.response);
  }catch(error){await db.query('ROLLBACK');if(error instanceof ApplicationError&&error.code==='IDEMPOTENCY_CONFLICT')throw new ApplicationError(error.code,'原目录操作标识对应的内容不同，请先核对原结果，不要换内容重复提交',409);throw error;}finally{db.release();}
 }
 private async current(db:PoolClient,id:string,version:number){const row=(await db.query<Row>('SELECT * FROM auxiliary_catalog_items WHERE auxiliary_id=$1 FOR UPDATE',[id])).rows[0];if(!row) return fail('该辅料已不存在，请重新搜索',404);if(row.version!==version)fail('该辅料已被修改，本次未保存；请重新读取并核对');if(row.merged_into)fail('该辅料已合并，请在搜索结果选择目标条目');return row;}
 private async duplicate(db:PoolClient,name:string,specification:string,kind:MaterialKind,except?:string){
  const found=(await db.query('SELECT name,active FROM auxiliary_catalog_items WHERE coalesce(material_profile->>\'kind\',\'辅料\')=$4 AND lower(btrim(name))=lower(btrim($1)) AND lower(btrim(specification))=lower(btrim($2)) AND merged_into IS NULL AND ($3::uuid IS NULL OR auxiliary_id<>$3) ORDER BY active DESC,auxiliary_id LIMIT 1',[name,specification,except??null,kind])).rows[0];
  if(found)fail(`相同品名、规格的辅料“${found.name}”${found.active?'已存在，请复用已有项':'已停用，请核实旧条目；本操作不恢复启用'}`);
 }
 private async record(db:PoolClient,actor:TrustedActorContext,row:Row,before:Row|null,action:string,reason:string){
  const result=item(row,true),event=await this.events.append(db,{...actor,authorizationCapability:'auxiliary_catalog:write'},{action:`auxiliary_catalog.${action}`,entityType:'auxiliary_catalog',entityId:row.auxiliary_id,...(before?{before:item(before,true)}:{}),after:result,reason});
  const supported=Object.hasOwn(row,'reference_unit_price');
  await db.query(`INSERT INTO auxiliary_catalog_versions(auxiliary_id,version,name,specification,supplier,auxiliary_kind,active,merged_into,reason,changed_by,operation_event_id${supported?',reference_unit_price,reference_pricing_unit,material_profile':''}) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11${supported?',$12,$13,$14':''})`,[row.auxiliary_id,row.version,row.name,row.specification,row.supplier,row.auxiliary_kind,row.active,row.merged_into,reason,actor.actorId,event,...(supported?[row.reference_unit_price,row.reference_pricing_unit,row.material_profile]:[])]);return{result,event};
 }
 async create(actor:TrustedActorContext,input:unknown,key:string){const value=parse(CreateAuxiliarySchema,input);return this.command(actor,'create',key,value,async (db,canReadReferencePricing)=>{
  const price=value.referencePricing;
  if(!canReadReferencePricing)fail('当前身份不能登记参考价',403);
  if(value.supplier)fail('共享辅料目录不登记供应商，请在订单材料中从供应商库选择',400);
  await checkProfile(db,value.profile,price);
  await this.duplicate(db,value.name,value.specification,value.profile!.kind);
  const row=(await db.query<Row>(`INSERT INTO auxiliary_catalog_items(auxiliary_id,version,name,specification,supplier,auxiliary_kind,active,material_profile${price?',reference_unit_price,reference_pricing_unit':''}) VALUES($1,1,$2,$3,'',$4,true,$5${price?',$6,$7':''}) RETURNING *`,[randomUUID(),value.name,value.specification,value.auxiliaryKind,await normalizePreview(value.profile),...(price?[price.amount,price.unit]:[])])).rows[0]!;
  return(await this.record(db,actor,row,null,'create','业务页直接新增共享辅料')).result;
 });}
 async changeReferencePricing(actor:TrustedActorContext,id:string,input:unknown,key:string){
  const value=parse(ChangeAuxiliaryReferencePricingSchema,input);
  return this.command(actor,'reference-pricing',key,{id,...value},async (db,canReadReferencePricing)=>{
   if(!canReadReferencePricing)fail('当前身份不能登记参考价',403);
   const before=await this.current(db,id,value.expectedVersion);
   if(!before.active)fail('停用的辅料暂不能更新参考价');
   if(value.profile?.kind!==(before.material_profile?.kind??'辅料'))fail('不能变更物料类别');
   await checkProfile(db,value.profile,value.referencePricing);
   const row=(await db.query<Row>(`UPDATE auxiliary_catalog_items SET version=version+1,material_profile=$4,reference_unit_price=$2,
    reference_pricing_unit=$3,changed_at=CURRENT_TIMESTAMP WHERE auxiliary_id=$1 RETURNING *`,[id,value.referencePricing?.amount??null,value.referencePricing?.unit??null,await normalizePreview(value.profile)])).rows[0]!;
   return (await this.record(db,actor,row,before,'reference-pricing',value.reason)).result;
  });
 }
 async rename(actor:TrustedActorContext,id:string,input:unknown,key:string){const value=parse(RenameAuxiliarySchema,input);return this.command(actor,'rename',key,{id,...value},async db=>{
  const before=await this.current(db,id,value.expectedVersion);await this.duplicate(db,value.name,before.specification,before.material_profile?.kind??"辅料",id);
  const row=(await db.query<Row>('UPDATE auxiliary_catalog_items SET version=version+1,name=$2,changed_at=CURRENT_TIMESTAMP WHERE auxiliary_id=$1 RETURNING *',[id,value.name])).rows[0]!;return(await this.record(db,actor,row,before,'rename',value.reason)).result;
 });}
 async disable(actor:TrustedActorContext,id:string,input:unknown,key:string){const value=parse(DisableAuxiliarySchema,input);return this.command(actor,'disable',key,{id,...value},async db=>{
  const before=await this.current(db,id,value.expectedVersion);if(!before.active)fail('该辅料已停用，无需重复操作');const row=(await db.query<Row>('UPDATE auxiliary_catalog_items SET version=version+1,active=false,changed_at=CURRENT_TIMESTAMP WHERE auxiliary_id=$1 RETURNING *',[id])).rows[0]!;return(await this.record(db,actor,row,before,'disable',value.reason)).result;
 });}
 async merge(actor:TrustedActorContext,id:string,input:unknown,key:string){const value=parse(MergeAuxiliarySchema,input);return this.command(actor,'merge',key,{id,...value},async db=>{
  if(id===value.targetId)fail('不能将辅料合并到自身');await db.query('SELECT auxiliary_id FROM auxiliary_catalog_items WHERE auxiliary_id=ANY($1::uuid[]) ORDER BY auxiliary_id FOR UPDATE',[[id,value.targetId]]);
  const before=await this.current(db,id,value.expectedVersion),target=await this.current(db,value.targetId,value.expectedTargetVersion);
  if(!target.active)fail('保留目标须为当前有效辅料，停用的原条目不会恢复启用');
  if(before.material_profile?.kind!==target.material_profile?.kind||before.auxiliary_kind!==target.auxiliary_kind||!same(before.specification,target.specification)||!same(before.supplier,target.supplier))fail('分类、规格或供应方不同，无法确认为重复项；本次未合并');
  // Keep the immutable merge chain; recursive search resolves every prior name.
  const row=(await db.query<Row>('UPDATE auxiliary_catalog_items SET version=version+1,active=false,merged_into=$2,changed_at=CURRENT_TIMESTAMP WHERE auxiliary_id=$1 RETURNING *',[id,value.targetId])).rows[0]!;
  const recorded=await this.record(db,actor,row,before,'merge',value.reason);
  await db.query('INSERT INTO auxiliary_catalog_merges(source_id,target_id,source_version,target_version,operation_event_id) VALUES($1,$2,$3,$4,$5)',[id,value.targetId,row.version,target.version,recorded.event]);
  return recorded.result;
 });}
}

/** Snapshot references are provenance; no catalog operation rewrites an order. */
export async function validateAuxiliaryReferences(db:PoolClient,document:DevelopmentDocument,previous?:DevelopmentDocument){
 for(const material of document.materials){const reference=material.auxiliaryCatalog;
  if(!reference){
   if(material.unitBasis)fail('换算必须来自当前物料版本');
   continue;
  }
  const row=(await db.query<Row>('SELECT v.*,i.active AS current_active,i.version AS current_version,i.merged_into AS current_merge FROM auxiliary_catalog_versions v JOIN auxiliary_catalog_items i USING(auxiliary_id) WHERE v.auxiliary_id=$1 AND v.version=$2 FOR SHARE OF i',[reference.id,reference.version])).rows[0] as (Row&{current_active:boolean;current_version:number;current_merge:string|null})|undefined;
  if(!row||(row.material_profile?.kind??'辅料')!==(material.category==='辅料'?'辅料':'面料')||material.name!==row.name||material.specification!==row.specification||(material.auxiliaryKind??'普通辅料')!==row.auxiliary_kind)return fail('辅料目录引用与本行资料不一致，请重新选择；手工修改品名、规格或种类时应解除目录引用');
  if(reference.referencePricing!==undefined&&!isDeepStrictEqual(reference.referencePricing,referencePrice(row)))
   fail('辅料参考价与所选版本不一致，请重新读取原目录版本');
  const profile=row.material_profile;
  if(reference.usageUnit!==undefined&&reference.usageUnit!==profile?.units.usage)fail('单件用量单位与原物料不一致');
  if(!profile&&material.unitBasis)fail('旧资料未登记此换算');
  if(profile){
   if(material.expense!==profile.expense)fail('请核对物料费用分类');
   const offer=profile.offers.find(o=>o.supplierId===material.supplierReference?.supplierId&&o.version===material.supplierReference?.version);
   const units=offer?.units??(!material.supplierReference&&!profile.offers.length?profile.units:undefined);
   if(!units&&profile.units.usage!==material.quantityUnit&&reference.usageUnit!==profile.units.usage)fail('缺少该供应商的单位换算');
   if(units&&(!isDeepStrictEqual(units,material.unitBasis)||units.purchase!==material.quantityUnit||units.purchase!==material.pricingUnit)||!units&&material.unitBasis)fail('换算与当前供方、规格不符，请核对本行');
  }
  const prior=previous?.materials.find(m=>m.materialId===material.materialId),old=prior?.auxiliaryCatalog;
  const vendorChanged=profile&&!isDeepStrictEqual(prior?.supplierReference,material.supplierReference);
  if((vendorChanged||old?.id!==reference.id||old.version!==reference.version)&&(!row.current_active||row.current_merge||row.current_version!==reference.version))fail('所选辅料已改名、合并或停用，请重新搜索选择；原有订单快照保留');
 }
}

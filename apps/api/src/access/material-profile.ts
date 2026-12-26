import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {catalogPrice,type MaterialProfile,type AuxiliaryItem,type PackInput} from '@dx-rework/contracts/auxiliary-catalog';
import {ApplicationError} from '../platform/errors.js';

function conflict(message:string):never{throw new ApplicationError('AUXILIARY_CATALOG_CONFLICT',message,409);}
// Only a small catalogue preview is retained. Never bind this as a sample or an order attachment.
export async function normalizePreview(profile:MaterialProfile|undefined){
 if(!profile?.thumbnail)return profile;
 try{
  const {default:sharp}=await import('sharp');
  const input=sharp(Buffer.from(profile.thumbnail.split(',')[1]!,'base64'),{limitInputPixels:160*160,failOn:'warning'});
  if((await input.metadata()).format!=='jpeg')return conflict('请重新选择物料图片');
  const jpeg=await input.resize(144,144,{fit:'inside',withoutEnlargement:true}).jpeg({quality:75}).toBuffer();
  if(jpeg.length>17980)conflict('请换一张更小的物料图片');
  return {...profile,thumbnail:'data:image/jpeg;base64,'+jpeg.toString('base64')};
 }catch{conflict('物料图片无效，请重新选择');}
}
export async function checkProfile(db:PoolClient,profile?:MaterialProfile,price?:AuxiliaryItem['referencePricing']){
 if(!profile)conflict('请填写计价单位、未税单价和物料分类');
 if(profile.kind==='面料'&&!profile.fabricType)conflict('请选择面料类型（针织或梭织）');
 if(profile.offers.length){
  if(price||!profile.preferred)conflict('请选择一个默认供应商，按供方登记未税单价');
  const ids=profile.offers.map(o=>o.supplierId).sort();
  await db.query('SELECT supplier_id FROM supplier_catalog_items WHERE supplier_id=ANY($1::uuid[]) ORDER BY supplier_id FOR SHARE',[ids]);
  const rows=(await db.query(`SELECT supplier_id,version,supplier_name FROM current_supplier_catalog
   WHERE supplier_id=ANY($1::uuid[]) AND active AND supplier_type='fabric'
    AND (supply_scope IS NULL OR $2=ANY(supply_scope))`,[ids,profile.kind])).rows;
  for(const o of profile.offers)if(!rows.some(row=>row.supplier_id===o.supplierId&&row.version===o.version&&row.supplier_name===o.name))
   conflict(`${o.name} 已停用、改版或供应范围不符，请重新选择${profile.kind}供应商`);
  if(!isDeepStrictEqual(profile.units,profile.offers.find(o=>o.supplierId===profile.preferred)?.units))conflict('请按默认供应商核对换算');
 }else if(!price||!catalogPrice.safeParse(price.amount).success||price.unit!==profile.units.purchase)conflict('请填写未税单价，最多两位小数，并核对计价单位');
}
export async function checkPack(db:PoolClient,input:PackInput){
 const {id,customerCode,lines,expectedVersion}=input;
 if(!(await db.query('SELECT 1 FROM digital_production_customers WHERE code=$1 AND enabled FOR SHARE',[customerCode])).rowCount)conflict('请选择当前客户');
 const old=(await db.query('SELECT * FROM material_pack_versions WHERE pack_id=$1 ORDER BY version DESC LIMIT 1',[id])).rows[0];
 if((old?.version??0)!==expectedVersion||old&&old.customer_code!==customerCode)conflict('客户或辅料包已变更，请重新打开');
 if((await db.query(`SELECT 1 FROM (SELECT DISTINCT ON(pack_id) * FROM material_pack_versions WHERE customer_code=$1 ORDER BY pack_id,version DESC) p
  WHERE lower(name)=lower($2) AND pack_id<>$3`,[customerCode,input.name,id])).rowCount)conflict('该客户已有同名辅料包');
 if(new Set(lines.map(l=>l.id+':'+l.part)).size!==lines.length)conflict('请核对重复的辅料和部位');
 const rows=(await db.query(`SELECT * FROM auxiliary_catalog_items WHERE auxiliary_id=ANY($1::uuid[])
  AND active AND material_profile->>'kind'='辅料' ORDER BY auxiliary_id FOR SHARE`,[lines.map(l=>l.id)])).rows;
 for(const line of lines){
  const row=rows.find(r=>r.auxiliary_id===line.id&&r.version===line.version);
  if(!row||row.material_profile.units.usage!==line.usageUnit)conflict('所选辅料已变更或停用，请重新选择');
  await checkProfile(db,row.material_profile,row.reference_unit_price===null?null:{unit:row.reference_pricing_unit,amount:String(Number(row.reference_unit_price))});
 }
}

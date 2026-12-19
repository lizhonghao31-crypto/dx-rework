import type {PoolClient} from 'pg';
import type {DigitalOrder} from '@dx-rework/contracts/digital-production';
import type {FactoryAnnex,InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {craftLegacyLabel,craftStepLabel} from '@dx-rework/contracts/digital-craft';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {instructionSourcing} from './instruction-sourcing.js';
import {factoryProductionScopes} from './factory-production-facts.js';
import {fixedCraftSteps} from './fixed-craft-steps.js';
import {readWarehouseCraftFactoryBasis} from './warehouse-craft-factory-basis.js';

type DB=Pick<PoolClient,'query'>;
type Reference={id:string;version:number;name:string;code:string;work:string[]};
type Basis=Omit<FactoryAnnex,'factories'>&{references:Reference[]};
export async function annexBasis(db:DB,order:DigitalOrder,doc:InstructionDocument,merchandiser:string|null):Promise<Basis>{
 const id=order.productionOrderId;
 const {sourcing,approval}=await instructionSourcing(db,id);
 const approved=sourcing?.deleted_at?null:approval;
 const refs=new Map<string,{name:string;work:Set<string>}>();
 function record(key:string,name:string,work:string){
  const ref=refs.get(key)??{name,work:new Set<string>()};ref.work.add(work);refs.set(key,ref);
 }
 const allocations:FactoryAnnex['allocations']=[];
 // Before the production contract is generated, only the approved case's own
 // PO links count. After that, transfers must be netted by execution line.
 if(approved&&(await db.query("SELECT to_regclass('sourcing_production_factory_orders') AS relation")).rows[0]?.relation){
  const scopes=await factoryProductionScopes(db,id);
  const rows=scopes.length?scopes:(await db.query(`SELECT map.line_id,line.quantity,$2::text AS supplier_name_snapshot,$3::uuid AS supplier_id
   FROM digital_production_child_lines map JOIN current_sourcing_case_lines line
   ON line.sourcing_case_id=map.child_id AND map.child_line_key=line.position::text
   WHERE map.module='sourcing' AND map.production_order_id=$1 AND map.child_id=$4 AND line.quantity>0
   AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=$4)
   ORDER BY line.position`,[id,approved.supplier_name_snapshot,approved.supplier_id,approved.sourcing_case_id])).rows;
  for(const row of rows){
   const line=order.lines.find(l=>l.lineId===row.line_id);
   if(!line)continue;
   allocations.push({factory:row.supplier_name_snapshot,po:line.poNumber??line.formalStyleNo??null,
    color:line.color,quantity:Number(row.quantity),factoryDate:line.factoryDeliveryDate??null});
   record(row.supplier_id,row.supplier_name_snapshot,'车缝加工');
  }
 }
 const steps:FactoryAnnex['steps']=[];
 const prep=(await db.query('SELECT preparation_id FROM digital_bulk_preparations WHERE production_order_id=$1',[id])).rows[0];
 const fixed=prep?await fixedCraftSteps(db,prep.preparation_id):[];
 const plan=doc.craftSteps??order.productionPlanning?.craftSteps??[];
 const chosen=doc.secondaryCraft;
 if(fixed.length){
  for(const step of fixed){
   const basis=await readWarehouseCraftFactoryBasis(db,id,step,false),label=craftStepLabel(step);
   if(basis)record(basis.supplierId,basis.supplierName,label);
   steps.push({label,factory:basis?.supplierName??null});
  }
 }else if(plan.length&&(chosen==='沿用开发'||craftLegacyLabel(plan)===chosen)){
  for(const step of [...plan].sort((a,b)=>a.sequence-b.sequence))steps.push({label:craftStepLabel(step),factory:null});
 }else if(chosen!=='无')steps.push({label:chosen==='沿用开发'?'工艺待确认':chosen,factory:null});
 // Persist only immutable directory references. Read contact data with the
 // current viewer's existing supplier permission, including on old versions.
 const references:Reference[]=[];
 if(refs.size){
  const directory=await db.query('SELECT supplier_id,version,supplier_code FROM current_supplier_catalog WHERE supplier_id=ANY($1::uuid[]) ORDER BY supplier_id',[[...refs.keys()]]);
  for(const row of directory.rows){
   const ref=refs.get(row.supplier_id)!;
   references.push({id:row.supplier_id,version:row.version,code:row.supplier_code,name:ref.name,work:[...ref.work]});
  }
 }
 return {merchandiser,steps,allocations,references,cutting:approved?.cutting_process??null};
}
export function canReadAnnexContacts(actor:TrustedActorContext){
 return isRootActor(actor)||[actor.authorizationCapability,...actor.authorizationCapabilities??[]]
  .some(cap=>cap==='supplier_profile:read'||cap==='supplier_catalog:read');
}
export async function annexView(db:DB,actor:TrustedActorContext,{references,...basis}:Basis):Promise<FactoryAnnex>{
 const contacts=canReadAnnexContacts(actor)&&references.length?(await db.query(`SELECT v.supplier_id,v.contact_person,v.contact_phone,v.address
  FROM jsonb_to_recordset($1) AS ref(id uuid,version int)
  JOIN supplier_catalog_versions v ON v.supplier_id=ref.id AND v.version=ref.version`,[JSON.stringify(references)])).rows:[];
 return {...basis,factories:references.map(({id,name,code,work})=>{
  const row=contacts.find(r=>r.supplier_id===id);
  return {name,code,work,...(row?{person:row.contact_person,phone:row.contact_phone,address:row.address}:{})};
 })};
}

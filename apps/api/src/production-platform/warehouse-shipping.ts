import type {PoolClient} from 'pg';
import type {WarehouseFactory} from '@dx-rework/contracts/bulk-preparation';
import {factoryProductionScopes} from './factory-production-facts.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {approvedSecondaryCraftRows,secondaryCraftReady} from './secondary-craft-quotation.js';

type DB=Pick<PoolClient,'query'>;

// Display only. Neither a quote nor a previously used factory is a dispatch instruction.
export async function warehouseFactories(db:DB,id:string,approval:{supplier_id:string;supplier_name_snapshot:string}|null){
 const factories=new Map<string,WarehouseFactory>();
 function add(kind:string,key:string,name:string){
  factories.set(JSON.stringify([kind,key]),{kind,name});
 }
 if(approval){
  const hasExecution=(await db.query(`SELECT 1 FROM digital_production_child_links
   WHERE module='production' AND production_order_id=$1`,[id])).rowCount;
  if(!hasExecution){
   const planned=await db.query(`SELECT assigned.supplier_id,assigned.supplier_name FROM digital_production_child_links l
     CROSS JOIN LATERAL sourcing_execution_settlements(l.child_id) assigned WHERE l.module='sourcing' AND l.production_order_id=$1`,[id]);
   if(!planned.rows.length)add('加工厂',approval.supplier_id,approval.supplier_name_snapshot);
   for(const row of planned.rows)add('加工厂',row.supplier_id,row.supplier_name);
  }
  else for(const row of await factoryProductionScopes(db,id))
   add('加工厂',row.supplier_id,row.supplier_name_snapshot);
 }
 if(await secondaryCraftReady(db)){
  const {rows}=await db.query<AssembledQuotation>(`SELECT q.* FROM digital_quotation_documents q JOIN digital_production_orders o
   ON o.production_order_id=q.production_order_id AND o.source_id=q.source_id
   WHERE q.production_order_id=$1 AND q.assembly IS NOT NULL`,[id]);
  // Print/embroidery use the development approval. A bulk special step can
  // have its own approval or adopt an exact earlier one via the instruction.
  // Resolve the document's current approved decisions before reading any names.
  if(rows.length===1&&rows[0]?.assembly){
   const {required,confirmed}=await approvedSecondaryCraftRows(db,rows[0],false);
   if(confirmed.size){
    const {rows:names}=await db.query<{decision_id:string;supplier_id:string;supplier_name:string}>(`SELECT d.decision_id,r.supplier_id,s.supplier_name
     FROM digital_secondary_craft_quote_decisions d JOIN digital_secondary_craft_quote_revisions r USING(quote_id,row_id,revision)
     JOIN supplier_catalog_versions s ON s.supplier_id=r.supplier_id AND s.version=r.supplier_version
     WHERE d.decision_id=ANY($1::uuid[]) AND d.decision='approved'`,[[...confirmed.values()].map(c=>c.decisionId)]);
    const approved=new Map(names.map(r=>[r.decision_id,r]));
    for(const row of required){
     const decision=confirmed.get(row.rowId),supplier=decision&&approved.get(decision.decisionId);
     if(supplier)add(row.name,supplier.supplier_id,supplier.supplier_name);
    }
   }
  }
 }
 return [...factories.values()];
}

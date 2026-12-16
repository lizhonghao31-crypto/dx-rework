import type {PoolClient} from 'pg';

type ReworkSource={
  source_craft_qc_check_id?:string|null;
  craft_rework_execution?:'factory'|'internal'|null;
  processing_factory_supplier_id:string|null;
};

// The original QC return fixes the supplier, enforced by the existing rework
// source constraint. Never derive this exception from an editable request.
export function originalCraftSupplierId(row:ReworkSource){
  return row.source_craft_qc_check_id&&row.craft_rework_execution==='factory'
    ?row.processing_factory_supplier_id:null;
}

export async function activeReworkFactory(client:PoolClient,supplierId:string|null,originalId:string|null){
  const result=await client.query<{supplier_id:string;version:number}>(`SELECT supplier_id,version
    FROM current_supplier_catalog WHERE supplier_id=$1 AND active=true
      AND (supplier_type='factory' OR (supplier_type='embroidery_washing' AND supplier_id=$2))
      AND ($2::uuid IS NULL OR supplier_id=$2)`,[supplierId,originalId]);
  return result.rows[0];
}

import type {Pool,PoolClient} from 'pg';

type Queryable=Pick<Pool|PoolClient,'query'>;
type SupplierRow={supplier_id:string;supplier_code:string;supplier_name:string};
const option=(row:SupplierRow)=>({supplierId:row.supplier_id,code:row.supplier_code,name:row.supplier_name});
const eligibleFactory=`SELECT supplier_id,supplier_code,supplier_name,version
 FROM current_supplier_catalog WHERE supplier_type='embroidery_washing' AND active=true`;

/** Call only after authorizing access to the exact assigned craft. */
export async function readSecondaryCraftSupplierOptions(db:Queryable,search:string){
 const {rows}=await db.query<SupplierRow>(eligibleFactory+` AND
  ($1='' OR strpos(lower(supplier_code||' '||supplier_name),lower($1))>0)
  ORDER BY (lower(supplier_code)=lower($1)) DESC,supplier_name,supplier_code,supplier_id LIMIT 20`,[search.trim()]);
 return rows.map(option);
}

// A saved value may be outside the first 20 matches. Check it by ID, not by page.
export async function currentCraftSupplier(db:Queryable,id:string,version:number|null){
 const result=await db.query(eligibleFactory+' AND supplier_id=$1 AND version=$2',[id,version]);
 return Boolean(result.rowCount);
}

/** New drafts, submissions and approvals must all use the dedicated catalog type. */
export async function lockSecondaryCraftSupplier(db:Queryable,id:string){
 const item=await db.query(`SELECT 1 FROM supplier_catalog_items
  WHERE supplier_id=$1 AND supplier_type='embroidery_washing' FOR SHARE`,[id]);
 if(!item.rowCount)return null;
 const {rows:[row]}=await db.query<SupplierRow&{version:number}>(eligibleFactory+' AND supplier_id=$1',[id]);
 return row?{...option(row),version:row.version}:null;
}

/** Only an already approved revision can retain the former processing factory.
 * Revalidate the exact supplier and version even for inherited approvals. */
export async function validApprovedCraftSupplier(db:Queryable,row:{
 decision:string|null; supplier_id:string|null; supplier_version:number|null;
},lock:boolean){
 if(row.decision!=='approved')return false;
 if(!row.supplier_id)return true;
 if(lock)await db.query('SELECT 1 FROM supplier_catalog_items WHERE supplier_id=$1 FOR SHARE',[row.supplier_id]);
 const result=await db.query(`SELECT 1 FROM current_supplier_catalog
  WHERE supplier_id=$1 AND version=$2 AND active=true AND supplier_type IN ('embroidery_washing','factory')`,
 [row.supplier_id,row.supplier_version]);
 return Boolean(result.rowCount);
}

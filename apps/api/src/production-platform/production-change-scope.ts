import type {PoolClient} from "pg";
import type {ProductionLine} from "@dx-rework/contracts/digital-development";
import {ApplicationError} from "../platform/errors.js";
type DB=Pick<PoolClient,"query">;
export async function productionLines(db:DB,orderId:string|null){
 if(!orderId)return [];
 return (await db.query<ProductionLine>(`SELECT l.line_id AS "lineId",coalesce(l.po_number,'') AS "poNumber",l.color,
   (SELECT sum(s.quantity)::int FROM digital_production_po_sizes s WHERE s.line_id=l.line_id) AS quantity
   FROM digital_production_po_lines l WHERE l.production_order_id=$1 ORDER BY l.position`,[orderId])).rows;
}
// Scope originates in the immutable designer audit, never in a price or instruction editor.
export async function productionMaterialScopes(db:DB,sourceId:string,orderId:string|null){
 const scopes:Record<string,string[]>={};
 if(!orderId||!(await db.query("SELECT to_regclass('digital_development_amendments') AS r")).rows[0].r)return scopes;
 const rows=await db.query(`SELECT x->>'materialId' id,x->'lineIds' ids FROM digital_development_amendments a,
 lateral jsonb_array_elements(a.changes) x WHERE source_id=$1 AND x->>'field'='productionMaterial' AND x ? 'lineIds'
 ORDER BY document_version`,[sourceId]);
 for(const row of rows.rows)if(row.ids?.length)scopes[row.id]=row.ids;
 return scopes;
}
export function productionScope(lines:ProductionLine[],ids:string[]|undefined){
 if(!ids?.length)return {};
 const selected=lines.filter(l=>ids.includes(l.lineId)),total=lines.reduce((n,l)=>n+l.quantity,0);
 if(ids.length!==selected.length||!Number.isSafeInteger(total)||lines.some(l=>!Number.isSafeInteger(l.quantity)||l.quantity<=0))
   throw new ApplicationError('DEVELOPMENT_CONFLICT','PO 或件数有变动，请核对生产范围后再办理',409);
 return {productionScope:{lines:selected,total}};
}

// A designer amendment identifies exact PO lines. On the original cost sheet
// a garment colour can identify a line only when it is unique.
export function materialLineScope(lines:readonly {lineId:string;color:string}[],explicit:string[]|undefined,color?:string){
 if(explicit||!color||lines.length<2)return explicit;
 const matched=lines.filter(l=>l.color===color);
 return matched.length===1?[matched[0]!.lineId]:undefined;
}

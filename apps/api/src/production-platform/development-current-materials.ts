import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {developmentDocumentRow} from './development-round-repository.js';
import {workbenchPreorderPublication} from './development-source-lifecycle.js';

type DB=Parameters<typeof developmentDocumentRow>[0];

// After a formal order change its version contains the effective fabric list,
// including any converted preorder fabric. Earlier versions keep the split.
export async function effectiveMaterialDocument(db:DB,sourceId:string,version:number,document:DevelopmentDocument,
 publication:Awaited<ReturnType<typeof workbenchPreorderPublication>>){
 if(!publication?.converted||!publication.document)return document;
 if((await db.query("SELECT to_regclass('digital_development_amendments') AS r")).rows[0].r&&
    (await db.query("SELECT 1 FROM digital_development_amendments WHERE source_id=$1 AND document_version<=$2 AND changes->0->>'field'='productionMaterial' LIMIT 1",[sourceId,version])).rowCount)return document;
 return convertedPreorderMaterials(document,publication);
}

/** Conversion changes current procurement, not the technical document or historical snapshots. */
export function convertedPreorderMaterials(document:DevelopmentDocument,publication:Awaited<ReturnType<typeof workbenchPreorderPublication>>):DevelopmentDocument{
 if(!publication?.converted||!publication.document)return document;
 return {...document,materials:[
  ...publication.document.materials.filter(material=>material.category!=='辅料'),
  ...document.materials.filter(material=>material.category==='辅料'),
 ]};
}

export async function currentDevelopmentMaterialRow(db:DB,sourceId:string,round?:number){
 const row=await developmentDocumentRow(db,sourceId,round);
 if(!row)return row;
 const publication=await workbenchPreorderPublication(db,sourceId);
 if(!publication?.converted||!publication.document)return row;
 return {...row,convertedPreorder:true as const,document:{
  ...await effectiveMaterialDocument(db,sourceId,row.version,row.document,publication),
  customerOrderDraft:publication.document.customerOrderDraft,
 }};
}

/** The batched workbenches use this same split without reading documents row by
 * row. References are internal SQL aliases, never request input. */
export function currentDevelopmentMaterialsSql(technical:string,conversion:string){
 return `CASE WHEN ${conversion} IS NULL OR ${conversion.slice(0,-9)}.updated_materials THEN (${technical})->'materials'
  ELSE coalesce((SELECT jsonb_agg(material ORDER BY pos) FROM jsonb_array_elements((${conversion})->'materials') WITH ORDINALITY AS rows(material,pos)
    WHERE material->>'category'<>'辅料'),'[]'::jsonb)
   ||coalesce((SELECT jsonb_agg(material ORDER BY pos) FROM jsonb_array_elements((${technical})->'materials') WITH ORDINALITY AS rows(material,pos)
    WHERE material->>'category'='辅料'),'[]'::jsonb)
  END`;
}

export async function convertedPreorderJoinSql(db:DB,sourceRef:string,alias:string){
 const available=Boolean((await db.query("SELECT to_regclass('digital_development_preorder_publications') AS relation")).rows[0]?.relation);
 const amended=available&&(await db.query("SELECT to_regclass('digital_development_amendments') AS r")).rows[0].r;
 const updated=amended?`EXISTS(SELECT 1 FROM digital_development_amendments ch WHERE ch.source_id=p.source_id AND ch.changes->0->>'field'='productionMaterial')`:'false';
 return available?`LEFT JOIN LATERAL (SELECT p.document,${updated} AS updated_materials FROM digital_development_preorder_publications p
  JOIN audit_events a ON a.id=p.event_id AND a.action='digital_development_preorder_converted' WHERE p.source_id=${sourceRef}) ${alias} ON true`
  :`LEFT JOIN LATERAL (SELECT NULL::jsonb AS document,false AS updated_materials) ${alias} ON true`;
}

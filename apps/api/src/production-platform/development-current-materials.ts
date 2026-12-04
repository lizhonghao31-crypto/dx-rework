import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {developmentDocumentRow} from './development-round-repository.js';
import {workbenchPreorderPublication} from './development-source-lifecycle.js';

type DB=Parameters<typeof developmentDocumentRow>[0];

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
  ...convertedPreorderMaterials(row.document,publication),
  customerOrderDraft:publication.document.customerOrderDraft,
 }};
}

/** The batched workbenches use this same split without reading documents row by
 * row. References are internal SQL aliases, never request input. */
export function currentDevelopmentMaterialsSql(technical:string,conversion:string){
 return `CASE WHEN ${conversion} IS NULL THEN (${technical})->'materials'
  ELSE coalesce((SELECT jsonb_agg(material ORDER BY pos) FROM jsonb_array_elements((${conversion})->'materials') WITH ORDINALITY AS rows(material,pos)
    WHERE material->>'category'<>'辅料'),'[]'::jsonb)
   ||coalesce((SELECT jsonb_agg(material ORDER BY pos) FROM jsonb_array_elements((${technical})->'materials') WITH ORDINALITY AS rows(material,pos)
    WHERE material->>'category'='辅料'),'[]'::jsonb)
  END`;
}

export async function convertedPreorderJoinSql(db:DB,sourceRef:string,alias:string){
 const available=Boolean((await db.query("SELECT to_regclass('digital_development_preorder_publications') AS relation")).rows[0]?.relation);
 return available?`LEFT JOIN LATERAL (SELECT p.document FROM digital_development_preorder_publications p
  JOIN audit_events a ON a.id=p.event_id AND a.action='digital_development_preorder_converted' WHERE p.source_id=${sourceRef}) ${alias} ON true`
  :`LEFT JOIN LATERAL (SELECT NULL::jsonb AS document) ${alias} ON true`;
}

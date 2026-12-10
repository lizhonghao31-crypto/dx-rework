import type {PoolClient} from "pg";
import {TechnicalSizeTableSchema} from "@dx-rework/contracts/first-development-paper";
import {C2NativeTechnicalReview} from "./c2-native-technical-review.js";
import {C2NativeWarehouseFabric} from "./c2-native-warehouse-fabric.js";
import {formalHash} from "./formal-order-time.js";

type Order={production_order_id:string;source_id:string;source_round:number;source_version:number;customer_code:string;creation_event_id:string};
export async function nativePreparationAdoption(db:Pick<PoolClient,"query">,order:Omit<Order,"customer_code">){
 return (await db.query<{adoption_id:string}>(`SELECT a.adoption_id FROM digital_preparation_rule_adoptions a
   WHERE a.resource_kind='order' AND a.resource_id=$1 AND a.creation_event_id=$2
    AND a.rule_version='production-readiness-20261101' AND a.revision=1`,[order.production_order_id,order.creation_event_id])).rows[0]??null;
}
export async function nativeInstructionReadiness(db:Pick<PoolClient,"query">,order:Order,technical:{instructionBasis:typeof C2NativeTechnicalReview.effectiveInstructionBasis},
 adoption:{adoption_id:string},fabric:Awaited<ReturnType<typeof C2NativeWarehouseFabric.instructionBasis>>){
 const current=await technical.instructionBasis(db,order.source_id,order.source_round,order.source_version,order.customer_code);
 const effective=current?.state==="effective"?current:null;
 const row=effective?(await db.query<{table:unknown}>(`SELECT body->'baseSizeTable' AS "table"
   FROM digital_development_artifact_versions WHERE artifact_set_id=$1 AND version=$2 AND source_id=$3
    AND round_number=$4 AND document_version=$5 AND status='published'`,[effective.artifact.id,effective.artifact.version,order.source_id,
    order.source_round,order.source_version])).rows[0]:null;
 const table=TechnicalSizeTableSchema.safeParse(row?.table);
 const finalReasons:string[]=[];
 if(!effective||!table.success)finalReasons.push("本轮尾查、客户最终认可及有效技术尺寸复核未齐");
 if(fabric.reason)finalReasons.push(fabric.reason);
 const technicalRevision=effective&&table.success?formalHash(effective):null;
 const basis=effective&&technicalRevision&&fabric.usable?{
   adoptionId:adoption.adoption_id,sourceId:order.source_id,sourceRound:order.source_round,sourceVersion:order.source_version,
   tailFactId:effective.tailFactId,comment:effective.finalComment,review:effective.review,artifact:effective.artifact,fabric:fabric.usable,
 }:null;
 return {revision:formalHash([order.production_order_id,order.source_id,order.source_round,order.source_version,
   adoption.adoption_id,technicalRevision,fabric.revision,fabric.report,fabric.reason]),finalReasons,technicalRevision,
   technicalSizeTable:table.success&&technicalRevision?table.data:null,basis};
}


// Later work reads the same effective evidence as publication, independently
// of admitting new releases. Repository callers still enforce task/scope.
export async function readNativeInstructionReadiness(db:Pick<PoolClient,"query">,order:Omit<Order,"customer_code">){
 const row=(await db.query<{customer_code:string}>("SELECT customer_code FROM digital_production_orders WHERE production_order_id=$1 AND creation_event_id=$2",[order.production_order_id,order.creation_event_id])).rows[0];
 const adoption=await nativePreparationAdoption(db,order);
 if(!row||!adoption)return {finalReasons:["本单没有有效采用的产前依据"], technicalRevision:null,revision:null,publicationBasis:null};
 const fabric=await C2NativeWarehouseFabric.instructionBasis(db,order);
 const ready=await nativeInstructionReadiness(db,{...order,customer_code:row.customer_code},
  {instructionBasis:C2NativeTechnicalReview.effectiveInstructionBasis},adoption,fabric);
 return {...ready,publicationBasis:ready.basis};
}

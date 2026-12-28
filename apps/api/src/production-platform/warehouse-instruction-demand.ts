import {UnitBasisSchema,materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import {createHash} from 'node:crypto';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {TechnicalArtifact} from '@dx-rework/contracts/digital-development-technical';
import type {DigitalOrder} from '@dx-rework/contracts/digital-production';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {z} from 'zod';
import {colourScopeFingerprint,preparationHash,preparationInvestmentScope,type PreparationDB} from './preparation-material-repository.js';
import {warehouseAdoptedDemand} from './warehouse-adopted-demand.js';
import type {WarehouseReceiptBasis} from './warehouse-material-balance.js';

/** Stable original reference for a new sourced instruction row. Existing
 * random row IDs are not retroactively recognized or rewritten. */
export function sourcedInstructionMaterialId(orderId:string,sourceId:string,materialId:string){
 const digits=createHash('sha256').update(JSON.stringify(['warehouse/instruction-material/v1',orderId,sourceId,materialId])).digest('hex');
 return `${digits.slice(0,8)}-${digits.slice(8,12)}-8${digits.slice(13,16)}-8${digits.slice(17,20)}-${digits.slice(20,32)}`;
}

const scopeLines=(lines:DigitalOrder['lines'])=>lines.map(line=>({lineId:line.lineId,pieces:line.sizes.reduce((sum,size)=>sum+size.quantity,0)}));
const uniqueByMaterial=(rows:readonly DevelopmentMaterial[],id:string)=>rows.filter(row=>row.materialId===id);
const demandSchema=z.object({sourceId:z.uuid(),lines:z.array(z.object({lineId:z.uuid(),pieces:z.number().int().positive()})),tracked:z.array(z.uuid()),
 rows:z.array(z.object({instructionMaterialId:z.uuid(),sourceMaterialId:z.uuid(),supplierId:z.uuid().nullable(),fingerprint:z.string(),lineIds:z.array(z.uuid()).nonempty().optional(),unit:z.string(),unitBasis:UnitBasisSchema.optional(),perPiece:z.string()}))});

// Reprint using the scope frozen at publication. An unscoped legacy row
// keeps its original meaning, even if the current order has since changed.
const fabricScopeSchema=z.object({sourceId:z.uuid(),lineIds:z.record(z.string(),z.array(z.uuid()).nonempty())});
export function frozenFabricLines(sourceId:string,scope:unknown,demand:unknown):Record<string,string[]>{
 const frozen=fabricScopeSchema.safeParse(scope);
 if(frozen.success)return frozen.data.sourceId===sourceId?frozen.data.lineIds:{};
 const parsed=demandSchema.safeParse(demand);
 if(!parsed.success||parsed.data.sourceId!==sourceId)return {};
 return Object.fromEntries(parsed.data.rows.flatMap(r=>r.lineIds?.length?[[r.instructionMaterialId,r.lineIds] as const]:[]));
}

export async function publishedFabricLines(db:PreparationDB,orderId:string,sourceId:string,version:number){
 const {rows}=await db.query(`SELECT basis_json->'fabricScope' AS scope,basis_json->'warehouseDemand' AS demand
  FROM digital_instruction_preparation_bases WHERE production_order_id=$1 AND instruction_version=$2`,[orderId,version]);
 return frozenFabricLines(sourceId,rows[0]?.scope,rows[0]?.demand);
}

function originalMaterialCopyMatches(document:InstructionDocument,inherited:InstructionDocument,id:string,accessory:boolean,material:DevelopmentMaterial,order:DigitalOrder){
 const rows=accessory?document.accessories:document.fabrics,seed=accessory?inherited.accessories:inherited.fabrics;
 const exact=rows.filter(row=>row.id===id),original=seed.filter(row=>row.id===id);
 // PostgreSQL JSON key ordering need not match a fresh TypeScript object.
 const canonical=(value:typeof exact[number])=>('colors' in value?
  [value.name,value.part,Object.entries(value.colors).sort(([a],[b])=>a.localeCompare(b))]:
  // Sewing and packing are presentation groups on the same stable accessory.
  [value.name,value.part,value.garmentColors,value.materialColor,value.category,value.specification,value.consumption]);
 if(exact.length!==1||original.length!==1)return false;
 const saved=JSON.stringify(canonical(exact[0]!)),current=original[0]!;
 if(saved===JSON.stringify(canonical(current)))return true;
 // Before the factory editor, a whole-order row used the original label
 // and the distinct order colors in PO order. Match that entire projection,
 // never a subset, a fuzzy color or a different material/consumption.
 const legacy='colors' in current
  ?{...current,part:material.label,colors:Object.fromEntries(order.lines.map(line=>[line.lineId,material.color]))}
  :{...current,part:material.label,garmentColors:[...new Set(order.lines.map(line=>line.color))].join('、')};
 return saved===JSON.stringify(canonical(legacy));
}

/** Called inside the existing instruction publish transaction. Capture only
 * demand with a stable identity and exact technical evidence.
 * PO-specific materials without an explicit allocation remain unknown. */
export function captureWarehouseInstructionDemand({order,round,document,inherited,materials,artifact,adoptedTarget,preorderReferences={},scopes={},previousTracked=[]}:{
 order:DigitalOrder;round:number;document:InstructionDocument;inherited:InstructionDocument;
 preorderReferences?:Readonly<Record<string,string>>;
 materials:readonly DevelopmentMaterial[];artifact:TechnicalArtifact;scopes?:Record<string,string[]>;adoptedTarget?:{sourceId:string;round:number};previousTracked?:readonly string[];
}){
 if(!order.sourceId)return null;
 const lines=scopeLines(order.lines);
 if(!lines.length||lines.some(line=>!Number.isSafeInteger(line.pieces)||line.pieces<=0)||new Set(lines.map(line=>line.lineId)).size!==lines.length)return null;
 const present=new Set([...document.fabrics,...document.accessories].map(row=>row.id));
 // A source-linked row that has changed no longer has an exact demand,
 // but also must not fall back to the old unbounded detached-material form.
 const tracked=[...new Set([...previousTracked,...materials.map(material=>sourcedInstructionMaterialId(order.productionOrderId,order.sourceId!,material.materialId))])]
  .filter(id=>present.has(id));
 if(!tracked.length)return null;
 const direct=artifact.sourceId===order.sourceId&&artifact.roundNumber===round;
 const inheritedArtifact=artifact.inheritedFrom&&adoptedTarget?.sourceId===order.sourceId&&adoptedTarget?.round===round;
 if(!(direct||inheritedArtifact)||artifact.scopeRef!=='整款'||artifact.status!=='published')return {sourceId:order.sourceId,lines,tracked,rows:[]};
 const rows=preparationInvestmentScope(materials).rows.flatMap(row=>{
  const matches=uniqueByMaterial(materials,row[0]);
  const lineIds=scopes[row[0]];
  if(matches.length!==1||(!lineIds&&matches[0]!.garmentColor?.trim()))return [];
  if(lineIds&&(!lineIds.length||new Set(lineIds).size!==lineIds.length||lineIds.some(id=>!lines.some(l=>l.lineId===id))))return [];
  const material=matches[0]!;
  const use=material.category==='辅料'&&material.designerUsage
   ?[{unit:material.unitBasis?.usage??material.quantityUnit,consumption:material.designerUsage}]
   :artifact.body.consumptionRows.filter(item=>item.materialId===row[0]);
  if(use.length!==1||!use[0]!.unit||Number(use[0]!.consumption)<=0)return [];
  const instructionMaterialId=sourcedInstructionMaterialId(order.productionOrderId,order.sourceId!,row[0]);
  const linked=inherited.accessories.find(accessory=>accessory.id===instructionMaterialId);
  if(linked?.patternRevision!==undefined&&(linked.patternRevision!==`${artifact.artifactSetId}:${artifact.version}`||linked.consumption!==use[0]!.consumption))return [];
  if(!originalMaterialCopyMatches(document,inherited,instructionMaterialId,row[1]==='辅料',matches[0]!,order))return [];
  return [{instructionMaterialId,sourceMaterialId:row[0],supplierId:matches[0]!.supplierReference?.supplierId??null,
   fingerprint:preorderReferences[row[0]]??preparationHash(row),...(lineIds?{lineIds}:{}),...(matches[0]!.unitBasis?{unitBasis:matches[0]!.unitBasis}:{}),unit:use[0]!.unit,perPiece:use[0]!.consumption}];
 });
 return {sourceId:order.sourceId,lines,tracked,rows};
}

export type ActiveWarehouseInstructionDemand={version:number;reviewed?:{sourceVersion:number;round:number;receipt:boolean};demand:z.infer<typeof demandSchema>};

/** The caller supplies the already authorized order IDs. Reads only original
 * published rows, never falls forward to newer technical or draft versions. */
export async function readWarehouseInstructionDemands(db:PreparationDB,orderIds:readonly string[]){
 const result=new Map<string,ActiveWarehouseInstructionDemand>();
 if(!orderIds.length)return result;
 const {rows}=await db.query<{order_id:string;version:number;demand:unknown}>(`SELECT d.production_order_id AS order_id,d.published_version AS version,b.basis_json->'warehouseDemand' AS demand
  FROM digital_instruction_documents d
  JOIN digital_instruction_preparation_bases b ON b.production_order_id=d.production_order_id AND b.instruction_version=d.published_version
  JOIN digital_production_orders o ON o.production_order_id=d.production_order_id
  WHERE d.production_order_id=ANY($1::uuid[]) AND o.source_id::text=b.basis_json->'warehouseDemand'->>'sourceId'`,[orderIds]);
 for(const row of rows){const parsed=demandSchema.safeParse(row.demand);if(parsed.success)result.set(row.order_id,{version:row.version,demand:parsed.data});}
 return result;
}

export function demandForWarehouseReceipt(active:ActiveWarehouseInstructionDemand|undefined,basis:WarehouseReceiptBasis,currentLines:readonly {lineId:string;orderQuantity:number}[]){
 if(!active||basis.resource.kind!=='source'||basis.resource.id!==active.demand.sourceId)return null;
 const {version,demand}=active;
 if(currentLines.length!==demand.lines.length||currentLines.some(line=>!demand.lines.some(old=>old.lineId===line.lineId&&old.pieces===line.orderQuantity)))return null;
 const rows=demand.rows.filter(row=>row.sourceMaterialId===basis.materialId&&row.supplierId===basis.supplierId&&
  (row.fingerprint===basis.adoptedRef||colourScopeFingerprint(row.fingerprint,'')===basis.adoptedRef));
 if(rows.length!==1)return null;
 const row=rows[0]!;
 const allowed=row.lineIds;
 const selected=allowed?demand.lines.filter(line=>allowed.includes(line.lineId)):demand.lines;
 // A shared pre-purchase can show the approved subset on receipt. It never
 // authorizes issuing that subset as a whole-order PO allocation.
 if(allowed&&(allowed.length!==selected.length||(!basis.lineId&&!active.reviewed?.receipt&&selected.length!==demand.lines.length)))return null;
 if(row.unitBasis&&(row.unit!==row.unitBasis.usage||basis.unit!==row.unitBasis.purchase))return null;
 const demandInUseUnits=warehouseAdoptedDemand({capturedInstructionVersion:version,activeInstructionVersion:version,instructionMaterialId:row.instructionMaterialId,
  boundInstructionMaterialId:row.instructionMaterialId,sourceMaterialId:row.sourceMaterialId,artifactMaterialId:row.sourceMaterialId,
  adoptedLines:selected,lineId:basis.lineId,unit:row.unitBasis?.usage??basis.unit,perPiece:{unit:row.unit,quantity:row.perPiece}});
 if(!row.unitBasis||!demandInUseUnits)return demandInUseUnits;
 return {unit:basis.unit,quantity:materialRequirement(row.unitBasis,demandInUseUnits.quantity,'1','0').purchase};
}

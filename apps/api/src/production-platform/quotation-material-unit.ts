import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {QuotationMaterialPricingUnit} from '@dx-rework/contracts/digital-quotation';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const correctionSchema=z.object({unit:z.string().trim().min(1).max(100),sourceUnit:z.string().max(100),materialBasis:z.string().regex(/^[0-9a-f]{64}$/),actorId:z.string().uuid(),version:z.number().int().positive(),recordedAt:z.iso.datetime({offset:true})}).strict();

/** Commercial correction follows this physical material, never another row or a
 * later source unit. Scheduling, task assignment and other crafts are unrelated. */
function conversion({unitBasis:u}:DevelopmentMaterial){
 return u?[[u.purchase,u.stock,u.usage,u.stockPerPurchase,u.usagePerStock]]:[];
}
export function quotationMaterialUnitBasis(material:DevelopmentMaterial){
 return digest([material.materialId,material.category,material.name,material.specification,material.width,material.weight,material.composition,material.color,...conversion(material)]);
}
export function quotationMaterialPricingUnit(material:DevelopmentMaterial,raw:QuotationMaterialPricingUnit|undefined){
 if(!raw)return undefined;
 const correction=correctionSchema.parse(raw);
 return correction.materialBasis===quotationMaterialUnitBasis(material)&&correction.sourceUnit===(material.pricingUnit??'')?correction:undefined;
}
function legacyPriceBasis(material:DevelopmentMaterial,unit:string){
 return digest([material.unitPrice??'',unit,material.materialId,material.name,material.specification,material.supplier]);
}
export function quotationMaterialPriceBasis(material:DevelopmentMaterial,unit:string){
 const supplier=material.supplierReference,catalog=material.auxiliaryCatalog;
 return digest([legacyPriceBasis(material,unit),quotationMaterialUnitBasis(material),
  supplier?.supplierId,supplier?.version,catalog?.id,catalog?.version]);
}
// An unchanged document must still read its original price (including a
// legitimate role correction). Only the exact source can vouch for an old hash.
export function effectiveMaterialPriceBasis(material:DevelopmentMaterial,unit:string,
 prior?:{material:DevelopmentMaterial;unit:string;priceBasis:string|undefined}){
 const current=quotationMaterialPriceBasis(material,unit);
 if(!prior||prior.unit!==unit||prior.priceBasis!==legacyPriceBasis(material,unit))return current;
 return quotationMaterialPriceBasis(prior.material,prior.unit)===current?prior.priceBasis:current;
}
export function quotationMaterialConsumptionBasis(material:DevelopmentMaterial,unit:string,commercialFingerprint:string,technicalAssigneeId:string|null){
 return digest([material.materialId,material.name,material.specification,unit,commercialFingerprint,technicalAssigneeId,...conversion(material)]);
}

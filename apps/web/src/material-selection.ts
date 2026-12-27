import {AuxiliaryHistorySchema,type AuxiliaryItem,type MaterialOffer} from '@dx-rework/contracts/auxiliary-catalog';
import type {DevelopmentMaterial,DevelopmentMaterialSupplierOption} from '@dx-rework/contracts/digital-development';
import {catalogRequest} from './auxiliary-catalog-api.js';

export function selectedMaterial(item:AuxiliaryItem,original?:DevelopmentMaterial):Partial<DevelopmentMaterial>{
 const p=item.profile,price=item.referencePricing,offer=p?.offers.find(o=>o.supplierId===p.preferred);
 const unit=p?.units.purchase??price?.unit??'';
 return {name:item.name,specification:item.specification,...(p?.kind==='面料'?{fabricType:p.fabricType}:{auxiliaryKind:item.auxiliaryKind}),
  auxiliaryCatalog:{id:item.id,version:item.version,...(p&&[p.units,...p.offers.map(o=>o.units)].some(u=>u.usage!==u.purchase)?{usageUnit:p.units.usage}:{}),...(price!==undefined?{referencePricing:price}:{})},
  ...(p?{...(p.color?{color:p.color}:{}),...(p.width?{width:p.width}:{}),...(p.weight?{weight:p.weight}:{}),...(p.composition?{composition:p.composition}:{}),unitBasis:p.units,
    ...(p.expense?{expense:p.expense}:{}),...(offer?{supplier:offer.name}:{}),
    ...(offer?{supplierReference:{supplierId:offer.supplierId,version:offer.version}}:{})}:{}),
  ...(unit?{quantityUnit:unit,pricingUnit:unit}:{}),unitPrice:offer?.price??price?.amount??'',
  ...(original?.supplierReference&&!offer?{unitPrice:'',unitBasis:undefined}:{}),
 };
}

export async function supplierOffer(row:DevelopmentMaterial,choice:DevelopmentMaterialSupplierOption):Promise<MaterialOffer|undefined>{
 const ref=row.auxiliaryCatalog;
 if(!ref||row.supplierReference?.supplierId===choice.supplierId&&row.supplierReference.version===choice.version)return;
 const latest=AuxiliaryHistorySchema.parse(await catalogRequest(`/${ref.id}/versions?page=1`)).items[0];
 if(!latest?.active||latest.version!==ref.version)throw new Error('物料已更新或停用，请重新选择物料后换商');
 return latest.profile?.offers.find(o=>o.supplierId===choice.supplierId&&o.version===choice.version);
}

type PackIdentity=Pick<DevelopmentMaterial,'auxiliaryCatalog'|'specification'|'part'|'color'|'supplierReference'|'garmentColor'>;
export function packAdditions<T extends PackIdentity>(current:DevelopmentMaterial[],proposed:T[]){
 // Package rows have no PO limitation. Never overwrite a customised line.
 const overlap=(a:PackIdentity,b:PackIdentity)=>a.auxiliaryCatalog?.id===b.auxiliaryCatalog?.id&&
  a.specification===b.specification&&(a.part??'')===(b.part??'')&&a.color===b.color&&
  a.supplierReference?.supplierId===b.supplierReference?.supplierId&&(a.garmentColor??'')===(b.garmentColor??'');
 return proposed.filter((row,i)=>![...current,...proposed.slice(0,i)].some(old=>overlap(old,row)));
}

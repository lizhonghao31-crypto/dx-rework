import type {MaterialOffer} from '@dx-rework/contracts/auxiliary-catalog';
import {formatBusinessDecimal} from '@dx-rework/contracts/business-display';
import {developmentMaterialLineTotal,type DevelopmentMaterial} from '@dx-rework/contracts/digital-development';

type MaterialPrice = Pick<DevelopmentMaterial,'quantity'|'quantityUnit'|'unitPrice'|'pricingUnit'>;

/** A read-only line total. A suffix is an explicit legacy unit, not a default. */
export function workbenchMaterialAmount(material:MaterialPrice):{exact:string;label:string}|null{
 const exact=developmentMaterialLineTotal(material);
 if(exact===null)return null;
 const rounded=formatBusinessDecimal(exact,1).replaceAll(',','');
 return {exact,label:exact!=='0'&&rounded==='0'?'小于 0.1':rounded};
}

// The catalog describes the accessory. Its reference price can seed a first
// selection, but a previous supplier's order price is not a new supplier quote.
export function supplierChanged(before:DevelopmentMaterial,after:DevelopmentMaterial){
 return before.supplier!==after.supplier||before.supplierReference?.supplierId!==after.supplierReference?.supplierId||
  before.supplierReference?.version!==after.supplierReference?.version;
}
function usageUnit(row:DevelopmentMaterial){
 return row.unitBasis?.usage??row.auxiliaryCatalog?.usageUnit??row.quantityUnit;
}
export function materialAfterSupplierEdit(before:DevelopmentMaterial,patch:Partial<DevelopmentMaterial>,offer?:MaterialOffer){
 const next={...before,...patch};
 if(patch.supplier!==undefined&&patch.supplier!==before.supplier&&!Object.hasOwn(patch,'supplierReference'))delete next.supplierReference;
 if(Object.hasOwn(patch,'auxiliaryCatalog')){
  if(!patch.supplierReference&&patch.supplier==='')delete next.supplierReference;
  if(!patch.unitBasis)delete next.unitBasis;
  delete next.lineTotal;
  if(usageUnit(before)!==usageUnit(next))delete next.designerUsage;
  return next;
 }
 const unitChanged=before.quantityUnit!==next.quantityUnit||before.pricingUnit!==next.pricingUnit&&Boolean(before.pricingUnit);
 const changed=before.name!==next.name||before.specification!==next.specification||before.category!==next.category||before.auxiliaryKind!==next.auxiliaryKind;
 if(supplierChanged(before,next)||unitChanged||changed){
  if(before.unitPrice!==undefined)next.unitPrice='';
  delete next.lineTotal;
  delete next.unitBasis;
  if(changed||unitChanged)delete next.auxiliaryCatalog;
  if(offer){
   next.unitPrice=offer.price;next.unitBasis=offer.units;
   next.pricingUnit=next.quantityUnit=offer.units.purchase;
  }
  if(usageUnit(before)!==usageUnit(next))delete next.designerUsage;
 }

 return next;
}

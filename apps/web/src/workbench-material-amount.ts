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
export function materialAfterSupplierEdit(before:DevelopmentMaterial,patch:Partial<DevelopmentMaterial>){
 const next={...before,...patch};
 if(patch.supplier!==undefined&&patch.supplier!==before.supplier&&!Object.hasOwn(patch,'supplierReference'))delete next.supplierReference;
 if(before.category==='辅料'&&before.unitPrice&&(before.supplierReference||before.supplier.trim())&&
  supplierChanged(before,next)){
  next.unitPrice='';
  delete next.lineTotal;
 }
 return next;
}

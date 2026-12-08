import type {DevelopmentDocument} from '@dx-rework/contracts/first-development-form';

/** Price visibility or a price edit does not change the physical material. */
export function withoutDevelopmentMaterialPrice(material:DevelopmentDocument['materials'][number]){
 const copy={...material};delete copy.unitPrice;delete copy.lineTotal;
 if(copy.auxiliaryCatalog){
  const {id,version}=copy.auxiliaryCatalog;
  copy.auxiliaryCatalog={id,version};
 }
 return copy;
}

/** Technical documents are shared with workers; commercial prices are not. */
export function withoutDevelopmentPrices(document:DevelopmentDocument):DevelopmentDocument{
 const visible={...document,materials:document.materials.map(withoutDevelopmentMaterialPrice)};
 delete visible.customerOrderDraft;
 delete visible.alternateSizeDraft;
 return visible;
}

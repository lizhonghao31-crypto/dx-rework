import {beijingCalendarDate} from "@dx-rework/contracts/first-development-calendar";
import {developmentMaterialLineTotal,developmentMaterialPriceIdentityIssue,developmentAttachmentLimitIssue,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";

const reject=(message:string):never=>{throw new ApplicationError("VALIDATION_ERROR",message,400);};
export function validateDevelopmentAttachmentLimits(document:DevelopmentDocument,basis?:DevelopmentDocument){
 const issue=developmentAttachmentLimitIssue(document.files,basis?.files);
 if(issue)reject(issue);
}
function validateNewMaterialPriceIdentity(document:DevelopmentDocument,basis?:DevelopmentDocument){
 const before=new Map(basis?.materials.map(material=>[material.materialId,material]));
 for(const material of document.materials){
  const issue=developmentMaterialPriceIdentityIssue(material);
  if(!issue)continue;
  const original=before.get(material.materialId);
  if(!original||material.name!==original.name||material.unitPrice!==original.unitPrice||material.pricingUnit!==original.pricingUnit)reject(issue);
 }
}
export function validateDevelopmentMaterialPlan(document:DevelopmentDocument,basis?:DevelopmentDocument){
 const before=new Map(basis?.materials.map(material=>[material.materialId,material]));
 for(const material of document.materials){
  const original=before.get(material.materialId);
  if(material.available!==(original?.available??false))reject('实物到料沿文员原核料记录办理，版单资料不能登记或改写实到');
  if(material.category!=='辅料'&&material.expectedDate!==null&&(material.category!==original?.category||material.expectedDate!==original.expectedDate))reject('预计到料日期只可填在辅料资料，面料沿原跟单流程');
 }
}
/** A submitted total is not authoritative. A missing or incompatible unit is unknown, not zero. */
export function withDevelopmentMaterialLineTotals(document:DevelopmentDocument):DevelopmentDocument{
 return {...document,materials:document.materials.map(row=>{
  const total=document.materialSupplierCatalog?developmentMaterialLineTotal(row):null;
  if(total===null){const inputs={...row};delete inputs.lineTotal;return inputs;}
  return row.lineTotal===total?row:{...row,lineTotal:total};
 })};
}
/** Called only with the original row held by the development command transaction. */
export function developmentDraftForSave(input:DevelopmentDocument,previous:DevelopmentDocument|undefined,createdAt:Date|string,allowNumberedBasics=false):DevelopmentDocument{
 const fixedDate=previous?.orderDate??beijingCalendarDate(new Date(createdAt));
 if(input.orderDate&&input.orderDate!==fixedDate)reject(`开发下单日期固定为${fixedDate}，请重新读取本单；客户下单日期在订单资料中单独填写`);
 if(previous?.workbenchSheet&&!input.workbenchSheet)reject("不能移除已保存的新版版单；请重新读取当前资料");
 if(previous&&!previous.workbenchSheet&&input.workbenchSheet&&!allowNumberedBasics)reject("原草稿须沿用保存时的版单格式");
 if(previous?.documentFormatVersion===2&&(input.documentFormatVersion!==2||!input.sizeQuantities))reject("不能移除已保存的每码制作数量，请重新读取当前资料");
 validateNewMaterialPriceIdentity(input,previous);
 validateDevelopmentAttachmentLimits(input,previous);
 return withDevelopmentMaterialLineTotals({...input,...(previous?.quotationMode?{quotationMode:previous.quotationMode}:{}),documentFormatVersion:2,sizeQuantities:input.sizeQuantities??input.sizes.map(()=>null),orderDate:fixedDate});
}

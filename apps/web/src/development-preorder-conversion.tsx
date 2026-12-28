import {useRef,useState} from 'react';
import {Button} from '@dx-rework/ui';
import {Selector} from '@astryxdesign/core/Selector';
import {hasDevelopmentMaterialPricing,isDevelopmentMaterialPlaceholder,type ConvertDevelopmentPreorder,type DevelopmentDocument,type DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import type {DigitalCustomer} from '@dx-rework/contracts/digital-production';
import {DevelopmentDocumentFields} from './development-document-fields.js';
import {createClientRequestId} from './client-request-id.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';

export function DevelopmentPreorderConversion({sheet,customers,onCancel,onDone}:{
 sheet:DevelopmentSheet&{document:DevelopmentDocument};customers:DigitalCustomer[];onCancel:()=>void;onDone:()=>void;
}){
 const fixed=sheet.customerCode||sheet.document.customerOrderDraft?.order.customerCode||'';
 const [customerCode,setCustomer]=useState(fixed);
 const [materials,setMaterials]=useState(()=>sheet.document.materials.filter(material=>material.category!=='辅料'
  &&(!isDevelopmentMaterialPlaceholder(material)||hasDevelopmentMaterialPricing(material))));
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[uncertain,setUncertain]=useState(false);
 const writing=useRef(false),measurements=useRef<string[]>([]),uploads=useRef(new Map<string,string>());
 const pending=useRef<{key:string;input:ConvertDevelopmentPreorder}|null>(null);
 const retained=useRef(new Set(materials.map(material=>material.materialId)));
 const submit=async()=>{
  if(writing.current)return;
  writing.current=true;setBusy(true);setError('');
  const action=pending.current??{key:createClientRequestId(),input:{customerCode,materials,expectedRound:sheet.roundNumber??1,expectedVersion:sheet.version}};
  pending.current=action;
  try{
   await digitalRequest(`sources/${sheet.sourceId}/development/convert-to-preorder`,'POST',action.input,action.key);
   onDone();
  }catch(reason){
   const unknown=reason instanceof DigitalRequestError&&reason.resultUnknown;
   if(!unknown)pending.current=null;
   setUncertain(unknown);
   setError(reason instanceof Error?reason.message:'未能核对本次转换，请重试');
  }finally{writing.current=false;setBusy(false);}
 };
 return <section className="designer-preorder-conversion" aria-label="先投料，转预下单">
  <h3>先投料，转预下单</h3>
  <p>保留这次要投的面料。确认后沿用本单编号和开发进度，由原跟单接续投料。</p>
  {!fixed&&<Selector label="客户" isRequired value={customerCode} isDisabled={busy||uncertain}
   options={customers.map(customer=>({value:customer.code,label:customer.name}))} onChange={setCustomer}/>}
  {error&&<p role="alert">{error}</p>}
  {uncertain&&<p role="status">结果待核，请用同一笔操作继续核对。</p>}
  <DevelopmentDocumentFields document={{...sheet.document,materials}} edit={patch=>{if(patch.materials)setMaterials(patch.materials);}}
   readonly={false} busy={busy||uncertain} writing={writing} quantityInput="" setQuantityInput={()=>{}}
   sizeQuantityInputs={[]} setSizeQuantityInputs={()=>{}} measurementIds={measurements} successfulUploads={uploads}
   imageUrl={()=>''} upload={async()=>{}} fileKind="款图" setFileKind={()=>{}} issue={()=>undefined}
   investmentOnly={{existingIds:retained.current,locked:!!sheet.costLocked}} creationView="preorder" showPreorderFabricWidth materialSupplierCatalog/>
  <div className="development-actions">
   <Button variant="primary" disabled={busy||!customerCode||!materials.length} onClick={()=>void submit()}>{uncertain?'核对本次转换':'确认转预下单'}</Button>
   <Button disabled={busy||uncertain} onClick={onCancel}>取消</Button>
  </div>
 </section>;
}

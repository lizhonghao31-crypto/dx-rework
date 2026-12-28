import {FabricTypeField} from './fabric-type-field.js';
import {createWebUrls} from '../url-contract.js';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Button as AstryxButton} from '@astryxdesign/core/Button';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Selector} from '@astryxdesign/core/Selector';
import {DevelopmentEntryAction,DevelopmentEntryDate,DevelopmentEntryText} from './development-entry-controls.js';
import {DEVELOPMENT_CRAFT_FILE_TYPES,DevelopmentCraftRequirements} from './development-craft-requirements.js';
import {WorkbenchDevelopmentSheetFields} from './workbench-development-sheet-fields.js';
import {DevelopmentCraftReadout,DevelopmentLegacyCraftField,hasDevelopmentCraftFacts,type LegacyCraftPending} from './development-craft-entry.js';
import {DevelopmentRequiredLabel} from './development-required-label.js';
import {IndependentCraftField} from './independent-craft-field.js';
import {AuxiliaryCatalogDialog} from './auxiliary-catalog-dialog.js';
import {DevelopmentMaterialSupplierPicker} from './development-material-supplier-picker.js';
import type {AuxiliaryItem} from '@dx-rework/contracts/auxiliary-catalog';
import {AttachmentIdentity,type AttachmentIdentityData} from './attachment-identity.js';
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@dx-rework/ui";
import { missingMaterialConversion, DEVELOPMENT_AUXILIARY_QUANTITY_UNITS, isDevelopmentAuxiliaryQuantityUnit, DEVELOPMENT_MEASUREMENTS, type DevelopmentDocument, type DevelopmentMaterial, type DevelopmentMaterialSupplierOption, developmentMaterialPriceIdentityIssue, hasDevelopmentMaterialPricing, isDevelopmentMaterialPlaceholder, developmentCraftRequirementOptions, usesDevelopmentMaterialPlanning } from "@dx-rework/contracts/digital-development";
import { washingChoiceLabel } from "./digital-workspace-copy.js";
import { removeDevelopmentSize, moveDevelopmentSize, developmentMakingQuantityError, developmentAttachmentReferences } from "./digital-development-editing.js";
import { createClientRequestId } from "./client-request-id.js";
import { confirmInApp } from "./system-dialog.js";
import {MaterialPacks} from './material-packs.js';
import {packAdditions,selectedMaterial} from './material-selection.js';
import {fabricUnits,type MaterialOffer} from '@dx-rework/contracts/auxiliary-catalog';
import {materialAfterSupplierEdit,workbenchMaterialAmount} from './workbench-material-amount.js';
import { DocumentTableScroll, DocumentField, DocumentSection, DocumentSectionGroup, DocumentAddRow, focusDocumentField } from "./document-editor.js";
type FileKind = DevelopmentDocument["files"][number]["kind"];
type Props = {
 styleProvided?:boolean;
 singleMaterial?:boolean;
 costLocked?:boolean;fixedCraft?:boolean;materialFactsReadonly?:boolean;boardRevision?:boolean;boardMakingFromRows?:boolean;document:DevelopmentDocument;edit:(patch:Partial<DevelopmentDocument>)=>void;readonly:boolean;busy:boolean;
 sizeQuantityInputs:string[];setSizeQuantityInputs:(values:string[])=>void;sectionStart?:number;basicDetailsExternal?:boolean;
 locatingField?:{id:string}|null;
 creationView?:"sheet"|"requirements"|"preorder"|undefined;
 investmentOnly?:{existingIds:ReadonlySet<string>;locked?:boolean};
 showPreorderFabricWidth?:boolean|undefined;
 materialSupplierCatalog?:boolean;customerCode?:string;
 designerInput?:boolean;craftControls?:ReactNode;craftReadOnly?:boolean;legacyRevisionCraft?:{pending:LegacyCraftPending;onPending:(value:LegacyCraftPending)=>void}|undefined;separateCraftBoards?:boolean;
 writing:{current:boolean};quantityInput:string;setQuantityInput:(value:string)=>void;
 measurementIds:{current:string[]};successfulUploads:{current:Map<string,string>};
 imageUrl:(id:string)=>string;upload:(files:File[],kind?:FileKind,stepKey?:string)=>Promise<void>;fileKind:FileKind;setFileKind:(value:FileKind)=>void;
 legacyFileLabels?:boolean;fileIdentity?:((id:string)=>AttachmentIdentityData|undefined)|undefined;metadataPath?:((id:string)=>string|undefined)|undefined;downloadFile?:((id:string)=>string)|undefined;
 issue:(id:string)=>string|undefined;patternSection?:ReactNode;uploadHelp?:string;templateResetKey?:string|number;attachmentPageSize?:number;
};
export const createDevelopmentMaterial = (category: DevelopmentMaterial["category"], label: string): DevelopmentMaterial => ({materialId:createClientRequestId(),category,label,supplier:"",name:"",width:"",weight:"",composition:"",consumption:"",color:"",specification:"",quantity:"",requiredThisRound:true,available:false,expectedDate:null});
const material=createDevelopmentMaterial;
const fileKinds=["款图","局部图","菲林","工艺开发板"] as const;
const originalFileLabels:Record<FileKind,string>={款图:"主款图",局部图:"局部图",菲林:"菲林图",工艺开发板:"工艺开发板"};
const labels = {interlining:"朴号",placketInterlining:"门筒朴",sewingThread:"车缝线",buttonholeThread:"纽门线",stitchDensity:"针距",washingMethod:"洗水方法",ironing:"整烫方法",packaging:"包装方法",formalSizes:"正装尺码",casualSizes:"休闲尺码",mainLabelMethod:"主唛车法",instructions:"制作说明"} as const;
export function DevelopmentDocumentFields({customerCode,styleProvided=false,singleMaterial=false,costLocked=false,fixedCraft=false,materialFactsReadonly=false,boardRevision=false,boardMakingFromRows=false,document,edit,readonly,busy,writing,quantityInput,setQuantityInput,measurementIds,successfulUploads,imageUrl,upload,fileKind:storedFileKind,setFileKind,issue,patternSection,uploadHelp,templateResetKey,attachmentPageSize,fileIdentity,metadataPath,downloadFile,legacyFileLabels=false,sizeQuantityInputs,setSizeQuantityInputs,sectionStart=1,basicDetailsExternal=false,creationView,investmentOnly,showPreorderFabricWidth=false,materialSupplierCatalog=false,designerInput=false,craftControls,craftReadOnly=false,legacyRevisionCraft,separateCraftBoards=false,locatingField}:Props){
  const [materialDialog,setMaterialDialog]=useState(false),[showAllPictures,setShowAllPictures]=useState(false);
  const [largePicture,setLargePicture]=useState<string|null>(null);
  const [requestedFocus,setRequestedFocus]=useState<{id:string}|null>(null);
  const workbench=creationView!=="preorder"&&Boolean(document.workbenchSheet);
  const compact=workbench&&creationView==="sheet";
  const currentInput=Boolean(creationView)||designerInput;
  const fixedCraftFacts=boardRevision||craftReadOnly;
  const legacyRevisionEditor=readonly?undefined:legacyRevisionCraft;
  const fileLabels=!legacyFileLabels&&(currentInput||downloadFile)?{...originalFileLabels,菲林:'二次工艺图',工艺开发板:'二次工艺定位图'}:originalFileLabels;
  const fileKind=storedFileKind;
  const visibleFileKinds=fileKinds;
  const originalDownload=(id:string)=>{
    if(downloadFile)return downloadFile(id);
    const metadata=metadataPath?.(id);
    if(metadata)return createWebUrls(import.meta.env.BASE_URL).apiUrl('digital-production/'+metadata.replace(/\/metadata(?=\?|$)/,'/download'));
    const local=imageUrl(id);return local.startsWith('blob:')?local:undefined;
  };
  const changeCraft=(craft:DevelopmentDocument["craft"],craftSteps?:DevelopmentDocument["craftSteps"])=>{
    const keys=new Set(developmentCraftRequirementOptions({craft,craftSteps,washing:document.washing}).map(step=>step.key));
    edit({craft,craftSteps,...(document.craftRequirements?{craftRequirements:document.craftRequirements.filter(row=>keys.has(row.stepKey))}:{})});
  };
  const changeWashing=(value:string)=>{
    if(value!=='免洗'&&value!=='内洗'&&value!=='外洗')return;
    edit({washing:value,...(value!=='外洗'&&document.craftRequirements?.some(item=>item.stepKey==='外洗')
      ?{craftRequirements:document.craftRequirements.filter(item=>item.stepKey!=='外洗')}:{})});
  };
  const materialPreviewCount=3;
  const locate=(id:string)=>setRequestedFocus({id});
  useEffect(()=>{if(locatingField)setRequestedFocus(locatingField);},[locatingField]);
  useEffect(()=>{
    if(!requestedFocus)return;
    const hidden=compact&&document.materials.slice(materialPreviewCount).some(row=>requestedFocus.id.startsWith(`development-${row.materialId}-`));
    if(hidden&&!materialDialog){setMaterialDialog(true);return;}
    const frame=requestAnimationFrame(()=>{
      focusDocumentField(requestedFocus.id);
      setRequestedFocus(null);
    });
    return()=>cancelAnimationFrame(frame);
  },[requestedFocus,compact,materialDialog,document.materials]);
  const [auxiliaryMaterialId,setAuxiliaryMaterialId]=useState<string|null>(null);
  const [supplierMaterialId,setSupplierMaterialId]=useState<string|null>(null);
  const chooseSupplierFromCatalog=materialSupplierCatalog||document.materialSupplierCatalog===true;
  const sizeIds=useRef(document.sizes.map(()=>createClientRequestId()));
  if(sizeIds.current.length!==document.sizes.length)sizeIds.current=document.sizes.map((_,index)=>sizeIds.current[index]??createClientRequestId());
  const removeSize=async(index:number)=>{
    const filled=Boolean(sizeQuantityInputs[index])||Boolean(document.sizes[index]?.trim())||document.measurements.some(row=>row.values[index]?.trim());
    if(filled&&!await confirmInApp("删除这个尺码列及对应的制作数量和尺寸值？"))return;
    if(!writing.current){sizeIds.current.splice(index,1);setSizeQuantityInputs(sizeQuantityInputs.filter((_,position)=>position!==index));edit(removeDevelopmentSize(document,index));}
  };
  const removeMeasurement=async(index:number)=>{
    const row=document.measurements[index];
    if((row?.name.trim()||row?.values.some(value=>value.trim()))&&!await confirmInApp("删除这个尺寸行及全部数值？"))return;
    if(writing.current)return;
    measurementIds.current=measurementIds.current.filter((_,position)=>position!==index);
    edit({measurements:document.measurements.filter((_,position)=>position!==index)});
  };
  const [previousTemplate,setPreviousTemplate]=useState<{template:DevelopmentDocument["template"];templateConfirmed:DevelopmentDocument["templateConfirmed"];sizeTableInitialized:DevelopmentDocument["sizeTableInitialized"];sizes:string[];measurements:DevelopmentDocument["measurements"];ids:string[];sizeIds:string[];sizeQuantities:DevelopmentDocument["sizeQuantities"];inputs:string[]}|null>(null);
  useEffect(()=>setPreviousTemplate(null),[templateResetKey]);
  const replaceTemplate=async(value:string)=>{
    const template=value as DevelopmentDocument["template"];
    if(template===document.template)return;
    const filled=document.measurements.some(row=>row.values.some(value=>value.trim()));
    if(!await confirmInApp(`切换为${template}尺寸模板将替换当前尺寸项目${filled?"和已填写的尺寸值":""}。取消保留原内容；替换后可撤回。继续？`)||writing.current)return;
    setPreviousTemplate({template:document.template,templateConfirmed:document.templateConfirmed,sizeTableInitialized:document.sizeTableInitialized,sizes:[...document.sizes],measurements:structuredClone(document.measurements),ids:[...measurementIds.current],sizeIds:[...sizeIds.current],sizeQuantities:document.sizeQuantities,inputs:[...sizeQuantityInputs]});
    measurementIds.current=DEVELOPMENT_MEASUREMENTS[template].map(()=>createClientRequestId());
    edit({template,templateConfirmed:true,sizeTableInitialized:true,measurements:DEVELOPMENT_MEASUREMENTS[template].map(name=>({name,values:document.sizes.map(()=>"")}))});
  };
  const undoTemplate=async()=>{
    if(!previousTemplate||!await confirmInApp("恢复替换前的尺码列、每码制作数量和尺寸值？替换后的填写将移除。")||writing.current)return;
    measurementIds.current=previousTemplate.ids;sizeIds.current=previousTemplate.sizeIds;setSizeQuantityInputs(previousTemplate.inputs);
    edit({template:previousTemplate.template,templateConfirmed:previousTemplate.templateConfirmed,sizeTableInitialized:previousTemplate.sizeTableInitialized,sizes:previousTemplate.sizes,...(previousTemplate.sizeQuantities?{sizeQuantities:previousTemplate.sizeQuantities}:{}),measurements:previousTemplate.measurements});setPreviousTemplate(null);
  };
  const changeAvailability=async(index:number,value:boolean)=>{
    const item=document.materials[index];if(!item)return;
    if(value&&item.expectedDate&&!await confirmInApp(`标记已有实物后，预计到料 ${item.expectedDate} 作为原计划保留，当前不再编辑。继续？`))return;
    if(!writing.current)changeMaterial(index,{available:value});
  };
  const fillingMaterialName=useRef<string|null>(null);
  const materialNameFocus=(item:DevelopmentMaterial)=>({
    onFocusCapture:()=>{fillingMaterialName.current=!item.name.trim()&&!item.auxiliaryCatalog?item.materialId:null;},
    onBlurCapture:()=>{if(fillingMaterialName.current===item.materialId)fillingMaterialName.current=null;},
  });
  const changeMaterial=(index:number,patch:Partial<DevelopmentMaterial>,offer?:MaterialOffer)=>edit({materials:document.materials.map((item,i)=>{
    if(i!==index)return item;
    const next=materialAfterSupplierEdit(item,patch,offer);
    const identityFields=["name","specification","auxiliaryKind"] as const;
    const changedIdentity=identityFields.some(key=>Object.hasOwn(patch,key)&&patch[key]!==item[key]);
    if(changedIdentity&&!Object.hasOwn(patch,"auxiliaryCatalog")){
      delete next.auxiliaryCatalog;
      const completingName=Object.hasOwn(patch,"name")&&fillingMaterialName.current===item.materialId;
      if(completingName){
        if(item.unitPrice!==undefined)next.unitPrice=item.unitPrice;
      }else{
        if(item.unitPrice!==undefined)next.unitPrice="";
        if(item.pricingUnit!==undefined)next.pricingUnit=next.quantityUnit??"";
      }
    }
    return next;
  })});
  const supplierField=(item:DevelopmentMaterial,index:number,label:string)=>{
    const id=`development-${item.materialId}-supplier`,error=issue(id);
    return chooseSupplierFromCatalog&&!readonly?<span>
      <DevelopmentEntryAction id={id} type="button" aria-label={label} aria-describedby={error?`${id}-error`:undefined} disabled={busy}
        onClick={()=>setSupplierMaterialId(item.materialId)}>{item.supplier||"选择面辅料供应商"}</DevelopmentEntryAction>
      {item.supplier&&!item.supplierReference&&<small>原供应商名称，尚未绑定目录版本</small>}
      {error&&<small id={`${id}-error`} role="alert">{error}</small>}
    </span>:<DocumentField id={id} label={label} value={item.supplier} column="supplier" readonly={readonly}
      disabled={busy} onValue={value=>changeMaterial(index,{supplier:value})} issue={error}/>;
  };
  const pickSupplier=(selected:DevelopmentMaterialSupplierOption,offer?:MaterialOffer)=>{
    const index=document.materials.findIndex(row=>row.materialId===supplierMaterialId);
    if(index<0||writing.current)return;
    changeMaterial(index,{supplier:selected.name,supplierReference:{supplierId:selected.supplierId,version:selected.version}},offer);
    setSupplierMaterialId(null);
  };
  const chooseAuxiliary=async(selected:AuxiliaryItem)=>{
    const index=document.materials.findIndex(row=>row.materialId===auxiliaryMaterialId),current=document.materials[index];
    if(!current||writing.current)return false;
    const prior=current.auxiliaryCatalog;
    if(prior?.id===selected.id&&prior.version===selected.version)return true;
    const chosen=selectedMaterial(selected,current);
    const nextPrice={amount:chosen.unitPrice,unit:chosen.pricingUnit};
    if(prior||current.unitPrice){
      const showPrice=(amount:string|undefined,unit:string|undefined)=>amount?amount+(unit?` 元 / ${unit}`:" 元"):"未记录";
      const before=showPrice(current.unitPrice,current.pricingUnit);
      const after=showPrice(nextPrice?.amount,nextPrice?.unit);
      if(!await confirmInApp(`采用所选${current.category==='辅料'?'辅料':'面料'}版本？本单 ${before} · ${prior?`目录版本 ${prior.version}`:"无目录版本"} → ${after} · 目录版本 ${selected.version}`,inlineMaterials?{presentation:"astryx"}:{})||writing.current)return false;
    }
    changeMaterial(index,chosen);
    return true;
  };
  const materialPriceFields=(item:DevelopmentMaterial,index:number)=>{
   const issue=readonly?null:developmentMaterialPriceIdentityIssue(item);
   const amount=creationView?workbenchMaterialAmount(item):null;
   return <>
    {([['pricingUnit','计价单位'],['unitPrice','材料单价']] as const).map(([field,label])=><div key={field} className="development-visible-material-label">
      <span>{label}</span>
      {readonly?<DocumentField id={`development-${item.materialId}-${field}`} label={`${item.label}${label}`}
        value={item[field]??''} readonly/>
      :<DevelopmentEntryText id={`development-${item.materialId}-${field}`} label={`${item.label}${label}`}
        value={item[field]??''} isDisabled={busy} maxLength={100} inputMode={field==='unitPrice'?'decimal':'text'}
        onChange={value=>changeMaterial(index,{[field]:value})}/>}
    </div>)}
    {issue&&<small role="status">{issue}</small>}
    {creationView&&<small data-material-total={item.materialId} title={amount?.exact}>总价 {amount?`${amount.label} 元`:document.materialUsageSource&&!item.quantity?'—':'待核'}</small>}
    {missingMaterialConversion(item)&&<small role="alert">{missingMaterialConversion(item)}</small>}
   {item.auxiliaryCatalog?.referencePricing&&<small>目录参考价：{item.auxiliaryCatalog.referencePricing.amount} 元 / {item.auxiliaryCatalog.referencePricing.unit}</small>}
   </>;
  };
  const field=(key:keyof DevelopmentDocument,label:string,maxLength=100,multiline=false)=><label>{label}<DocumentField id={`development-${key}`} label={label} value={String(document[key]??"")} onValue={value=>edit({[key]:value})} readonly={readonly} disabled={busy} maxLength={maxLength} multiline={multiline} issue={issue(`development-${key}`)}/></label>;
  const select=(key:"template"|"unit"|"craft"|"washing",label:string,options:readonly string[],change?:(value:string)=>void)=>{
    const show=(value:string)=>key==="washing"?washingChoiceLabel(value):value;
    const onSelect=(value:string)=>change?change(value):edit({[key]:value});
    const id=`development-${key}`;
    if(creationView&&!readonly)return <Selector id={id} label={label} value={document[key]} size="sm" isDisabled={busy}
      options={options.map(value=>({value,label:show(value)}))} onChange={onSelect}/>;
    return <label>{label}{readonly?<span className="dx-doc-readonly" id={id}>{show(document[key])}</span>
      :<select id={id} aria-label={label} disabled={busy} value={document[key]} onChange={event=>onSelect(event.currentTarget.value)}>
        {options.map(value=><option key={value} value={value}>{show(value)}</option>)}</select>}</label>;
  };
  const flag=(id:string,label:string,value:boolean,onValue:(value:boolean)=>void,locked=readonly,compact=false)=><label className="development-flag">{locked?<span id={id} className="dx-doc-readonly" aria-label={label}>{compact?"":`${label}：`}{value?"有":"无"}</span>:<><input id={id} aria-label={label} type="checkbox" checked={value} disabled={busy} onChange={event=>onValue(event.target.checked)}/>{!compact&&label}</>}</label>;
  const auxiliaryPlanning=currentInput&&!readonly&&usesDevelopmentMaterialPlanning(document);
  const materialPlanFields=(item:DevelopmentMaterial,index:number)=>{
    const dateId=`development-${item.materialId}-expectedDate`,dateLabel=`${item.label} 预计到料日期`;
    const dateError=issue(dateId);
    if(auxiliaryPlanning){
      if(item.category!=="辅料")return <><td>—</td><td>{item.expectedDate?`原登记日期：${item.expectedDate}`:"由跟单跟进"}</td></>;
      const availableLabel=`${item.label} 已有实物（设计填写）`;
      return <>
        <td><Selector label={availableLabel} aria-label={availableLabel} size="sm" isDisabled={busy}
          value={item.designerHasMaterial===undefined?"":item.designerHasMaterial?"yes":"no"}
          options={[{value:"yes",label:"是"},{value:"no",label:"否"}]}
          onChange={value=>{if(value==="yes"||value==="no")changeMaterial(index,{designerHasMaterial:value==="yes"});}}/>
          <small>实际到料由文员核验</small>
        </td>
        <td>{item.designerHasMaterial===false?<DevelopmentEntryDate id={dateId} label={dateLabel} aria-label={dateLabel} isRequired
          value={item.expectedDate??""} isDisabled={busy}
          {...(dateError?{status:{type:"error" as const,message:dateError}}:{})}
          onChange={value=>changeMaterial(index,{expectedDate:value??null})}/>:item.expectedDate?`原预计日期：${item.expectedDate}`:"—"}</td>
      </>;
    }
    return <><td>{flag(`development-${item.materialId}-available`,"已有实物",item.available,value=>void changeAvailability(index,value),readonly||workbench||materialFactsReadonly,true)}</td>
      <td>{(workbench||materialFactsReadonly)&&item.category!=="辅料"?<span>{item.expectedDate?`原登记日期：${item.expectedDate}`:"由跟单跟进"}</span>
        :<DocumentField id={dateId} label={dateLabel} type="date" value={item.expectedDate??""} readonly={readonly} disabled={busy||item.available}
          onValue={value=>changeMaterial(index,{expectedDate:value||null})} issue={dateError}/>}
        {item.available&&item.expectedDate&&<small className="development-plan-retained">保留原计划</small>}</td></>;
  };
  const [activePicture,setActivePicture]=useState<string|null>(null);
  const pictures=document.files.filter(file=>file.kind===fileKind);
  const [picturePage,setPicturePage]=useState(1);
  useEffect(()=>{setPicturePage(1);setActivePicture(null);},[fileKind,templateResetKey]);
  const pageSize=compact&&!showAllPictures?6:attachmentPageSize??Math.max(pictures.length,1),currentPage=Math.min(picturePage,Math.max(1,Math.ceil(pictures.length/pageSize))),visiblePictures=pictures.slice((currentPage-1)*pageSize,currentPage*pageSize);
  const heroPicture=visiblePictures.find(file=>file.attachmentId===activePicture)??visiblePictures[0];
  const selectPicture=(id:string)=>{
    const index=pictures.findIndex(file=>file.attachmentId===id);
    if(index<0)return;
    if(compact&&!showAllPictures&&index>=pageSize)setShowAllPictures(true);
    else setPicturePage(Math.floor(index/pageSize)+1);
    setActivePicture(id);
  };
  const removePicture=async(id:string)=>{
    if(readonly||busy||writing.current)return;
    const {linked,withoutFile}=developmentAttachmentReferences(document,id);
    if(linked&&!await confirmInApp("移除此附件也会解除材料或工艺对它的引用，确定移除？"))return;
    if(writing.current)return;
    for(const [key,attachmentId]of successfulUploads.current)if(attachmentId===id)successfulUploads.current.delete(key);
    const index=pictures.findIndex(file=>file.attachmentId===id);
    const next=pictures[index+1]??pictures[index-1];
    if(next){setActivePicture(next.attachmentId);setPicturePage(Math.floor(Math.min(index,pictures.length-2)/pageSize)+1);}
    else{setActivePicture(null);setPicturePage(1);}
    edit(withoutFile);
  };
  const light=creationView==="preorder",requirements=creationView==="requirements";
  const separateMakingRows=boardMakingFromRows||Boolean(requirements&&document.workbenchSheet);
  const preorderFabricFields=[['name','面料名称'],['specification','规格'],['quantity','数量与单位'],['supplier','供应商']] as const;
  const templateControl=<>{select("template","尺寸模板",["上衣","裤子"],value=>void replaceTemplate(value))}
    {previousTemplate&&!readonly&&<Button type="button" disabled={busy} onClick={()=>void undoTemplate()}>撤回模板替换</Button>}</>;
  const fabricTypeField=(item:DevelopmentMaterial,index:number)=>{
    if(item.category==='辅料')return null;
    if(readonly||investmentOnly?.existingIds.has(item.materialId))return item.fabricType?<span>{item.fabricType}</span>:null;
    const id=`development-${item.materialId}-fabricType`;
    return <FabricTypeField id={id} label={`${item.label||item.category} 面料类型`} disabled={busy} value={item.fabricType}
      error={issue(id)} change={fabricType=>changeMaterial(index,{fabricType})}/>;
  };
  const materialIssueFields=["name","fabricType","width","composition","supplier","specification","expectedDate","sampleAttachmentId","quantity"] as const;
  const commonMaterialFields=[["supplier","供应商"],["quantity","数量"],["quantityUnit","数量单位"]] as const;
  const showMaterialPricing=!readonly&&(workbench||light||document.quotationMode==="automatic_v1")||document.materials.some(item=>item.unitPrice!==undefined);
  const materialColumns=["类型","材料名称 / 规格",...(compact?["供应商","数量 / 单位"]:[]),
    ...(showMaterialPricing?["材料单价 / 单位"]:[]),"用途","已有实物","预计到料","操作"];
  const materialTable=(limit:number,onlyAuxiliary=false)=><section className="development-material-group"><DocumentTableScroll><table className="development-technical-table"><thead><tr>{materialColumns.map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>
              {document.materials.map((item,index)=>({item,index})).filter(({item})=>!onlyAuxiliary||item.category==="辅料").slice(0,limit).map(({item,index})=><Fragment key={item.materialId}><tr data-doc-row><td><span className="development-material-category">{item.category}</span>{fabricTypeField(item,index)}{item.category==="辅料"&&<small>辅料类型：{item.auxiliaryKind??"普通辅料"}</small>}</td><td>{item.category==="辅料"&&<div className="development-auxiliary-selection"><strong>{item.name||"尚未选择辅料"}</strong>{!readonly&&<Button type="button" aria-label={`选择共享辅料 ${index+1}`} disabled={busy} onClick={()=>setAuxiliaryMaterialId(item.materialId)}>搜索或新增共享辅料</Button>}{item.auxiliaryCatalog&&<small>已保存目录版本 {item.auxiliaryCatalog.version} 的资料快照</small>}</div>}<label className="development-visible-material-label" {...materialNameFocus(item)}>品名<DocumentField id={`development-${item.materialId}-name`} label={`${item.category}品名（材料资料）`} value={item.name} column="name" readonly={readonly} disabled={busy} onValue={value=>changeMaterial(index,{name:value})} issue={issue(`development-${item.materialId}-name`)}/></label><label className="development-visible-material-label">规格<DocumentField id={`development-${item.materialId}-specification`} label={`${item.category}规格（${!workbench&&item.category==="主布"?"发布必填":"选填"}）`} value={item.specification} column="specification" readonly={readonly} disabled={busy} onValue={value=>changeMaterial(index,{specification:value})} issue={issue(`development-${item.materialId}-specification`)}/></label></td>
                {compact&&commonMaterialFields.map(([key,label],column)=>column===2?null:<td key={key}>
                  {(column===0?[[key,label] as const]:commonMaterialFields.slice(1)).map(([field,fieldLabel])=><label key={field} className="development-visible-material-label">{fieldLabel}
                    {field==="supplier"?supplierField(item,index,`${item.label} ${fieldLabel}`):
                    <DocumentField id={`development-${item.materialId}-${field}`} label={`${item.label} ${fieldLabel}`}
                      value={item[field]??""} readonly={readonly} disabled={busy} onValue={value=>changeMaterial(index,{[field]:value})}
                      issue={issue(`development-${item.materialId}-${field}`)}/>}
                  </label>)}
                </td>)}
                {showMaterialPricing&&<td>{materialPriceFields(item,index)}</td>}
                <td>{item.category==="辅料"?<Selector label={`${item.name||"辅料"}用途`} value={item.samplePurpose??"车缝"} options={["车缝","吊牌","包装"]} isDisabled={readonly||busy} onChange={value=>changeMaterial(index,{samplePurpose:value as DevelopmentMaterial["samplePurpose"]})}/>:"由文员在核料页确认"}</td>{materialPlanFields(item,index)}
                <td>{!readonly&&<Button type="button" disabled={busy} onClick={async()=>{if(await confirmInApp(`删除${item.label||item.category}？`)&&!writing.current)edit({materials:document.materials.filter(row=>row.materialId!==item.materialId)});}}>删除</Button>}</td></tr><tr className="development-material-detail-row"><td colSpan={compact?materialColumns.length:(showMaterialPricing?8:7)}><details className="development-material-details" open={!compact&&["label","width","weight","composition","color","supplier","consumption","quantity","sampleAttachmentId"].some(key=>Boolean(issue(`development-${item.materialId}-${key}`)))||undefined}><summary>技术详情</summary><div>{(["width","weight","composition","color"] as const).map((key,i)=><label key={key}>{["幅宽","克重","成分",workbench?"物料颜色":"颜色"][i]}<DocumentField id={`development-${item.materialId}-${key}`} label={`${item.label} ${["幅宽","克重","成分","颜色"][i]}`} value={item[key]} readonly={readonly} disabled={busy} onValue={value=>changeMaterial(index,{[key]:value})} issue={issue(`development-${item.materialId}-${key}`)}/></label>)}                {(["label","supplier","consumption","quantity"] as const).map((key,i)=>compact&&(key==="supplier"||key==="quantity")?null:<label key={key}>{(workbench?["材料标记","供应商","单件用量","数量"]:["材料标记（选填）","供应方（选填）","用量（选填）","数量（选填）"])[i]}{key==="supplier"?supplierField(item,index,`${item.label} 供应商`):
      <DocumentField id={`development-${item.materialId}-${key}`} label={`${item.label} ${(workbench?["材料标记","供应商","单件用量","数量"]:["材料标记（选填）","供应方（选填）","用量（选填）","数量（选填）"])[i]}`} value={item[key]} readonly={readonly} disabled={busy} column={key} onValue={value=>changeMaterial(index,{[key]:value})} issue={issue(`development-${item.materialId}-${key}`)}/>}</label>)}
{workbench&&<>
    {([["garmentColor","款式颜色"],["part","部位"],["quantityUnit","数量单位"]] as const).map(([key,label])=>compact&&key==="quantityUnit"?null:<label key={key}>{label}
      <DocumentField id={`development-${item.materialId}-${key}`} label={`${item.label} ${label}`} value={item[key]??""} readonly={readonly}
        disabled={busy} issue={issue(`development-${item.materialId}-${key}`)} onValue={value=>changeMaterial(index,{[key]:value})}/>
    </label>)}
    {(!creationView||readonly)&&<label>贴实样{readonly?item.sampleAttachmentId?<a href={imageUrl(item.sampleAttachmentId)} target="_blank" rel="noreferrer">查看实样</a>:"未登记":
        <select id={`development-${item.materialId}-sampleAttachmentId`} aria-label={`${item.label} 实样图片`} value={item.sampleAttachmentId??""}
          disabled={busy} onChange={event=>changeMaterial(index,{sampleAttachmentId:event.target.value||null})}>
          <option value="">不引用图片</option>{document.files.filter(file=>file.kind==="局部图").map((file,index)=><option key={file.attachmentId} value={file.attachmentId}>
            {fileIdentity?.(file.attachmentId)?.filename??`局部图 ${index+1}`}
          </option>)}
        </select>}
      </label>}
  </>}</div></details></td></tr></Fragment>)}
            </tbody></table></DocumentTableScroll>{!readonly&&<div className="development-actions">{(onlyAuxiliary?["辅料"] as const:["主布","配布","辅料"] as const).map(category=><DocumentAddRow key={category} label={`添加${category}`} disabled={busy||document.materials.length>=100} onClick={()=>{const next=material(category,category);edit({materials:[...document.materials,next]});if(compact)locate(`development-${next.materialId}-name`);else requestAnimationFrame(()=>window.document.getElementById(`development-${next.materialId}-name`)?.focus());}}/> )}</div>}</section>;
  const inlineMaterials=Boolean(creationView||designerInput&&!readonly);
  const materialRows=(onlyAuxiliary=false)=>document.materials.map((item,index)=>({item,index}))
    .filter(({item})=>!onlyAuxiliary||item.category==='辅料');
  const inlineMaterialFields=(onlyAuxiliary=false,onlyFabric=false)=><div className="development-materials-inline" data-select-material={creationView&&!singleMaterial&&!investmentOnly||undefined}>
    <div className="material-entry-actions">
    {!singleMaterial&&!readonly&&!investmentOnly?.locked&&<div className="development-actions">
      {(onlyAuxiliary?['辅料'] as const:onlyFabric?['主布','配布'] as const:['主布','配布','辅料'] as const).map(category=><DevelopmentEntryAction
        key={category} type="button" className="dx-doc-add-row budget-controls" disabled={busy||document.materials.length>=100}
        onClick={()=>{const next=material(category,category);edit({materials:[...document.materials,next]});
        requestAnimationFrame(()=>window.document.getElementById(`development-${next.materialId}-name`)?.focus());}}>{`＋ 添加${category}`}</DevelopmentEntryAction>)}
    </div>}
    {!singleMaterial&&!onlyFabric&&!readonly&&customerCode&&!investmentOnly&&<MaterialPacks key={customerCode} customerCode={customerCode} prepare={rows=>{
      const added=packAdditions(document.materials,rows.map(({item,usage,part})=>({specification:'',color:'',
       ...selectedMaterial(item),designerUsage:usage,part})));
      return {count:added.length,apply:()=>{
       if(added.length+document.materials.length>100||busy)return '未带入，请核对材料数量和保存状态';
       if(added.length)edit({materials:[...document.materials,...added.map(row=>({...material('辅料','辅料'),...row}))]});
       return `新增 ${added.length} 项，保留已有 ${rows.length-added.length} 项`;
      }};
    }}/>}
    </div>
    {materialRows(onlyAuxiliary).filter(({item})=>!onlyFabric||item.category!=='辅料').map(({item,index})=>{
      const auxiliary=item.category==='辅料',label=item.label||item.category;
      const retained=investmentOnly?.existingIds.has(item.materialId);
      const id=(name:string)=>`development-${item.materialId}-${name}`;
      const rawUnit=item.quantityUnit?.trim()||'',unit=auxiliary?rawUnit:rawUnit||'米';
      const amount=workbenchMaterialAmount(item);
      const priceIdentityIssue=readonly||creationView?null:developmentMaterialPriceIdentityIssue(item);
      const input=(key:'name'|'specification'|'quantity'|'width'|'weight'|'composition'|'color'|'garmentColor'|'part'|'consumption'|'label'|'unitPrice',name:string,marker='（选填）')=>{
        const message=issue(id(key));
        const displayName=key==='width'?`${name}（选填）`:name;
        return <DevelopmentEntryText id={id(key)} label={creationView?displayName:`${label} ${displayName}`} aria-label={`${label} ${name}`} visibleLabel
          value={item[key]??''} isDisabled={busy||readonly||Boolean(retained&&key!=='quantity')} isRequired={marker===' *'} maxLength={100}
          {...(key==='quantity'||key==='unitPrice'?{inputMode:'decimal' as const}:{})}
          {...(message?{status:{type:'error' as const,message}}:{})}
          onChange={value=>changeMaterial(index,{[key]:value,...(key==='unitPrice'&&unit&&(!item.pricingUnit||item.pricingUnit===unit)?{pricingUnit:unit}:{}),
           ...((key==='quantity'||key==='unitPrice')&&!auxiliary&&!rawUnit?{quantityUnit:'米'}:{})})}/>;
      };
      return <section key={item.materialId} className="development-material-inline-row" aria-label={`${label} ${index+1}`}>
        <header><h3>{creationView?[label,item.name].filter(Boolean).join(' '):`${item.category} · ${item.name||index+1}`}</h3>
         {creationView&&!singleMaterial&&!investmentOnly&&<small>{auxiliary?'用途 · '+(item.samplePurpose??'车缝'):'单件用量由纸样师填写'}</small>}
         {!singleMaterial&&!readonly&&!investmentOnly?.locked&&<DevelopmentEntryAction type="button" disabled={busy} onClick={async()=>{
          if(await confirmInApp(`删除${item.name||label}？`)&&!writing.current)edit({materials:document.materials.filter(row=>row.materialId!==item.materialId)});
        }}>删除</DevelopmentEntryAction>}</header>
        {!readonly&&!retained&&<div className="development-auxiliary-selection">
          <DevelopmentEntryAction type="button" aria-label={`选择${auxiliary?'辅料':'面料'} ${index+1}`} disabled={busy} onClick={()=>setAuxiliaryMaterialId(item.materialId)}>{auxiliary?'搜索或新增辅料':'搜索或新增面料'}</DevelopmentEntryAction>
          {item.auxiliaryCatalog&&<small>原目录版本 {item.auxiliaryCatalog.version}</small>}
        </div>}
        <div className="development-material-inline-grid">
          <div {...materialNameFocus(item)}>{input('name','品名',' *')}</div>
          {input('specification','规格')}
          {fabricTypeField(item,index)}
          <div><DevelopmentRequiredLabel label="供应商" required={!auxiliary}/>{retained?<span>{item.supplier}</span>:supplierField(item,index,`${label} 供应商`)}</div>
          {creationView&&input('color','材料颜色',' *')}
          {!creationView&&!light&&input('label','材料标记')}
          {document.materialUsageSource==='published_pattern'
           ?!investmentOnly&&input('quantity','数量（样衣）','（选填）')
           :input('quantity',investmentOnly?'投料数量':'数量',creationView||light?' *':'（选填）')}
          <div>{auxiliary?<Selector id={id('quantityUnit')} label={creationView?'单位':`${label} 数量单位`} isRequired={Boolean(creationView)} placeholder="请选择" size="sm" isDisabled={busy||readonly}
            value={rawUnit} options={[...DEVELOPMENT_AUXILIARY_QUANTITY_UNITS,...(rawUnit&&!isDevelopmentAuxiliaryQuantityUnit(rawUnit)?[rawUnit]:[])]}
            onChange={value=>{if(!isDevelopmentAuxiliaryQuantityUnit(value))return;
              changeMaterial(index,{quantityUnit:value,pricingUnit:value});
            }}/> :<Selector id={id('quantityUnit')} label={label+' 计量单位'} value={unit} options={[...fabricUnits]} size="sm" isDisabled={busy||readonly||Boolean(retained)} onChange={value=>changeMaterial(index,{quantityUnit:value,pricingUnit:value})}/>}
            {issue(id('quantityUnit'))&&<small role="alert">{issue(id('quantityUnit'))}</small>}</div>
          <div className="material-order-price">{input('unitPrice',`单价（元${unit?'/'+unit:''}）`,creationView?' *':'（选填）')}
            {creationView&&!singleMaterial&&!investmentOnly&&item.supplierReference&&!item.unitPrice&&!issue(id('unitPrice'))&&
             <small className="material-price-prompt" role="status">请填写此供应商的单价</small>}
            {missingMaterialConversion(item)&&<small role="alert">{missingMaterialConversion(item)}</small>}
            {priceIdentityIssue&&<small role="status">{priceIdentityIssue}</small>}
            {(item.pricingUnit&&unit&&item.pricingUnit!==unit)&&<small role="status">原单位与当前物理单位不同，请核对后明确采用。
              {!readonly&&<DevelopmentEntryAction type="button" disabled={busy} onClick={async()=>{
                if(await confirmInApp(`确认本行数量与价格使用${unit}？不换算原数值。`)&&!writing.current)
                  changeMaterial(index,{quantityUnit:unit,pricingUnit:unit});
              }}>{`确认按${unit}计量`}</DevelopmentEntryAction>}</small>}</div>
          <div className={creationView?"development-create-material-total":undefined}><span>{document.materialUsageSource?'样衣金额':'总价'}</span><output data-material-total={item.materialId} title={amount?.exact}>{amount?`${amount.label} 元`:'待核'}</output></div>
          {creationView&&light&&!auxiliary&&<>{showPreorderFabricWidth&&input('width','幅宽','（选填）')}{input('garmentColor','款式颜色')}</>}
          {(!light||auxiliary)&&<>{!auxiliary&&input('width','幅宽','（选填）')}{!auxiliary&&input('weight','克重')}{!auxiliary&&input('composition','成分',' *')}
            {!creationView&&input('color','物料颜色')}{(!creationView||!auxiliary)&&input('garmentColor','款式颜色')}{input('part','使用部位')}{!creationView&&input('consumption','单件用量')}</>}
          {!light&&!creationView&&<Selector id={id('sampleAttachmentId')} label={`${label} 实样图片`} size="sm" value={item.sampleAttachmentId??''} isDisabled={busy||readonly}
            options={[{value:'',label:'不引用图片'},...document.files.filter(file=>file.kind==='局部图').map((file,ordinal)=>({value:file.attachmentId,
              label:[`局部图 ${ordinal+1}`,fileIdentity?.(file.attachmentId)?.filename].filter(Boolean).join(' · ')}))]}
            onChange={value=>changeMaterial(index,{sampleAttachmentId:value||null})}/>}
          {auxiliary&&<Selector label={`${label} 用途`} value={item.samplePurpose??"车缝"} options={["车缝","吊牌","包装"]} isDisabled={readonly||busy} onChange={value=>changeMaterial(index,{samplePurpose:value as DevelopmentMaterial["samplePurpose"]})}/>}
          {auxiliary&&!readonly&&<label className="material-order-usage">单件用量（{item.unitBasis?.usage||item.auxiliaryCatalog?.usageUnit||unit}）<input aria-label="辅料每件用量" inputMode="decimal" value={item.designerUsage??""} disabled={busy} onChange={event=>changeMaterial(index,{designerUsage:event.target.value||undefined})}/></label>}
          {auxiliary&&!readonly&&auxiliaryPlanning&&<Selector label={`${label} 已有实物（设计填写）`} size="sm" isDisabled={busy}
            value={item.designerHasMaterial===undefined?'':item.designerHasMaterial?'yes':'no'}
            options={[{value:'yes',label:'是'},{value:'no',label:'否'}]} onChange={value=>{if(value==='yes'||value==='no')changeMaterial(index,{designerHasMaterial:value==='yes'});}}/>}
          {auxiliary&&item.designerHasMaterial===false&&<DevelopmentEntryDate id={id('expectedDate')} label={`${label} 预计到料日期`} visibleLabel isRequired
            value={item.expectedDate??''} isDisabled={busy||readonly} onChange={value=>changeMaterial(index,{expectedDate:value??null})}
            {...(issue(id('expectedDate'))?{status:{type:'error' as const,message:issue(id('expectedDate'))!}}:{})}/>}
        </div>
        {!investmentOnly&&(!creationView||item.sampleAttachmentId||item.auxiliaryCatalog?.referencePricing)&&<p>{!creationView&&(auxiliary?'实际到料由文员核验':'面料由跟单跟进，实际核料由文员确认')}
          {item.sampleAttachmentId&&<> · <a href={imageUrl(item.sampleAttachmentId)} target="_blank" rel="noreferrer">查看原实样</a></>}
          {missingMaterialConversion(item)&&<small role="alert">{missingMaterialConversion(item)}</small>}
   {item.auxiliaryCatalog?.referencePricing&&` · 目录参考价：${item.auxiliaryCatalog.referencePricing.amount} 元 / ${item.auxiliaryCatalog.referencePricing.unit}`}</p>}
      </section>;
    })}
  </div>;
  const compactSection=(title:string,summary:string,children:ReactNode)=>compact
    ?<details className="development-optional-section"><summary>{title} · {summary}</summary>{children}</details>:children;
  const dimensions=compactSection("尺寸资料",`${document.template} · ${document.unit} · 已填 ${document.sizes.filter(size=>size.trim()).length} 个尺码`,<DocumentSection id="development-sizes" title="尺寸表（创建开发单选填）" detail={`${document.sizes.length} 尺码 · ${document.measurements.length} 项目`}>
<p>创建及发布开发资料时可暂不填写尺码；技术纸样完成时再提供有效基码尺寸。订购配码在正式确认客户订单时单独核对。</p>
            {readonly&&document.documentFormatVersion!==2&&<p className="development-legacy-making">历史打样尺码：{document.sampleSize||"未登记"}；原单没有逐码制作数量，未推算或改写。</p>}<div className="development-size-controls">{!creationView&&!compact&&templateControl}{select("unit","尺寸单位",["cm","inch"])}{!readonly&&<div className="development-actions"><DocumentAddRow label="添加尺码列" disabled={busy||document.sizes.length>=20} onClick={()=>{sizeIds.current.push(createClientRequestId());setSizeQuantityInputs([...sizeQuantityInputs,""]);edit({documentFormatVersion:2,sizes:[...document.sizes,""],sizeQuantities:[...(document.sizeQuantities??document.sizes.map(()=>null)),null],measurements:document.measurements.map(row=>({...row,values:[...row.values,""]}))});}}/><DocumentAddRow label="添加尺寸行" disabled={busy||document.measurements.length>=100} onClick={()=>{const id=createClientRequestId();measurementIds.current.push(id);edit({measurements:[...document.measurements,{name:"",values:document.sizes.map(()=>"")}]});requestAnimationFrame(()=>window.document.getElementById(`development-measurement-${id}-name`)?.focus());}}/></div>}</div><DocumentTableScroll><table className="development-size-table"><thead><tr><th>测量项目</th>{document.sizes.map((size,index)=><th key={sizeIds.current[index]}><DocumentField id={`development-size-${index}`} label={`制作尺码列 ${index+1}`} value={size} readonly={readonly} disabled={busy} issue={issue(`development-size-${index}`)} onValue={value=>edit({sizes:document.sizes.map((old,i)=>i===index?value:old)})}/>{!readonly&&<Button type="button" className="development-matrix-remove" aria-label={`删除制作尺码列 ${index+1}`} disabled={busy} onClick={()=>void removeSize(index)}>×</Button>}{!readonly&&<span className="development-size-move">{([-1,1] as const).map(delta=><button key={delta} type="button" aria-label={`${document.sizes[index]||`第${index+1}列`}尺码${delta<0?"左移":"右移"}`} disabled={busy||index+delta<0||index+delta>=document.sizes.length} onClick={()=>{const to=index+delta;[sizeIds.current[index],sizeIds.current[to]]=[sizeIds.current[to]!,sizeIds.current[index]!];const inputs=[...sizeQuantityInputs];const value=inputs.splice(index,1)[0]!;inputs.splice(to,0,value);setSizeQuantityInputs(inputs);edit(moveDevelopmentSize(document,index,to));}}>{delta<0?"←":"→"}</button>)}</span>}</th>)}</tr></thead><tbody>{!separateMakingRows&&<tr id="development-size-quantities" tabIndex={-1} className="development-making-quantities"><th>本轮制作数量<small>0件表示本轮不做</small></th>{document.sizes.map((size,index)=><td key={sizeIds.current[index]}><DocumentField id={`development-size-quantity-${index}`} label={`${size||`第${index+1}列`}尺码制作数量`} value={sizeQuantityInputs[index]??""} numeric readonly={readonly} disabled={busy} issue={issue(`development-size-quantity-${index}`)} onValue={value=>{const inputs=[...sizeQuantityInputs];inputs[index]=value;setSizeQuantityInputs(inputs);edit({documentFormatVersion:2,sizeQuantities:document.sizes.map((_,position)=>position===index?(value!==""&&!developmentMakingQuantityError(value)?Number(value):null):document.sizeQuantities?.[position]??null)});}}/></td>)}</tr>}{document.measurements.map((row,index)=><tr key={measurementIds.current[index]} data-doc-row><th><DocumentField id={`development-measurement-${measurementIds.current[index]}-name`} label={`尺寸项目 ${index+1}`} value={row.name} readonly={readonly} disabled={busy} column="name" issue={issue(`development-measurement-${measurementIds.current[index]}-name`)} onValue={value=>edit({measurements:document.measurements.map((old,i)=>i===index?{...old,name:value}:old)})}/>{!readonly&&<Button type="button" className="development-matrix-remove" aria-label={`删除尺寸行 ${index+1}`} disabled={busy} onClick={()=>void removeMeasurement(index)}>×</Button>}</th>{row.values.map((value,column)=><td key={column}><DocumentField id={`development-measurement-${measurementIds.current[index]}-${column}`} label={`${row.name} ${document.sizes[column]}`} value={value} readonly={readonly} disabled={busy} column={`size-${column}`} issue={issue(`development-measurement-${measurementIds.current[index]}-${column}`)} onValue={value=>edit({measurements:document.measurements.map((old,i)=>i===index?{...old,values:old.values.map((v,c)=>c===column?value:v)}:old)})}/></td>)}</tr>)}</tbody></table></DocumentTableScroll>{!separateMakingRows&&<p className="development-making-total">各码制作合计：{!document.sizes.length||sizeQuantityInputs.every(value=>value==="")?"待技术补充":sizeQuantityInputs.some(value=>value===""||developmentMakingQuantityError(value))?"待填写":sizeQuantityInputs.reduce((sum,value)=>sum+Number(value),0)}件 · 本轮打板数量：{document.quantity??"待填写"}件{issue("development-size-quantities")&&<span role="alert">{issue("development-size-quantities")}</span>}</p>}

          </DocumentSection>);
  const labelSection=<DocumentSection id="development-labels" title="唛类">            <section><div>{(["mainLabel","sizeLabel","careLabel"] as const).map((key,index)=><div key={key}>{flag(`development-${key}`,["主唛","码唛","洗水唛"][index]!,document[key],value=>edit({[key]:value}))}</div>)}{field("mainLabelMethod","主唛车法",1000,true)}</div></section></DocumentSection>;
  if(investmentOnly)return <DocumentSection id="development-conversion-materials" title="本次投料">
    {supplierMaterialId&&!readonly&&<DevelopmentMaterialSupplierPicker material={document.materials.find(m=>m.materialId===supplierMaterialId)} key={supplierMaterialId} disabled={busy} onChoose={pickSupplier} onClose={()=>setSupplierMaterialId(null)}/>}
    {inlineMaterialFields(false,true)}
  </DocumentSection>;
  if(singleMaterial)return <div className="development-document-layout development-document-layout--creation">
    {supplierMaterialId&&!readonly&&<DevelopmentMaterialSupplierPicker material={document.materials.find(m=>m.materialId===supplierMaterialId)} key={supplierMaterialId} disabled={busy} onChoose={pickSupplier} onClose={()=>setSupplierMaterialId(null)}/>}
    {auxiliaryMaterialId&&!readonly&&<AuxiliaryCatalogDialog catalogKind={document.materials.find(m=>m.materialId===auxiliaryMaterialId)?.category==='辅料'?'辅料':'面料'} disabled={busy} presentation={inlineMaterials?'page':'dialog'} embeddedPage={inlineMaterials} onClose={()=>setAuxiliaryMaterialId(null)} onSelect={chooseAuxiliary}/>}
    {inlineMaterialFields()}
  </div>;
  return <div className={`development-document-layout development-document-layout--grouped${creationView?" development-document-layout--creation":""}`}>
    {supplierMaterialId&&!readonly&&<DevelopmentMaterialSupplierPicker material={document.materials.find(m=>m.materialId===supplierMaterialId)} key={supplierMaterialId} disabled={busy} onChoose={pickSupplier} onClose={()=>setSupplierMaterialId(null)}/>}
    {auxiliaryMaterialId&&!readonly&&<AuxiliaryCatalogDialog catalogKind={document.materials.find(m=>m.materialId===auxiliaryMaterialId)?.category==='辅料'?'辅料':'面料'} disabled={busy} presentation={inlineMaterials?'page':'dialog'} embeddedPage={inlineMaterials} onClose={()=>setAuxiliaryMaterialId(null)} onSelect={chooseAuxiliary}/>}
<DocumentSectionGroup chapters={boardRevision?["development-revision-making","development-basic","development-labels"]:["development-images","development-basic","development-labels"]} title={boardRevision?"本轮开发资料":requirements?"开发需求":currentInput?"款图与制作说明":`${sectionStart} · 款图与制作说明`}>
{boardRevision&&<DocumentSection id="development-revision-making" title="制作说明">{field("instructions","制作说明（选填）",1000,true)}</DocumentSection>}
{!boardRevision&&!requirements&&<DocumentSection id="development-images" title="款图与制作说明" {...((light||workbench)?{detail:`共 ${document.files.length} 个附件`}:{detail:"主款图发布必填；其它附件与说明选填"})}>
            <div className="development-file-tabs" role="group" aria-label="附件分类">{visibleFileKinds.map(kind=>currentInput
              ?<AstryxButton key={kind} type="button" label={`${fileLabels[kind]}（${document.files.filter(file=>file.kind===kind).length}）`}
                size="sm" variant={fileKind===kind?"secondary":"ghost"} aria-pressed={fileKind===kind} onClick={()=>setFileKind(kind)}/>
              :<Button key={kind} type="button" aria-pressed={fileKind===kind} onClick={()=>setFileKind(kind)}>{fileLabels[kind]}（{document.files.filter(file=>file.kind===kind).length}）</Button>)}
              {!readonly&&!currentInput&&<Button type="button" aria-label="添加开发附件" aria-controls="development-upload" disabled={busy||document.files.length>=30} onClick={()=>window.document.getElementById("development-upload")?.click()}>＋</Button>}
            </div>
            <div className="development-picture-layout" data-empty={!heroPicture}><div className="development-picture-primary">
              <div className="development-main-picture">{heroPicture?
               fileKind==="款图"||fileKind==="局部图"
                ?<button type="button" aria-label={`放大${fileLabels[fileKind]}`} onClick={()=>setLargePicture(heroPicture.attachmentId)}><img src={imageUrl(heroPicture.attachmentId)} alt={fileLabels[fileKind]}/></button>
                :<object data={imageUrl(heroPicture.attachmentId)} aria-label={`${fileLabels[fileKind]}预览`}><a href={imageUrl(heroPicture.attachmentId)}>打开{fileLabels[fileKind]}图片或 PDF</a></object>
               :<span>尚未上传{fileLabels[fileKind]}</span>}</div>
              {heroPicture&&(!readonly||fileKind==='菲林'||fileKind==='工艺开发板')&&<div className="development-picture-actions">
               {(fileKind==='菲林'||fileKind==='工艺开发板')&&<Button type="button" onClick={()=>setLargePicture(heroPicture.attachmentId)}>放大查看</Button>}
               {!readonly&&<Button type="button" disabled={busy} onClick={()=>void removePicture(heroPicture.attachmentId)}>删除此图</Button>}
              </div>}
            </div>{heroPicture&&<div className="development-thumbnails" role="group" aria-label="本类附件缩略图">{visiblePictures.map((file,index)=><button type="button" key={file.attachmentId} aria-label={`查看${fileLabels[fileKind]} ${(currentPage-1)*pageSize+index+1}`} aria-pressed={heroPicture.attachmentId===file.attachmentId} onClick={()=>selectPicture(file.attachmentId)}>{fileKind==="款图"||fileKind==="局部图"?<img src={imageUrl(file.attachmentId)} alt=""/>:<span>{fileLabels[fileKind]}<br/>{(currentPage-1)*pageSize+index+1}</span>}</button>)}</div>}</div>
            {largePicture&&pictures.some(file=>file.attachmentId===largePicture)&&<DevelopmentPictureDialog files={pictures} selected={largePicture} name={fileLabels[fileKind]}
             embeddedFile={fileKind==='菲林'||fileKind==='工艺开发板'} imageUrl={imageUrl} downloadFile={originalDownload}
             localName={id=>fileIdentity?.(id)?.filename}
             onSelected={id=>{setLargePicture(id);selectPicture(id);}} onClose={()=>setLargePicture(null)}/>}
            {!readonly&&(currentInput?<div className="development-picture-upload">
              <FileInput id="development-upload" label="添加开发附件" placeholder="选择图片或文件" value={null} isMultiple
                aria-controls="development-upload" isDisabled={busy||document.files.length>=30}
                accept={fileKind==="工艺开发板"||fileKind==="菲林"?DEVELOPMENT_CRAFT_FILE_TYPES:"image/jpeg,image/png,image/webp"}
                onChange={files=>{if(files)void upload(Array.isArray(files)?files:[files],fileKind);}}/>
              <span className="development-upload-help">{uploadHelp??"选择后立即上传；成功文件显示在下方。"}二次工艺图及定位图支持 PDF。</span>
            </div>:<><input id="development-upload" className="development-native-upload" disabled={busy||document.files.length>=30} type="file" multiple accept={fileKind==="款图"||fileKind==="局部图"?"image/jpeg,image/png,image/webp":DEVELOPMENT_CRAFT_FILE_TYPES} onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";void upload(files);}}/><span className="development-upload-help">{uploadHelp??"选择后立即上传；成功文件显示在下方。"}菲林图及工艺开发板支持 PDF。</span></>)}
            {compact&&pictures.length>6&&<Button type="button" aria-expanded={showAllPictures} onClick={()=>setShowAllPictures(!showAllPictures)}>{showAllPictures?"收起额外图片":"查看全部图片"}</Button>}
            {!compact&&attachmentPageSize&&pictures.length>pageSize&&<nav aria-label="附件分页"><Button type="button" disabled={currentPage===1} onClick={()=>setPicturePage(currentPage-1)}>上一组附件</Button><span>第 {currentPage} / {Math.ceil(pictures.length/pageSize)} 组</span><Button type="button" disabled={currentPage*pageSize>=pictures.length} onClick={()=>setPicturePage(currentPage+1)}>下一组附件</Button></nav>}
            <div className="development-file-list">{visiblePictures.map((file,index)=><div key={file.attachmentId}><AttachmentIdentity label={`${fileLabels[fileKind]} ${(currentPage-1)*pageSize+index+1}`} local={fileIdentity?.(file.attachmentId)} metadataPath={metadataPath?.(file.attachmentId)} directName={Boolean(downloadFile)}/><div className="development-file-actions"><a href={imageUrl(file.attachmentId)} target="_blank" rel="noreferrer">查看原附件</a>{downloadFile&&<a href={downloadFile(file.attachmentId)}>下载原附件</a>}</div></div>)}</div>
            {field("instructions","制作说明（选填）",1000,true)}
          </DocumentSection>}
{!light&&creationView!=="sheet"&&<><DocumentSection id="development-basic" title="打板信息"><div className="development-basic-grid">
            {!basicDetailsExternal&&<><label>开发下单日期<DocumentField id="development-orderDate" label="开发下单日期" value={document.orderDate??"首次开发日期未登记"} readonly issue={issue("development-orderDate")}/></label>{legacyRevisionEditor?null:fixedCraft?<IndependentCraftField label="工艺" value={document.craft} steps={document.craftSteps} readonly={readonly} disabled={busy} onChange={changeCraft}/>:select("craft","工艺",["无","印花","绣花","印绣花"],value=>changeCraft(value as DevelopmentDocument["craft"]))}</>}
            {patternSection??<label>打板品类<span className="dx-doc-readonly">沿已发布打板执行单</span></label>}
            {!separateMakingRows&&<label>本轮打板数量（发布必填）<DocumentField id="development-quantity" label="本轮打板数量" value={quantityInput} numeric readonly={readonly} disabled={busy} issue={issue("development-quantity")} onValue={value=>{setQuantityInput(value);edit({quantity:/^\d+$/.test(value)&&Number(value)>=1&&Number(value)<=100000?Number(value):null});}}/></label>}
            {<label>预计样板完成日期（选填）<DocumentField id="development-returnDate" label="预计样板完成日期" type="date" value={document.returnDate??""} readonly={readonly} disabled={busy} issue={issue("development-returnDate")} onValue={value=>edit({returnDate:value||null})}/></label>}
          </div></DocumentSection>
{(!workbench||boardRevision)&&labelSection}</>}
{creationView==="sheet"&&workbench&&labelSection}
</DocumentSectionGroup>
{workbench&&!creationView&&document.workbenchSheet&&<WorkbenchDevelopmentSheetFields originalFields={!styleProvided} sheet={document.workbenchSheet} part={boardRevision?'board-revision':'complete'} readonly={busy||readonly} issue={issue} onChange={workbenchSheet=>edit({workbenchSheet})}/>}
{!requirements&&!light&&<DocumentSectionGroup chapters={creationView==="sheet"?["development-materials"]:["development-sizes","development-materials"]} title={creationView==="sheet"?"面辅料":currentInput?"面辅料与尺寸表":`${sectionStart+1} · 面辅料与尺寸表`}>
{!creationView&&dimensions}
<DocumentSection id="development-materials" title="面辅料" detail={`技术材料 · 共 ${document.materials.length} 行`}>
            {costLocked?<fieldset disabled><legend>成本核价已终审通过，面辅料与工艺仅可查看</legend>
              {inlineMaterials?inlineMaterialFields():materialTable(document.materials.length)}
            </fieldset>:<>
            {!inlineMaterials&&compact&&<div className="development-material-overview">
              <p>共 {document.materials.length} 行 · 已填 {document.materials.filter(row=>!isDevelopmentMaterialPlaceholder(row)||hasDevelopmentMaterialPricing(row)).length} 行 · 待核 {document.materials.filter(row=>developmentMaterialPriceIdentityIssue(row)||materialIssueFields.some(field=>issue(`development-${row.materialId}-${field}`))).length} 行</p>
              <Button type="button" onClick={()=>setMaterialDialog(true)}>查看全部 / 继续添加面辅料</Button>
            </div>}
            {inlineMaterials?inlineMaterialFields():compact&&materialDialog?
              <Dialog isOpen onOpenChange={setMaterialDialog} className="development-material-dialog" purpose="form" width="min(94vw, 1200px)">
                <DialogHeader title="全部面辅料" onOpenChange={setMaterialDialog}/>
                {materialTable(document.materials.length)}
                <footer><Button type="button" onClick={()=>setMaterialDialog(false)}>返回版单</Button></footer>
              </Dialog>:materialTable(compact?materialPreviewCount:document.materials.length)}</>}
          </DocumentSection>
</DocumentSectionGroup>}
{workbench&&!creationView&&labelSection}
{light&&<DocumentSection id="development-materials" title="备料面料">{inlineMaterials?inlineMaterialFields(false,true):<>
  <DocumentTableScroll scrollLabel="备料面料">
    <table className="development-preorder-materials"><thead><tr><th scope="col">类型</th>
      {preorderFabricFields.map(([field,label])=><th scope="col" key={field}>{label}</th>)}
      {showMaterialPricing&&<th scope="col">材料单价 / 单位</th>}
      {!readonly&&<th scope="col">操作</th>}
    </tr></thead><tbody>
      {document.materials.map((item,index)=>item.category!=="辅料"&&<tr key={item.materialId}>
        <th scope="row">{item.category} {index+1}</th>
        {preorderFabricFields.map(([field,label])=><td key={field} {...(field==='name'?materialNameFocus(item):{})}>
          {field==="supplier"&&chooseSupplierFromCatalog?supplierField(item,index,`${item.category} ${label}`):!readonly?<DevelopmentEntryText id={`development-${item.materialId}-${field}`} label={`${item.category} ${label}`}
            value={item[field]} isDisabled={busy} maxLength={100} onChange={value=>changeMaterial(index,{[field]:value})}
            {...(issue(`development-${item.materialId}-${field}`)?{status:{type:'error' as const,message:issue(`development-${item.materialId}-${field}`)!}}:{})}/>
          :<DocumentField id={`development-${item.materialId}-${field}`} label={`${item.category} ${label}`} value={item[field]} readonly/>}
        </td>)}
        {showMaterialPricing&&<td>{materialPriceFields(item,index)}</td>}
        {!readonly&&<td><DevelopmentEntryAction type="button" disabled={busy} onClick={async()=>{
          if(await confirmInApp(`删除${item.name||item.label||item.category}？`)&&!writing.current)
            edit({materials:document.materials.filter(row=>row.materialId!==item.materialId)});
        }}>删除面料</DevelopmentEntryAction></td>}
      </tr>)}
    </tbody></table>
  </DocumentTableScroll>
  {!readonly&&<div className="development-actions">{(["主布","配布"] as const).map(category=><DevelopmentEntryAction className="dx-doc-add-row budget-controls" type="button" key={category} disabled={busy||document.materials.length>=100} onClick={()=>{
    const next=material(category,category);
    edit({materials:[...document.materials,next]});
    requestAnimationFrame(()=>window.document.getElementById(`development-${next.materialId}-name`)?.focus());
  }}>{`＋ 添加${category}`}</DevelopmentEntryAction>)}</div>}
</>}</DocumentSection>}
{light&&auxiliaryPlanning&&<DocumentSection id="development-preorder-auxiliary" title="已知辅料（选填）">
  {inlineMaterials?inlineMaterialFields(true):materialTable(document.materials.length,true)}
</DocumentSection>}
{!light&&(craftReadOnly?(!creationView||requirements)&&hasDevelopmentCraftFacts(document):
  requirements||!creationView&&(Boolean(craftControls)||legacyRevisionEditor||designerInput&&!readonly||readonly&&Boolean(document.craftRequirements?.length)))&&
  <DevelopmentCraftRequirements document={document} edit={edit}
    chapterId={legacyRevisionEditor||!creationView&&craftControls?"development-craft":undefined} controls={legacyRevisionEditor
    ?<DevelopmentLegacyCraftField document={document} fixedCraft={fixedCraft} disabled={busy} {...legacyRevisionEditor} onChange={changeCraft}/>
    :fixedCraftFacts&&hasDevelopmentCraftFacts(document)?<DevelopmentCraftReadout document={document}/>:craftControls}
    separateCraftBoards={separateCraftBoards} readonly={readonly||craftReadOnly} fixedAttachments={boardRevision} disabled={busy} downloadFile={downloadFile}
    draftsOnly={requirements&&!readonly} upload={upload} viewFile={imageUrl} fileIdentity={fileIdentity} metadataPath={metadataPath}/>}
{(!creationView||requirements)&&!investmentOnly&&(readonly||boardRevision||craftReadOnly
 ?document.bondingPrice&&<p>压胶报价 · 已选</p>
 :<label className="development-bonding-quote"><input type="checkbox" disabled={busy} checked={Boolean(document.bondingPrice)}
 onChange={e=>edit({bondingPrice:e.target.checked?true:undefined})}/> 需要压胶报价</label>)}
{requirements&&dimensions}
{(!creationView||requirements)&&compactSection("制作要求",`已填 ${Object.keys(labels).filter(key=>Boolean(document[key as keyof typeof labels])).length} 项`,<DocumentSection id="development-craft" title={currentInput?"制作要求":`${sectionStart+2} · 工艺要求`}><div className="development-craft-groups">
            {currentInput&&!readonly?<div className="development-making-grid">
              <section><h3>朴料</h3><div>{field('interlining','朴号（选填）')}{field('placketInterlining','门筒朴（选填）')}</div>
                <h3>洗水要求</h3><div>{boardRevision?<p>{document.washing}{document.washingMethod?` · ${document.washingMethod}`:''}</p>:<>{select('washing','洗水',['免洗','内洗','外洗'],changeWashing)}
                {document.washing!=='免洗'&&field('washingMethod','洗水方法',1000,true)}</>}</div></section>
              <section><h3>车缝</h3><div>{field('sewingThread','车缝线（选填）')}{field('buttonholeThread','纽门线（选填）')}{field('stitchDensity','针距（选填）')}</div></section>
              <section><h3>整烫与包装</h3><div>{field('ironing','整烫方法（选填）',1000,true)}{field('packaging','包装方法（选填）',1000,true)}</div></section>
              <section><h3>尺码标识</h3><div>{field('formalSizes','正装尺码（选填）')}{field('casualSizes','休闲尺码（选填）')}</div></section>
            </div>:<>{([{title:"洗水要求",keys:["washingMethod"]},{title:"整烫与包装",keys:["ironing","packaging"]},{title:"朴料",keys:["interlining","placketInterlining"]},{title:"车缝",keys:["sewingThread","buttonholeThread","stitchDensity"]},{title:"尺码标识",keys:["formalSizes","casualSizes"]}] as const).map(group=><section key={group.title}><h3>{group.title}</h3><div>{group.title==="洗水要求"&&select("washing","洗水",["免洗","内洗","外洗"],changeWashing)}{group.keys.map(key=>key==="washingMethod"&&document.washing==="免洗"?null:<div key={key}>{field(key,labels[key],key==="formalSizes"||key==="casualSizes"?100:1000,key==="washingMethod"||key==="ironing"||key==="packaging")}</div>)}</div></section>)}</>}

            {document.washingIroning&&<section><h3>原洗水整烫说明</h3><p className="dx-doc-readonly">{document.washingIroning}</p></section>}

          </div></DocumentSection>)}
  </div>;
}


function DevelopmentPictureDialog({files,selected,name,embeddedFile,imageUrl,downloadFile,localName,onSelected,onClose}:{
 files:DevelopmentDocument['files'];selected:string;name:string;embeddedFile:boolean;imageUrl:(id:string)=>string;
 downloadFile:(id:string)=>string|undefined;localName:(id:string)=>string|undefined;onSelected:(id:string)=>void;onClose:()=>void;
}){
 const modal=useRef<HTMLDialogElement>(null);
 useEffect(()=>{modal.current?.showModal();},[]);
 const index=files.findIndex(file=>file.attachmentId===selected),download=downloadFile(selected);
 const move=(delta:number)=>{const next=files[index+delta];if(next)onSelected(next.attachmentId);};
 return <dialog className="development-picture-dialog" ref={modal} aria-label={`${name}原件`}
  onCancel={event=>{event.preventDefault();onClose();}}
  onKeyDown={event=>{if(event.key==='ArrowLeft'){event.preventDefault();move(-1);}if(event.key==='ArrowRight'){event.preventDefault();move(1);}}}>
  <header><h3>{name} {index+1} / {files.length}</h3><Button type="button" aria-label="关闭图片" onClick={onClose}>×</Button></header>
  {embeddedFile?<object data={imageUrl(selected)} aria-label={`${name}原件预览`}><a href={imageUrl(selected)}>打开原附件</a></object>
   :<img src={imageUrl(selected)} alt={name}/>}
  <footer><Button type="button" disabled={index===0} onClick={()=>move(-1)}>上一张</Button>
   <Button type="button" disabled={index>=files.length-1} onClick={()=>move(1)}>下一张</Button>
   {download&&<a href={download} download={download.startsWith('blob:')?localName(selected)??true:undefined}>下载原附件</a>}
  </footer>
 </dialog>;
}

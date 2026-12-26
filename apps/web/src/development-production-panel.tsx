import {materialRequirement,type UnitBasis} from '@dx-rework/contracts/auxiliary-catalog';
import type {ProductionReceipt} from './production-readback.js';
import {ProductionTrials} from "./production-trials.js";
import {useRef,useState} from 'react';
import {Button} from '@dx-rework/ui';
import {ChangeProductionMaterialSchema,missingMaterialConversion,isDevelopmentMaterialPlaceholder,type DevelopmentMaterial,type DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {createClientRequestId} from './client-request-id.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {createDevelopmentMaterial,DevelopmentDocumentFields} from './development-document-fields.js';
import './development-production-panel.css';

function projectedCost(unitPrice:string|undefined,usage:string|undefined,count:number,units?:UnitBasis){
 if(!unitPrice||!usage||!count||!/^\d{1,9}(?:\.\d{1,2})?$/.test(unitPrice)||!/^\d{1,9}(?:\.\d{1,6})?$/.test(usage))return null;
 const scaled=(s:string)=>BigInt(s.split('.')[0]!+(s.split('.')[1]??'').padEnd(6,'0'));
 const amount=units?materialRequirement(units,usage,String(count),unitPrice).costScaled:scaled(usage)*scaled(unitPrice)*BigInt(count);
 return (amount/1000000000000n).toString()+'.'+(amount%1000000000000n).toString().padStart(12,'0').replace(/0+$/,'').padEnd(2,'0');
}
const display=(row:DevelopmentMaterial)=>[row.name,row.specification,row.category==='辅料'?row.samplePurpose??'车缝':'',row.supplier].filter(Boolean).join(' · ');
export function ProductionChangePanel({sheet,changed}:{sheet:DevelopmentSheet;changed:(proof:ProductionReceipt)=>void}){
 const document=sheet.document!,{lines,scopes,preview,purchases,inventory,hasCut,hasApproval}=sheet.productionChange!;
 const [rejected,setRejected]=useState<'paused'|'cancelled'>();
 const blocked=sheet.productionChange!.blocked??rejected;
 function checkBlocked(error:unknown){
  if(!(error instanceof DigitalRequestError)||error.status!==409)return;
  if(error.code==='PRODUCTION_CHANGE_PAUSED')setRejected('paused');
  if(error.code==='PRODUCTION_CHANGE_CANCELLED')setRejected('cancelled');
 }
 const [target,setTarget]=useState<DevelopmentMaterial>(),[next,setNext]=useState<DevelopmentMaterial>();
 const [trialEditing,setTrialEditing]=useState(false);
 const [action,setAction]=useState(''),[selected,setSelected]=useState<string[]>([]),[usage,setUsage]=useState('');
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(false);
 const writing=useRef(false),key=useRef({payload:'',id:''});
 const start=(kind:string,prior?:DevelopmentMaterial,category=prior?.category)=>{
  if(writing.current)return;
  setTarget(prior);setError('');setAction(kind);setUsage(prior?.designerUsage??'');
  const ids=prior&&scopes[prior.materialId];
  setSelected(ids?.length?ids:lines.filter(l=>!prior?.garmentColor||prior.garmentColor===l.color).map(l=>l.lineId));
  setNext(category&&(kind==='增加'||kind==='更换')?{...createDevelopmentMaterial(category,category),
   ...(category==='辅料'?{samplePurpose:prior?.samplePurpose??'车缝'}:{quantityUnit:'米',pricingUnit:'米'})}:undefined);
 };
 const pieces=lines.filter(l=>selected.includes(l.lineId)).reduce((sum,l)=>sum+l.quantity,0);
 const estimate=next&&!missingMaterialConversion(next)?projectedCost(next.unitPrice,next.designerUsage,pieces||1,next.unitBasis):null;
 async function save(){
  if(writing.current||done)return;
  setError('');
  if(lines.length&&!pieces){setError('请先选择适用 PO');return;}
  const parsed=ChangeProductionMaterialSchema.safeParse({action,preview,roundNumber:sheet.roundNumber??1,expectedDocumentVersion:sheet.version,lines,
    ...(target?{materialId:target.materialId}:{}),...(next?{material:next,lineIds:selected}:{}),...(action==='补每件用量'?{usage}:{})});
  if(!parsed.success){setError(parsed.error.issues[0]!.message);return;}
  const payload=JSON.stringify(parsed.data);
  if(payload!==key.current.payload)key.current={payload,id:createClientRequestId()};
  writing.current=true;setBusy(true);
  try{
    const proof=await digitalRequest<ProductionReceipt>('sources/'+sheet.sourceId+'/development/production-material','PUT',parsed.data,key.current.id);
    setDone(true);changed(proof);
  }catch(e){checkBlocked(e);setError(e instanceof Error?e.message:'未确认保存，请重试');}
  finally{writing.current=false;setBusy(false);}
 }
 if(blocked)return <div className="production-amend">
  <p role="status">{blocked==='paused'?'订单已暂停，暂不能增减':'订单已取消，仅可查看'}</p>
  <h3>面辅料</h3>
  {document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m)).map(m=><p key={m.materialId}>{display(m)} · {m.quantity} {m.quantityUnit}</p>)}
  <ProductionTrials sheet={sheet} changed={changed} onEditing={setTrialEditing} readonly key="readonly"/>
 </div>;
 return <><fieldset className="production-amend"  disabled={trialEditing} style={{border:0,margin:0,minWidth:0}}>
  <h3>面辅料</h3>
  {done?<p role="status">已保存，请核对最新报价与预算。</p>:!action?<><div className="development-actions">
   {(['主布','配布','辅料'] as const).map(category=><Button key={category} type="button" onClick={()=>start('增加',undefined,category)}>增加{category}</Button>)}
  </div>
  {document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m)).map(m=><div key={m.materialId} className="production-amend-row">
   <div><strong>{display(m)}</strong><small>{m.quantity} {m.quantityUnit} {m.designerUsage&&' · 每件 '+m.designerUsage+(m.unitBasis?.usage??m.quantityUnit)}</small></div>
   {m.category==='辅料'&&<Button type="button" onClick={()=>start('补每件用量',m)}>补每件用量</Button>}
   <Button type="button" onClick={()=>start('更换',m)}>更换</Button>
   <Button type="button" onClick={()=>start('取消',m)}>取消使用</Button>
  </div>)}</>:<fieldset disabled={busy}>
   <legend>{action}{target?' · '+display(target):next?.category}</legend>
   {!!lines.length&&<div className="production-amend-row"><strong>适用 PO</strong>{lines.map(l=>
    <label key={l.lineId}><input type="checkbox" disabled={action!=='增加'} checked={selected.includes(l.lineId)}
      onChange={e=>setSelected(e.target.checked?[...selected,l.lineId]:selected.filter(id=>id!==l.lineId))}/> {l.poNumber} · {l.color} {l.quantity} 件</label>)}<b>共 {pieces} 件</b></div>}
   {next&&<DevelopmentDocumentFields singleMaterial creationView="sheet" designerInput materialSupplierCatalog
    document={{...document,materialSupplierCatalog:true,materials:[next]}} edit={patch=>{if(patch.materials?.[0])setNext(patch.materials[0]);}}
    busy={busy} readonly={false} writing={writing} quantityInput="" setQuantityInput={()=>{}} sizeQuantityInputs={[]} setSizeQuantityInputs={()=>{}}
    measurementIds={{current:[]}} successfulUploads={{current:new Map()}} imageUrl={()=>''} upload={async()=>{}} fileKind="款图" setFileKind={()=>{}} issue={()=>undefined}/>}
   {action==='补每件用量'&&<label>每件用量（{target?.unitBasis?.usage??target?.quantityUnit}）<input inputMode="decimal" value={usage} onChange={e=>setUsage(e.target.value)}/></label>}
   {next&&<p>{estimate?(pieces?pieces+" 件预计用料成本 ":"每件预计用料成本 ")+estimate+" 元（按当前单件用量）":"单价和单件用量填齐后计算，采购总量不作为单件用量。"}</p>}
   {target&&inventory?.filter(r=>r.materialId===target.materialId).map(r=>
    <p key={r.materialId}>已发 {r.issued} {r.unit} · {action==='取消'?'可释放':'未发留用'} {r.held} {r.unit}</p>)}
   {target&&purchases?.filter(p=>p.materialId===target.materialId).map(p=>
    <p key={[p.recordId,p.materialId,p.lineId].join("/")}>{lines.find(l=>l.lineId===p.lineId)?.poNumber||"共用"} · {p.unit} · 待收 {p.pending??"待核"} {!inventory?.some(r=>r.materialId===target.materialId)&&<>· 已收未发 {p.unissued??"待核"} · 已发 {p.issued??"待核"}</>}</p>)}
   {(hasCut||hasApproval)&&<p>已有{hasCut?"实裁记录":"审批依据"}，本次调整不撤销原合同或已执行数量。</p>}
   <p>保存后更新当前用料和报价。请核对待采购数量与预算，已确认的客户价和原收发记录保留。</p>
   {error&&<p role="alert">{error}</p>}
   <div className="development-actions"><Button type="button" onClick={()=>void save()}>{busy?'保存中…':'确认'+action}</Button>
    <Button type="button" onClick={()=>start('')}>返回</Button></div>
  </fieldset>}
 </fieldset>{!action&&<ProductionTrials sheet={sheet} changed={changed} onEditing={setTrialEditing} onBlocked={checkBlocked}/>}</>;
}

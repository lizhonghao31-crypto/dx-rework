import {materialRequirement,type UnitBasis} from '@dx-rework/contracts/auxiliary-catalog';
import type {ProductionReceipt} from './production-readback.js';
import {craftFieldSteps} from './independent-craft-field.js';
import {ProductionTrials} from "./production-trials.js";
import type {BudgetRow} from '@dx-rework/contracts/digital-budget';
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
export function ProductionChangePanel({sheet,changed,savedRows}:{sheet:DevelopmentSheet;savedRows:BudgetRow[];changed:(proof:ProductionReceipt)=>void}){
 const document=sheet.document!,{lines,scopes,preview,purchases,inventory,hasCut,hasApproval}=sheet.productionChange!;
 const [rejected,setRejected]=useState<'paused'|'cancelled'|'costApproved'>();
 const blocked=sheet.productionChange!.blocked??rejected;
 const locked=blocked==='costApproved'||(!blocked&&!!sheet.costLocked);
 function checkBlocked(error:unknown){
  if(!(error instanceof DigitalRequestError)||error.status!==409)return;
  if(error.code==='COST_SHEET_LOCKED')setRejected('costApproved');
  if(error.code==='PRODUCTION_CHANGE_PAUSED')setRejected('paused');
  if(error.code==='PRODUCTION_CHANGE_CANCELLED')setRejected('cancelled');
 }
 const [target,setTarget]=useState<DevelopmentMaterial>(),[next,setNext]=useState<DevelopmentMaterial>();
 const [tab,setTab]=useState('全部');
 const materials=document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m));
 const kind=(m:DevelopmentMaterial)=>m.category==='辅料'?'辅料':'面料';
 const crafts=craftFieldSteps(document.craft,document.craftSteps).length+(sheet.productionChange!.trials?.length??0);
 const tabs=[['全部',materials.length+crafts],['面料',materials.filter(m=>kind(m)==='面料').length],
  ['辅料',materials.filter(m=>kind(m)==='辅料').length],['工艺',crafts]] as const;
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
 if(blocked&&!locked)return <div className="production-amend">
  <p role="status">{blocked==='paused'?'订单已暂停，暂不能增减':'订单已取消，仅可查看'}</p>
  <h3>面辅料</h3>
  {document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m)).map(m=><p key={m.materialId}>{display(m)} · {m.quantity} {m.quantityUnit}</p>)}
  <ProductionTrials sheet={sheet} changed={changed} onEditing={setTrialEditing} readonly key="readonly"/>
 </div>;
 return <div className="amend-shell">
 {locked&&<p role="status">成本核价已终审通过，面辅料与工艺仅可查看。</p>}
 <fieldset className="production-amend amend-materials" disabled={!locked&&trialEditing}>
  {done?<p role="status">已保存，请核对最新报价与成本。</p>:!action||locked?<>{(!trialEditing||locked)&&<>
   <div className="amend-nav" role="group" aria-label="按类型查看">
    {tabs.map(([label,count])=><button key={label} type="button" aria-pressed={tab===label} onClick={()=>setTab(label)}>{label}<small>{count}</small></button>)}
   </div>
   {!locked&&<div className="amend-add">
    <Button type="button" onClick={()=>start('增加',undefined,'配布')}>新增面料</Button>
    <Button type="button" onClick={()=>start('增加',undefined,'辅料')}>新增辅料</Button>
   </div>}
   <div className="amend-list">
    <div className="amend-columns" aria-hidden="true"><span>项目 / 规格</span><span>适用范围</span><span>单件用量 × 单价</span><span>当前记录</span><span>操作</span></div>
    {materials.filter(m=>tab==='全部'||kind(m)===tab).map(m=>{
     const saved=savedRows.find(row=>row.rowId===m.materialId);
     const usage=saved?.consumption||(m.category==='辅料'?m.designerUsage:undefined);
     const unit=saved?.unitBasis?.usage||saved?.unit||m.unitBasis?.usage||m.quantityUnit||'';
     const price=saved?.unitPrice||m.unitPrice;
     const scope=scopes[m.materialId]??[];
     const matches=m.garmentColor?lines.filter(l=>l.color===m.garmentColor):[];
     const applicable=scope.length?lines.filter(l=>scope.includes(l.lineId)):matches.length===1?matches:lines;
     const resolved=!scope.length||scope.length===applicable.length;
     const receipts=purchases?.filter(p=>p.materialId===m.materialId)??[];
     return <div key={m.materialId} className="production-amend-row amend-item">
      <div className="amend-name" data-kind={kind(m)}><strong>{m.name}</strong>
       <small>{[m.category,m.specification,m.category==='辅料'?m.samplePurpose??'车缝':'',m.supplier].filter(Boolean).join(' · ')}</small></div>
      <div>{!resolved?'范围待核':!lines.length?'整款':applicable.length===lines.length?'全部 PO':applicable.map(l=>l.color+' · '+l.poNumber).join('、')||'待核对'}
       {resolved&&!!lines.length&&!!applicable.length&&<small>{applicable.reduce((n,l)=>n+l.quantity,0)} 件</small>}</div>
      <div>{usage?'每件 '+usage+unit:'—'} × {price?'¥ '+price:'—'}
       {m.pricingUnit&&<small>计价单位 · {m.pricingUnit}</small>}</div>
      <div>{receipts.length?receipts.map(r=><small key={r.recordId+'/'+r.lineId}>实收 {r.received??'待核'} {r.unit} · 已投 {r.invested} {r.unit}</small>):
       <small>{m.quantity?'原填 '+[m.quantity,m.quantityUnit].filter(Boolean).join(' '):'暂无采购记录'}</small>}</div>
      <div className="amend-controls">
       {locked?'仅查看':<>{m.category==='辅料'&&<Button type="button" onClick={()=>start('补每件用量',m)}>补每件用量</Button>}
       <Button type="button" onClick={()=>start('更换',m)}>更换</Button>
       <Button type="button" onClick={()=>start('取消',m)}>取消使用</Button></>}
      </div>
     </div>;
    })}
    {!tabs.find(([name])=>name===tab)?.[1]&&<p>暂无{tab==='全部'?'项目':tab}</p>}
   </div>
  </>}</>:<fieldset disabled={busy} className="amend-edit">
   <legend>{target?action+' · '+display(target):'新增'+next?.category}</legend>
   {action==='增加'&&next&&next.category!=='辅料'&&<div className="amend-kind">
    {(['主布','配布'] as const).map(category=><button key={category} type="button" aria-pressed={next.category===category}
     onClick={()=>setNext({...next,category,label:category})}>{category}</button>)}</div>}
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
   <p>保存后更新当前用料和报价。请核对待采购数量和成本，已确认的客户价和原收发记录保留。</p>
   {error&&<p role="alert">{error}</p>}
   <div className="development-actions"><Button type="button" onClick={()=>void save()}>{busy?'保存中…':'确认'+action}</Button>
    <Button type="button" onClick={()=>start('')}>返回</Button></div>
  </fieldset>}
 </fieldset>{(!action||locked)&&<ProductionTrials key={locked?'readonly':'active'} readonly={locked} showList={trialEditing||tab==='全部'||tab==='工艺'} sheet={sheet} changed={changed} onEditing={setTrialEditing} onBlocked={checkBlocked}/>}</div>;
}

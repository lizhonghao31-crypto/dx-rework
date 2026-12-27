import {FabricTypeField} from './fabric-type-field.js';
import {useState,type ReactNode} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {factorMode,fixedRatio,materialUnits,type MaterialProfile,type UnitBasis,type MaterialKind,type MaterialOffer} from '@dx-rework/contracts/auxiliary-catalog';
import {DevelopmentMaterialSupplierPicker} from './development-material-supplier-picker.js';
import './material-library.css';

export function singleUnit(unit:string):UnitBasis{return {purchase:unit,stock:unit,usage:unit};}
export function newProfile(kind:MaterialKind,unit?:string):MaterialProfile{
 return {kind,...(kind==='辅料'?{expense:'车缝辅料' as const}:{}),units:singleUnit(unit||(kind==='面料'?'米':'个')),offers:[]};
}

function PriceFields({kind,units,amount,onChange,nameField,category,supplier}:{
 nameField?:ReactNode;category?:ReactNode;supplier?:ReactNode;kind:MaterialKind;units:UnitBasis;amount:string;onChange:(u:UnitBasis,price:string)=>void}){
 const [invalid,setInvalid]=useState(false);
 const options=materialUnits(kind).map(u=><option key={u}>{u}</option>);
 function conversion(from:string,to:string,key:'stockPerPurchase'|'usagePerStock'){
  const mode=factorMode(from,to);
  if(mode==='same')return null;
  if(mode==='invalid')return <strong role="alert">{from}不能直接换算为{to}，请核对单位</strong>;
  if(mode==='fixed')return <span>1 {from} = {fixedRatio(from,to)} {to}</span>;
  return <label>每{from}含多少{to} <b>*</b><input required inputMode="decimal" value={units[key]??''} onChange={e=>onChange({...units,[key]:e.target.value},amount)}/></label>;
 }
 return <>
  <div className="material-grid material-pricing">
   {nameField}
   <label>计价单位 <b>*</b><select aria-label="计价单位" value={units.purchase} onChange={e=>{setInvalid(false);onChange(singleUnit(e.target.value),'');}}>{options}</select></label>
   {category}
   <label className="material-price">未税单价 <b>*</b>
    <span className="material-money"><input aria-label="未税单价" autoComplete="off" required inputMode="decimal"
     pattern="[0-9]+([.][0-9]{1,2})?" title="请填写未税单价，最多两位小数" placeholder="请输入" value={amount}
     aria-invalid={invalid} onInvalid={e=>setInvalid(e.currentTarget.form?.querySelector('input:invalid,select:invalid')===e.currentTarget)}
     onChange={e=>{setInvalid(false);onChange(units,e.target.value);}}/><span>元 / {units.purchase}</span></span>
    {invalid&&<small role="alert">{amount?'未税单价最多两位小数，请核对输入':'请填写未税单价'}</small>}
   </label>
   {supplier}
  </div>
  {supplier&&<small>未选供应商时，单价仅作物料参考价。选商后只用对应供方价。</small>}
  <details open={units.purchase!==units.stock||units.stock!==units.usage}>
   <summary>单件用量单位不同？ <small>选填 · 库存 {units.stock} / 用量 {units.usage}</small></summary>
   <div className="material-grid">
    <label>库存单位<select aria-label="库存单位" value={units.stock} onChange={e=>onChange({purchase:units.purchase,stock:e.target.value,usage:e.target.value},amount)}>{options}</select></label>
    <label>单件用量单位<select aria-label="单件用量单位" value={units.usage} onChange={e=>onChange({...units,usage:e.target.value,usagePerStock:undefined},amount)}>{options}</select></label>
    {conversion(units.purchase,units.stock,'stockPerPurchase')}{conversion(units.stock,units.usage,'usagePerStock')}
   </div>
  </details>
 </>;
}

export function MaterialProfileEditor({profile,change,price,changePrice,disabled,setReading,nameField,extraFields}:{
 nameField?:ReactNode;extraFields?:ReactNode;setReading:(value:boolean)=>void;profile:MaterialProfile;change:(v:MaterialProfile)=>void;price:string;changePrice:(s:string)=>void;disabled:boolean}){
 const [pictureError,setPictureError]=useState('');
 const [pick,setPick]=useState(false),{kind,offers}=profile;
 const update=(list:MaterialOffer[],preferred=profile.preferred)=>{
  const first=list.find(o=>o.supplierId===preferred)??list[0];
  change({...profile,preferred:first?.supplierId,units:first?.units??singleUnit(profile.units.purchase),offers:list});
 };
 async function preview(file:File){
  setPictureError('');setReading(true);
  try{
   if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw new Error();
   const image=await createImageBitmap(file);
   try{
    const scale=Math.min(144/image.width,144/image.height,1);
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(scale*image.width));canvas.height=Math.max(1,Math.round(scale*image.height));
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);change({...profile,thumbnail:canvas.toDataURL('image/jpeg',0.72)});
   }finally{image.close();}
  }catch{setPictureError('请选 10 MB 以内的 JPG、PNG 或 WebP 图片');}finally{setReading(false);}
 }
 const category=kind==='面料'?<FabricTypeField value={profile.fabricType} required change={fabricType=>change({...profile,fabricType})}/>:
  <label>费用分类 <b>*</b><select value={profile.expense} onChange={e=>change({...profile,expense:e.target.value as MaterialProfile['expense']})}>
   <option>车缝辅料</option><option>尾部辅料</option></select></label>;
 const supplier=<div className="material-source"><span>供应商 <small>选填</small></span>
  <Button type="button" label={offers.length?'＋ 选择供应商':'从目录选择供应商'} variant="secondary" isDisabled={disabled} onClick={()=>setPick(true)}/></div>;
 return <fieldset disabled={disabled} className="material-editor material-profile dx-designer-astryx">
  {!offers.length?<PriceFields kind={kind} units={profile.units} amount={price} nameField={nameField} category={category}
    supplier={supplier} onChange={(units,amount)=>{change({...profile,units});changePrice(amount);}}/>:
   <div className="material-grid">{nameField}{category}</div>}
  {offers.map((o,i)=><section key={o.supplierId}>
   <div className="material-bar">
    <label><input type="radio" name="preferred" checked={o.supplierId===profile.preferred} onChange={()=>update(offers,o.supplierId)}/> 默认 · {o.name} v{o.version}</label>
    <Button type="button" label="移除" variant="secondary" isDisabled={disabled} onClick={()=>{update(offers.filter(v=>v!==o));changePrice('');}}/>
   </div>
   <PriceFields kind={kind} units={o.units} amount={o.price} onChange={(units,amount)=>update(offers.map((r,j)=>i===j?{...o,units,price:amount}:r))}/>
  </section>)}
  {offers.length>0&&supplier}
  {pick&&<DevelopmentMaterialSupplierPicker catalog kind={kind} disabled={disabled} onClose={()=>setPick(false)} onChoose={s=>{
   const old=offers.find(o=>o.supplierId===s.supplierId);
   if(old?.version!==s.version){
    const next={supplierId:s.supplierId,version:s.version,name:s.name,units:singleUnit(profile.units.purchase),price:''};
    update(old?offers.map(o=>o===old?next:o):[...offers,next]);changePrice('');
   }
   setPick(false);
  }}/>}
  <details><summary>更多资料（选填）</summary><div className="material-grid">
   {extraFields&&<div className="material-extra">{extraFields}</div>}
   {([['color','颜色'],['composition','成分'],['width','幅宽'],['weight','克重'],['weave','组织']] as const).map(([key,text])=>
    <label key={key}>{text}<input value={profile[key]??''} maxLength={100} onChange={e=>change({...profile,[key]:e.target.value})}/></label>)}
  </div>
  <label>物料图片（仅保存缩略图）<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
   const file=e.target.files?.[0];e.target.value='';if(file)void preview(file);
  }}/></label>
  {pictureError&&<p role="alert">{pictureError}</p>}
  {profile.thumbnail&&<span><img alt="物料预览" width={70} src={profile.thumbnail}/><button type="button" onClick={()=>change({...profile,thumbnail:undefined})}>移除图片</button></span>}
  </details>
 </fieldset>;
}

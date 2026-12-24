import {supplierOffer} from './material-selection.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {MaterialOffer} from '@dx-rework/contracts/auxiliary-catalog';
import {Button} from '@astryxdesign/core/Button';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import {TextInput} from '@astryxdesign/core/TextInput';
import {DevelopmentMaterialSupplierOptionSchema,type DevelopmentMaterialSupplierOption} from '@dx-rework/contracts/digital-development';
import {useCallback,useState} from 'react';
import {z} from 'zod';
import {catalogRequest} from './auxiliary-catalog-api.js';
import {digitalRequest} from './digital-production-api.js';
import {useDebouncedValue} from './use-debounced-value.js';
import {useForegroundRead} from './use-foreground-read.js';
import {useForegroundWait} from './foreground-loading.js';

const OptionsSchema=z.object({items:z.array(DevelopmentMaterialSupplierOptionSchema)}).strict();
export function DevelopmentMaterialSupplierPicker({disabled,onChoose,onClose,kind:explicitKind,catalog=false,material}:{
 material?:DevelopmentMaterial|undefined;
 kind?:"面料"|"辅料";catalog?:boolean;
 disabled:boolean;onChoose:(value:DevelopmentMaterialSupplierOption,offer?:MaterialOffer)=>void;onClose:()=>void;
}){
 const kind=explicitKind??(material?(material.category==='辅料'?'辅料':'面料'):undefined);
 const [choosing,setChoosing]=useState(false),[issue,setIssue]=useState('');
 async function select(item:DevelopmentMaterialSupplierOption){
  if(choosing)return;
  setChoosing(true);setIssue('');
  try{onChoose(item,material?await supplierOffer(material,item):undefined);}
  catch(e){setIssue(e instanceof Error&&e.message.startsWith('物料已更新')?e.message:'未能核对供方价格，请重试');}
  finally{setChoosing(false);}
 }
 const [search,setSearch]=useState(''),query=useDebouncedValue(search.trim(),250);
 const load=useCallback(async(signal:AbortSignal)=>OptionsSchema.parse(catalog?await catalogRequest('/suppliers?'+new URLSearchParams({q:query,kind:kind!}),'GET',undefined,undefined,signal):await digitalRequest(
  'development/material-suppliers?'+new URLSearchParams({q:query,...(kind?{kind}:{})}),'GET',undefined,undefined,{signal}
 )),[query,kind,catalog]);
 const read=useForegroundRead('development-material-suppliers',kind+query,load);
 useForegroundWait(read.foregroundKey);
 const current=search.trim()===query&&!read.waiting;
 const close=(open:boolean)=>{if(!open&&!choosing)onClose();};
 return <Dialog isOpen onOpenChange={close} purpose="form" width="min(92vw, 520px)" className="dx-designer-astryx development-material-supplier-picker">
  <DialogHeader title="选择面辅料供应商" onOpenChange={close}/>
  <TextInput label="搜索面辅料供应商" value={search} onChange={value=>setSearch(value.slice(0,100))} isDisabled={disabled}/>
  {read.error&&<p role="alert">{read.error.message} <Button type="button" label="重试读取" size="sm" onClick={read.retry}/></p>}
  {issue&&<p role="alert">{issue}</p>}
  {current&&read.value&&(!read.value.items.length?<p>没有符合条件的有效供应商</p>:<ul aria-label="有效面辅料供应商">{read.value.items.map(item=>(
   <li key={item.supplierId}><Button type="button" label={`${item.name} · ${item.code}`} size="sm" variant="ghost" isDisabled={disabled||choosing} onClick={()=>void select(item)}/><small>{item.supplyScope?.join("、")||"范围未细分"}</small></li>
  ))}</ul>)}
 </Dialog>;
}

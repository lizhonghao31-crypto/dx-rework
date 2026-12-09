import {Button} from '@astryxdesign/core/Button';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import {TextInput} from '@astryxdesign/core/TextInput';
import {DevelopmentMaterialSupplierOptionSchema,type DevelopmentMaterialSupplierOption} from '@dx-rework/contracts/first-development-form';
import {useEffect,useState} from 'react';
import {z} from 'zod';
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {useDebouncedValue} from "./use-debounced-value.js";
const OptionsSchema=z.object({items:z.array(DevelopmentMaterialSupplierOptionSchema)}).strict();
export function DevelopmentMaterialSupplierPicker({disabled,onChoose,onClose}:{
 disabled:boolean;onChoose:(value:DevelopmentMaterialSupplierOption)=>void;onClose:()=>void;
}){
 const [search,setSearch]=useState(''),query=useDebouncedValue(search.trim(),250);
 const [value,setValue]=useState<z.infer<typeof OptionsSchema>|null>(null),[error,setError]=useState<Error|null>(null),[attempt,retry]=useState(0);
 useEffect(()=>{
   const abort=new AbortController();setValue(null);setError(null);
   const path="digital-production/development/material-suppliers?"+new URLSearchParams({q:query});
   void firstDevelopmentExecutionRequest(path,"GET",undefined,undefined,abort.signal).then(x=>{
     if(!abort.signal.aborted)setValue(OptionsSchema.parse(x));
   }).catch(reason=>{if(!abort.signal.aborted)setError(reason);});
   return()=>abort.abort();
 },[query,attempt]);
 const current=search.trim()===query&&value!==null;
 const close=(open:boolean)=>{if(!open)onClose();};
 return <Dialog isOpen onOpenChange={close} purpose="form" width="min(92vw, 520px)" className="dx-designer-astryx development-material-supplier-picker">
  <DialogHeader title="选择面辅料供应商" onOpenChange={close}/>
  <TextInput label="搜索面辅料供应商" value={search} onChange={value=>setSearch(value.slice(0,100))} isDisabled={disabled}/>
  {error&&<p role="alert">{error.message} <Button type="button" label="重试读取" size="sm" onClick={()=>retry(n=>n+1)}/></p>}
  {current&&value&&(!value.items.length?<p>没有符合条件的有效供应商</p>:<ul aria-label="有效面辅料供应商">{value.items.map(item=>(
   <li key={item.supplierId}><Button type="button" label={`${item.name} · ${item.code}`} size="sm" variant="ghost" isDisabled={disabled} onClick={()=>onChoose(item)}/></li>
  ))}</ul>)}
 </Dialog>;
}

import {useEffect,useRef,useState} from 'react';
import {costFeeLabels,CostFeesSchema,type CostFees} from '@dx-rework/contracts/digital-quotation';
import {digitalRequest} from './digital-production-api.js';
import {createClientRequestId} from './client-request-id.js';
import './cost-fee-settings.css';

export function CostFeeSettings({readOnly}:{readOnly:boolean}){
 const [value,setValue]=useState<CostFees|null>(null),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true);
 const pending=useRef(false),key=useRef('');
 const [load,setLoad]=useState(0);
 useEffect(()=>{
  const c=new AbortController();setLoading(true);
  void digitalRequest('cost-fee-settings','GET',undefined,undefined,{signal:c.signal}).then(body=>{
   if(c.signal.aborted)return;
   setValue(CostFeesSchema.parse(body));setNotice('');key.current='';
  }).catch(()=>{if(!c.signal.aborted)setNotice('读取失败，请重新读取。');})
   .finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return ()=>c.abort();
 },[load]);
 const save=async()=>{
  if(readOnly||loading||pending.current||!value)return;
  const checked=CostFeesSchema.safeParse(value);
  if(!checked.success){setNotice('请填写各项金额，最多两位小数。');return;}
  pending.current=true;setLoading(true);key.current||=createClientRequestId();
  try{
   const saved=CostFeesSchema.parse(await digitalRequest('cost-fee-settings','POST',checked.data,key.current));
   setValue(saved);key.current='';setNotice('已保存，仅新款使用本版费用。');
  }catch(e){setNotice(e instanceof Error?e.message:'未收到保存回执，请重新读取核对。');}
  finally{pending.current=false;setLoading(false);}
 };
 return <section className="cost-fee-settings" aria-label="核价默认费用">
  <h3>核价默认费用</h3><p>每件金额（元） · 仅新款带入，已有款和复版沿用原设置。</p>
  {value&&<form onSubmit={e=>{e.preventDefault();void save();}}>
   <div>{costFeeLabels.map(label=><label key={label}>{label}
    <input required inputMode="decimal" disabled={readOnly||loading} value={value.amounts[label]}
     onChange={e=>{key.current='';setNotice('');setValue({...value,amounts:{...value.amounts,[label]:e.target.value}});}}/>
   </label>)}</div>
   {!readOnly&&<button className="r5-primary" type="submit" disabled={loading}>保存默认费用</button>}
  </form>}
  {loading&&<p role="status">处理中…</p>}
  {notice&&<p role="status">{notice}</p>}
  {!loading&&<button type="button" className="r5-link" onClick={()=>setLoad(v=>v+1)}>重新读取</button>}
 </section>;
}

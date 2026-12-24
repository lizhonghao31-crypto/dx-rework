import {useEffect,useState,useRef} from 'react';
import {z} from 'zod';
import {AuxiliaryItemSchema,PackLineSchema,type AuxiliaryItem,type PackInput} from '@dx-rework/contracts/auxiliary-catalog';
import {AuxiliaryCatalogDialog} from './auxiliary-catalog-dialog.js';
import {catalogRequest} from './auxiliary-catalog-api.js';
import {createClientRequestId} from './client-request-id.js';

const list=z.object({customers:z.array(z.object({code:z.string(),name:z.string()})),items:z.array(AuxiliaryItemSchema),
 packs:z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),lines:z.array(PackLineSchema)}))});
type Loaded=z.infer<typeof list>;
type Line=PackInput['lines'][number];
type Picked={item:AuxiliaryItem;part:string;usage:string};
export function MaterialPacks({customerCode,apply}:{customerCode?:string;apply?:(rows:Picked[])=>string}){
 const [customer,setCustomer]=useState(customerCode??''),[data,setData]=useState<Loaded>(),[edit,setEdit]=useState<PackInput>(),
  [extra,setExtra]=useState<AuxiliaryItem[]>([]),[pick,setPick]=useState(false),[busy,setBusy]=useState(false),
  [notice,setNotice]=useState(''),[issue,setIssue]=useState(''),[update,setUpdate]=useState(0);
 const last=useRef({key:'',body:''});
 useEffect(()=>{
  const abort=new AbortController();setData(undefined);
  void catalogRequest('/packs?'+new URLSearchParams({customerCode:customer}),'GET',undefined,undefined,abort.signal)
   .then(r=>{if(!abort.signal.aborted)setData(list.parse(r));}).catch(e=>{if(!abort.signal.aborted)setIssue(e.message);});
  return ()=>abort.abort();
 },[customer,update]);
 const item=(l:Line)=>[...data?.items??[],...extra].find(m=>m.id===l.id);
 function begin(pack?:Loaded['packs'][number],copy=false){
  setNotice('');setIssue('');
  setEdit({customerCode:customer,id:pack&&!copy?pack.id:createClientRequestId(),expectedVersion:copy?0:pack?.version??0,
   name:pack?pack.name+(copy?' 副本':''):'',lines:pack?.lines.map(l=>({...l,version:item(l)?.version??l.version}))??[]});
 }
 async function save(){
  if(busy||!edit)return;
  if(!edit.name.trim()||!edit.lines.length||edit.lines.some(l=>!item(l)||!Number(l.usage))){setIssue('请填写包名，选择有效辅料并填写单件用量');return;}
  const body=JSON.stringify(edit);
  if(body!==last.current.body)last.current={body,key:createClientRequestId()};
  setBusy(true);setIssue('');
  try{await catalogRequest('/packs','POST',edit,last.current.key);setNotice(edit.name+' 已保存');setEdit(undefined);setUpdate(n=>n+1);}
  catch(e){setIssue((e as Error).message);}finally{setBusy(false);}
 }
 function usePack(pack:Loaded['packs'][number]){
  const rows:Picked[]=[];
  for(const l of pack.lines){
   const m=item(l);
   if(!m?.profile||m.profile.units.usage!==l.usageUnit&&l.usageUnit){setIssue('包内辅料已停用或单位变化，请先核对辅料包');return;}
   rows.push({item:m,usage:l.usage,part:l.part});
  }
  setIssue('');setNotice(apply!(rows));
 }
 return <section className="material-packs" aria-label="客户辅料包">
  {!apply&&<div className="material-bar"><label>客户<select disabled={!!edit||busy} value={customer} onChange={e=>{setCustomer(e.target.value);setData(undefined);setIssue('');setNotice('');}}>
   <option value="">请选择客户</option>{data?.customers.map(c=><option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label>
   <button type="button" disabled={!customer||!!edit||!data} onClick={()=>begin()}>新建辅料包</button></div>}
  {notice&&<p role="status">{notice}</p>}{issue&&<p role="alert">{issue}</p>}
  {customer&&data&&!edit&&data.packs.map(pack=><section key={pack.id}>
   <div className="material-bar"><strong>{pack.name}</strong><small>{pack.lines.length} 项 · v{pack.version}</small>
   {apply?<button type="button" onClick={()=>usePack(pack)}>带入{pack.name}</button>:<>
    <button type="button" onClick={()=>begin(pack)}>编辑</button><button type="button" onClick={()=>begin(pack,true)}>复制</button></>}</div>
   <p>{pack.lines.map(l=>[item(l)?.name??'已停用',item(l)?.specification,l.part,l.usage+(l.usageUnit??'')].filter(Boolean).join(' ')).join('、')}</p>
  </section>)}
  {customer&&data&&!edit&&!data.packs.length&&<p>该客户尚未建立辅料包</p>}
  {edit&&<fieldset disabled={busy} className="material-editor">
   <label>包名 *<input value={edit.name} maxLength={100} onChange={e=>setEdit({...edit,name:e.target.value})}/></label>
   <div className="material-pack-table"><table><thead><tr><th>辅料 / 规格</th><th>部位（选填）</th><th>单件用量 *</th><th>操作</th></tr></thead>
    <tbody>{edit.lines.map((l,i)=>{
     const m=item(l);
     const patch=(p:Partial<Line>)=>setEdit({...edit,lines:edit.lines.map(r=>r===l?{...l,...p}:r)});
     return <tr key={i}><td>{m?.name??'已停用'} {m?.specification}</td>
      <td><input aria-label="使用部位" value={l.part} onChange={e=>patch({part:e.target.value})}/></td>
      <td><input aria-label="单件用量" inputMode="decimal" value={l.usage} onChange={e=>patch({usage:e.target.value})}/>{l.usageUnit}</td>
      <td><button type="button" onClick={()=>setEdit({...edit,lines:edit.lines.filter(r=>r!==l)})}>移除</button></td></tr>;
    })}</tbody></table></div>
   <div className="material-bar"><button type="button" onClick={()=>setPick(true)}>选择辅料</button>
   <button type="button" onClick={()=>setEdit(undefined)}>取消</button><button type="button" onClick={()=>void save()}>保存辅料包</button></div>
   {pick&&<AuxiliaryCatalogDialog presentation="page" embeddedPage selectionOnly onClose={()=>setPick(false)} onSelect={m=>{
    if(!m.profile){setIssue('请先补齐该辅料的计价单位和单价');return;}
    setExtra([...extra,m]);setEdit({...edit,lines:[...edit.lines,{id:m.id,version:m.version,part:'',usage:'1',usageUnit:m.profile.units.usage}]});
   }}/>}
  </fieldset>}
 </section>;
}

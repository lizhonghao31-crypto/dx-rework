import {useEffect,useState,useRef} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import {designerAstryxCss} from './designer-astryx.js';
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
export function MaterialPacks({customerCode,prepare}:{customerCode?:string;prepare?:(rows:Picked[])=>{count:number;apply:()=>string}}){
 const [open,setOpen]=useState(false);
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
 function preview(pack:Loaded['packs'][number]){
  const rows:Picked[]=[];
  for(const l of pack.lines){
   const m=item(l);
   if(!m?.profile||m.profile.units.usage!==l.usageUnit&&l.usageUnit)return;
   rows.push({item:m,usage:l.usage,part:l.part});
  }
  return prepare?.(rows);
 }
 const body=<section className="material-packs dx-designer-astryx" aria-label="客户辅料包">
  <style data-designer-style="astryx-v0.7.16">{designerAstryxCss}</style>
  {!prepare&&<div className="material-bar"><label>客户<select disabled={!!edit||busy} value={customer} onChange={e=>{setCustomer(e.target.value);setData(undefined);setIssue('');setNotice('');}}>
   <option value="">请选择客户</option>{data?.customers.map(c=><option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label>
   <Button type="button" label="新建辅料包" variant="primary" isDisabled={!customer||!!edit||!data} onClick={()=>begin()}/></div>}
  {!prepare&&notice&&<p role="status">{notice}</p>}{issue&&<p role="alert">{issue}</p>}
  {prepare&&!data&&!issue&&<small role="status">正在读取辅料包…</small>}
  {prepare&&<small>只带入本单缺少的辅料，已修改的用量、供应商和单价保持不变。</small>}
  {customer&&data&&!edit&&data.packs.map(pack=>{
   const addition=prepare&&preview(pack);
   return <section key={pack.id} className={prepare?'material-pack-choice':undefined}>
    <div><div className="material-bar"><strong>{pack.name}</strong><small>{pack.lines.length} 项 · v{pack.version}</small></div>
     <p>{pack.lines.map(l=>[item(l)?.name??'已停用',item(l)?.specification,l.part,l.usage+(l.usageUnit??'')].filter(Boolean).join(' ')).join('、')}</p>
     {prepare&&(addition?<small>已选 {pack.lines.length-addition.count} 项，新增 {addition.count} 项</small>:
      <small role="alert">包内辅料已停用或单位变化，请先核对辅料包</small>)}
    </div>
    {prepare?<Button type="button" aria-label={'带入'+pack.name} isDisabled={!addition?.count}
     label={!addition?'待核对':addition.count?'加入 '+addition.count+' 项':'已全部选用'} variant="secondary"
     onClick={()=>{if(addition){setIssue('');setNotice(addition.apply());setOpen(false);}}}/>:<div className="material-bar">
     <Button type="button" label="编辑" variant="secondary" onClick={()=>begin(pack)}/>
     <Button type="button" label="复制" variant="secondary" onClick={()=>begin(pack,true)}/></div>}
   </section>;
  })}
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
  </fieldset>}
 </section>;
 if(!prepare)return <>{body}
   {pick&&edit&&<AuxiliaryCatalogDialog presentation="page" embeddedPage selectionOnly onClose={()=>setPick(false)} onSelect={m=>{
    if(!m.profile){setIssue('请先补齐该辅料的计价单位和单价');return;}
    setExtra([...extra,m]);setEdit({...edit,lines:[...edit.lines,{id:m.id,version:m.version,part:'',usage:'1',usageUnit:m.profile.units.usage}]});
   }}/>}
 </>;
 return <div className="material-pack-panel">
   <Button type="button" label="带入客户辅料包" variant="primary" onClick={()=>{setNotice('');setOpen(true);}}/>
   {notice&&<small role="status">{notice}</small>}
   {open&&<Dialog isOpen className="dx-designer-astryx material-pack-dialog" width="min(94vw, 740px)" onOpenChange={setOpen}>
    <DialogHeader title={customer+' · 选择辅料包'} onOpenChange={setOpen}/>
    {body}
   </Dialog>}
 </div>;
}

import {cachedVerifiedSession} from './auth-session.js';
import {designerAstryxCss} from './designer-astryx.js';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Button} from '@astryxdesign/core/Button';
import type {AdvanceRequest} from '@dx-rework/contracts/production-readiness';
import './purchase-plan.css';
import {TodoReadBoundary,useTodoContentRead} from './todo-content-read.js';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {costLayout,quotationExact,type CostReview,type CostReviewHeader} from '@dx-rework/contracts/digital-quotation';
import {fixedRatio} from '@dx-rework/contracts/auxiliary-catalog';
import {budgetDisplayAmount as money,calculateBudget,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest} from './digital-production-api.js';
import {createClientRequestId} from './client-request-id.js';
import './cost-reviews.css';

const urls=createWebUrls(import.meta.env.BASE_URL);
const base='cost-reviews';
const state={pending:'待审核',approved:'已通过',returned:'已退回'};
const financeView=()=>{
 const session=cachedVerifiedSession();
 const user=session&&session!=='denied'?session.user:undefined;
 return !!(user?.isRoot||user?.businessRoles?.includes('finance_director')&&user.capabilities.includes('cost_sheet:review'));
};
const stage=(r:CostReviewHeader)=>r.status==='pending'&&r.financeApprovedAt?'待伍云峰终审':state[r.status];
const endpoint=(id:string,file:string)=>urls.apiUrl(`digital-production/${base}/${id}/${file}`);
const message=(e:unknown)=>e instanceof Error?e.message:'读取失败，请刷新重试';

function Sheet({review}:{review:CostReview}){
 return <table className="cr-sheet" aria-label="送审版成本核价单">
  <colgroup>{[10,14,8,7,10,8,8,6,6,8,15].map((width,i)=><col key={i} style={{width:width+'%'}}/>)}</colgroup>
  <tbody>{costLayout(review).map((row,i)=><tr key={i}>{row.map((cell,j)=>
   <td key={j} data-cell={cell.kind} colSpan={cell.span} rowSpan={cell.kind==='image'?5:1}>
    {cell.kind==='image'&&review.snapshot.image?<img alt="送审款图" src={endpoint(review.id,'image')}/>:cell.text}
   </td>)}</tr>)}</tbody>
 </table>;
}

// Derive the screen breakdown from the submitted rows, using the same PO weighting
// and unit conversion as the workbook. Never recalculate the confirmed sale price.
function reviewBreakdown(s:CostReview['snapshot']){
 const sum=(rows:BudgetRow[])=>calculateBudget({rows,freight:'0',cm:'0',salePrice:''},
  s.pieces?{quantity:s.pieces,total:'0'}:undefined);
 const raw=(r:BudgetRow)=>r.section!=='外发工序'||r.category==='另加损耗';
 return {raw:sum(s.rows.filter(raw)).cost,other:sum(s.rows.filter(r=>!raw(r))).cost,
  lines:s.rows.map(row=>({row,...sum([row])}))};
}
function ReviewBody({data,select,selected}:{data:CostReview;select:((id:string)=>void)|undefined;selected:string}){
 const s=data.snapshot,{raw,other,lines}=useMemo(()=>reviewBreakdown(s),[s]);
 const tax=s.taxBasis==='includes_tax';
 const withinPrice=quotationExact(s.orderCost??s.cost)<=quotationExact(s.net)*BigInt(s.pieces??1);
 return <>
  <section aria-label="送审金额" className="cr-overview">
   <header><strong>核价 v{data.revision} · {stage(data)}</strong>
    <span>客户确认 · {tax?'含税':'不含税'} ¥{tax?s.gross?money(s.gross):'—':money(s.net)} / 件 · 税率 {s.rate?s.rate+'%':'—'}</span></header>
   <dl><div><dt>不含税售价</dt><dd>¥{money(s.net)}</dd><small>含税价 {s.gross?'¥'+money(s.gross):'—'}</small></div>
    <div><dt>单件成本</dt><dd>¥{money(s.cost)}</dd><small>{s.sheet.loss?'含另加损耗 ¥'+money(s.sheet.loss):'未另加损耗'}</small></div>
    <div><dt>单件利润</dt><dd>¥{money(s.profit)}</dd><small>成本利润率 {s.profitRate?money(s.profitRate)+'%':'—'}</small></div>
    <div><dt>整单成本</dt><dd>{s.orderCost?'¥'+money(s.orderCost):'—'}</dd>
     <small>{s.pieces?s.pieces+' 件 · '+s.lines.map(l=>l.color+' '+l.quantity).join(' / '):'未下单 · 按单件核价'}</small></div>
   </dl>
   <div className="cr-basis"><span>{withinPrice&&<b>未超过客户未税价</b>}原料 ¥{money(raw)} · 其他费用 ¥{money(other)}</span>
    <details><summary>客户确认报价 v{data.confirmationVersion} 依据</summary>
     <p>报价倍率 {s.multiplier?money(s.multiplier)+'%':'—'} · {new Date(s.confirmedAt).toLocaleString('zh-CN')} · {s.evidence}</p></details>
   </div>
  </section>
  {data.financeApprovedAt&&<p>财务初审通过 · {new Date(data.financeApprovedAt).toLocaleString('zh-CN')} · {data.status==='pending'?'等待伍云峰终审':data.status==='returned'?'终审退回':'终审通过'}</p>}
  {data.previous&&<p>上版 v{data.previous.revision} · {state[data.previous.status]}
   {data.previous.reason&&' · '+data.previous.rowName+' · '+data.previous.reason}
   {'　'}成本 {money(data.previous.cost)} → {money(data.cost)} 元/件 · 未税价 {money(data.previous.net)} → {money(data.net)} 元/件</p>}
  {data.reason&&<p className="cr-reason">退回 · {data.rowName} · {data.reason}</p>}
  <section className="cr-rows">
   <header><strong>核价明细 · 只读</strong><small>{s.lines.length?s.lines.map(l=>l.poNumber+' · '+l.color+' '+l.quantity+' 件').join(' / '):s.colors}</small></header>
   <div className="cr-scroll" tabIndex={0} role="region" aria-label="核价明细">
    <table className="cr-sheet cr-lines" aria-label="送审版成本核价单">
     <thead><tr>{['项目','依据','适用范围','单件用量','本轮单价','计入单件成本','整单金额'].map(label=><th key={label}>{label}</th>)}</tr></thead>
     <tbody>{lines.map(({row,cost,orderCost})=>{
      const m=s.sheet.materials[row.rowId],b=row.unitBasis,prices=row.poPrices;
      const name=row.category==='IE加工'?'车缝':row.name;
      const source=m?.group??(row.category==='尾部'||row.category==='IE加工'?'IE 报价':row.category);
      const scope=prices??row.productionScope?.lines;
      return <tr key={row.rowId} className={selected===row.rowId?'cr-selected':undefined}>
       <th scope="row">{select?<button type="button" title="选中这行退回" onClick={()=>select(row.rowId)}>{name}</button>:name}
        <small>{[m?.composition,m?.color,row.specification].filter(Boolean).join(' · ')}</small></th>
       <td>{source}<small>{row.supplier}</small></td>
       <td>{scope?scope.map(l=><small key={l.lineId}>{l.poNumber} · {l.color} {l.quantity} 件</small>):s.pieces?'全单':'按单件'}</td>
       <td>{row.consumption} {b?.usage??row.unit}
        {b&&b.purchase!==b.stock&&<small>1{b.purchase} = {b.stockPerPurchase??fixedRatio(b.purchase,b.stock)??'—'}{b.stock}</small>}
        {b&&b.stock!==b.usage&&<small>1{b.stock} = {b.usagePerStock??fixedRatio(b.stock,b.usage)??'—'}{b.usage}</small>}</td>
       <td>{prices?prices.map(l=><small key={l.lineId}>{l.poNumber} · {l.color} {l.unitPrice} / {row.unit}</small>):row.unitPrice+' / '+row.unit}</td>
       <td><b>{money(cost)}</b></td><td>{s.pieces&&orderCost?money(orderCost):'—'}</td>
      </tr>;
     })}</tbody>
    </table>
   </div>
  </section>
 </>;
}

function Detail({data,refresh}:{data:CostReview;refresh:(r:CostReview)=>void}){
 const [selected,setSelected]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[image,setImage]=useState<boolean|null>(data.snapshot.image?null:true);
 const lock=useRef(false),box=useRef<HTMLTextAreaElement>(null);
 const read=useTodoContentRead({routeName:'cost_review',entityId:data.id},true);
 const pending=data.status==='pending'&&data.active&&!!data.actionStage;
 const final=data.actionStage==='owner';
 const decide=async(action:'approve'|'return')=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const result=await digitalRequest<CostReview>(base+'/'+data.id+(final?'/final-decision':'/decision'),'POST',
    action==='return'?{action,rowId:selected,reason}:{action},createClientRequestId());
   refresh(result);
   if(result.status!==(action==='approve'?(final?'approved':'pending'):'returned'))setError('本单已办理，已显示实际结果。');
  }catch(e){setError(message(e));}
  finally{setBusy(false);lock.current=false;}
 };
 const choose=(id:string)=>{setSelected(id);requestAnimationFrame(()=>box.current?.focus());};
 const [print,setPrint]=useState(false);
 useEffect(()=>{
  if(!print)return;
  const clear=()=>setPrint(false);
  window.addEventListener('afterprint',clear);
  let active=true;
  const img=document.querySelector<HTMLImageElement>('.cr-print img');
  Promise.resolve(img?.decode()).then(()=>{if(active)window.print();}).catch(()=>{clear();setError('请重新读取款图后打印');});
  return ()=>{active=false;window.removeEventListener('afterprint',clear);};
 },[print]);
 const s=data.snapshot;
 return <article ref={read} className="cr-detail cr-review dx-designer-astryx">
  <header className="cr-identity">
   {s.image&&<img alt="送审款图" src={endpoint(data.id,'image')} onLoad={()=>setImage(true)} onError={()=>setImage(false)}/>}
   <div><strong>{s.style}</strong><small>{[s.number!==s.style?s.number:'',s.customer,s.name,s.boardType,'第 '+s.sheet.roundNumber+' 轮',
    new Date(data.submittedAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})].filter(Boolean).join(' · ')}</small></div>
   {financeView()&&<><a download href={endpoint(data.id,'excel')}>导出 Excel</a>
   <Button variant="secondary" label="打印内部 A4" isDisabled={!image} onClick={()=>setPrint(true)}/></>}
  </header>
  {image===false&&<p role="alert">本版款图读取失败，请重新读取。</p>}
  <ReviewBody data={data} selected={selected} select={pending?choose:undefined}/>
  {data.status==='pending'&&!data.active&&<p>原单已暂停或取消，仅可查看。</p>}
  {pending&&<fieldset disabled={busy} className="cr-action">
   <select aria-label="退回明细" value={selected} onChange={e=>setSelected(e.target.value)}>
    <option value="">选择需退回的行</option>
    {data.snapshot.rows.map((row,i)=><option key={row.rowId} value={row.rowId}>{i+1} · {row.name} {row.specification}</option>)}
   </select>
   {selected&&<textarea ref={box} placeholder="写明这一行需要修改的原因" aria-label="退回原因" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/>}
   <Button variant="secondary" label="退回设计师" isDisabled={busy||!selected||!reason.trim()} onClick={()=>void decide('return')}/>
   <Button variant="primary" label={final?'终审通过':'初审通过'} isDisabled={busy||Boolean(selected)} onClick={()=>void decide('approve')}/>
  </fieldset>}
  {error&&<p role="alert">{error}</p>}
  {print&&createPortal(<div className="cr-print"><Sheet review={data}/></div>,document.body)}
 </article>;
}

type Contact=AdvanceRequest&{active:boolean};
function AdvanceDetail({data,refresh}:{data:Contact;refresh:(r:Contact)=>void}){
 const [reason,write]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const read=useTodoContentRead({routeName:'cost_review',entityId:data.id},true);
 const decide=async(action:'approve'|'return')=>{
  setBusy(true);setError('');
  try{
   const result=await digitalRequest<Contact>(base+'/advances/'+data.id+'/decision','POST',action==='return'?{action,reason}:{action},createClientRequestId());
   refresh(result);
   if(result.status!==(action==='approve'?'approved':'returned'))setError('已显示其他财务先办理的结果');
  }catch(e){setError(message(e));}finally{setBusy(false);}
 };
 return <article className="cr-detail pp" ref={read}>
  <header><strong>预投料联系单 · {data.number!==data.style&&data.number+' · '}{data.style} · v{data.revision}</strong><span>{state[data.status]}</span></header>
  <div className="pp-summary"><div>未税合计<b>¥{money(data.total)}</b></div>
   <div>跟单<b>{data.applicant}</b></div><div>申请日期<b>{new Date(data.submittedAt).toLocaleDateString()}</b></div></div>
  <p>提前投料原因 · {data.reason}</p>
  <div className="pp-flow"><table><thead><tr><th>物料 / 规格</th><th>供应商</th><th>数量</th><th>未税单价</th><th>未税金额</th></tr></thead>
   <tbody>{data.rows.map(x=><tr key={x.materialId}><th>{x.name} {x.color} {x.specification}</th><td>{x.supplier}</td>
    <td data-label="数量">{x.quantity}{x.unit}</td><td data-label="未税单价">¥{money(x.price)}/{x.unit}</td>
    <td data-label="未税金额"><b>¥{money(x.amount)}</b></td></tr>)}</tbody></table></div>
  {data.returnReason&&<p>退回原因 · {data.returnReason}</p>}
  {error&&<p role="alert">{error}</p>}
  {data.status==='pending'&&data.active&&<>
   <textarea aria-label="退回原因" maxLength={500} value={reason} placeholder="退回时填写原因" onChange={e=>write(e.target.value)}/>
   <footer><span>仅批准本次提前采购</span>
    <button disabled={busy||!reason.trim()} onClick={()=>void decide('return')}>退回跟单</button>
    <button disabled={busy||!!reason.trim()} onClick={()=>void decide('approve')}>审核通过</button></footer></>}
 </article>;
}

export default function CostReviews(){return <TodoReadBoundary><CostDirectory/></TodoReadBoundary>;}
function CostDirectory(){
 const [id,setId]=useState(()=>new URLSearchParams(location.search).get('review')??'');
 const [status,setStatus]=useState<CostReviewHeader['status']>('pending'),[q,setQ]=useState('');
 const [advance,setAdvance]=useState(false);
 const [items,setItems]=useState<(CostReviewHeader|Contact)[]>([]),[detail,setDetail]=useState<CostReview|Contact|null>(null);
 const [error,setError]=useState(''),[refresh,setRefresh]=useState(0),[loaded,setLoaded]=useState(false);
 useEffect(()=>{
  let active=true;
  setLoaded(false);setError('');setDetail(null);setItems([]);
  const query=id?digitalRequest<CostReview|Contact>(base+'/'+id).then(r=>{if(active&&r.id===id)setDetail(r);}):
   digitalRequest<(CostReviewHeader|Contact)[]>(base+(advance?'/advances':'')+'?'+new URLSearchParams({q,status})).then(r=>{if(active)setItems(r);});
  query.catch(e=>{if(active)setError(message(e));}).finally(()=>{if(active)setLoaded(true);});
  return ()=>{active=false;};
 },[id,status,q,refresh,advance]);
 const open=(review:string)=>{
  const url=new URL(location.href);
  url.searchParams.delete('todo');
  if(review)url.searchParams.set('review',review);else url.searchParams.delete('review');
  history.replaceState(history.state,'',url);setId(review);
 };
 return <main className="cr">
  <header className="cr-tools dx-designer-astryx">
   <style>{designerAstryxCss}</style>
   <h1>成本核价审核</h1>
   {id?<Button variant="secondary" label="返回核价列表" onClick={()=>{setAdvance(!!detail&&'applicant' in detail);open('');}}/>:<>
    {financeView()&&<div role="group" aria-label="单据类型">
     <Button label="核价单" variant={!advance?'primary':'secondary'} aria-pressed={!advance} onClick={()=>{setAdvance(false);setQ('');}}/>
     <Button label="预投料联系单" variant={advance?'primary':'secondary'} aria-pressed={advance} onClick={()=>{setAdvance(true);setQ('');}}/>
    </div>}
    <div role="group" aria-label="审核状态">
     {(Object.keys(state) as CostReviewHeader['status'][]).map(key=><Button key={key} label={state[key]}
      variant={status===key?'primary':'secondary'} aria-pressed={status===key} onClick={()=>setStatus(key)}/>)}
    </div>
    <TextInput label="搜索核价单" isLabelHidden containerClassName="cr-query" placeholder={advance?'单号、款号、跟单':'单号、款号、客户'}
     ref={input=>{if(input)input.maxLength=100;}} value={q} onChange={setQ}/>
   </>}
   <Button variant="secondary" label="重新读取" onClick={()=>setRefresh(n=>n+1)}/>
  </header>
  {error?<p role="alert">{error}</p>:!loaded?<p>正在读取…</p>:!id?
   items.length?items.map(r=>'applicant' in r?<button className="cr-row" key={r.id} onClick={()=>open(r.id)}>
    <strong>{r.number!==r.style&&r.number+' · '}{r.style} · v{r.revision}</strong><span>{r.applicant} · {r.rows.length} 项</span><span>未税 ¥{money(r.total)}</span>
    <span>{new Date(r.submittedAt).toLocaleString()} · 查看 →</span></button>:<button className="cr-row" key={r.id} onClick={()=>open(r.id)}>
    <strong>{r.style} · v{r.revision}</strong><span>{r.customer} · {r.pieces?r.pieces+' 件':'按单件'}</span>
    <span>{stage(r)} · 成本 ¥{money(r.cost)} · 未税 ¥{money(r.net)}</span><span>{new Date(r.submittedAt).toLocaleString()} · 查看 →</span>
   </button>):<p>没有符合条件的核价单</p>:detail&&detail.id===id&&('applicant' in detail?<AdvanceDetail key={id} data={detail} refresh={r=>{setDetail(r);setStatus(r.status);}}/>:<Detail key={id} data={detail} refresh={r=>{setDetail(r);setStatus(r.status);}}/>)}
 </main>;
}

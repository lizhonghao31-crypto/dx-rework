import {C2PreparationMaterialPanel} from "./c2-preparation-material-panel.js";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {createWebUrls} from "../url-contract.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";
import {formalCompanyNodes,FormalOrderCommandSchema,type FormalOrderCommand,type FormalOrderReceipt,type FormalTimingCheck} from "@dx-rework/contracts/first-development-formal";
import {initialCustomerOrderInput,type InitialCustomerOrderDraft} from "@dx-rework/contracts/first-development-calendar";
import type {DevelopmentSheet} from "@dx-rework/contracts/first-development-form";
import type {OrderTimeRule} from "@dx-rework/contracts/first-development-order-time";
import type {BudgetDocument,BudgetRow} from "@dx-rework/contracts/first-development-budget";
import {calculateQuotationPricing} from "@dx-rework/contracts/first-development-quotation";

const urls=createWebUrls(import.meta.env.BASE_URL);
const locationFor=(q:Record<string,string>)=>urls.pageUrl("ui/digital-production")+"?"+new URLSearchParams(q);
const api=<T,>(path:string,method="GET",body?:unknown,key?:string,signal?:AbortSignal)=>
 firstDevelopmentExecutionRequest<T>("digital-production/"+path,method,body,key,signal);
const message=(error:unknown)=>error instanceof Error?error.message:"操作未完成，请重新读取原单";
const sourcePath=(sourceId:string)=>"sources/"+encodeURIComponent(sourceId);
const data=(event:FormEvent<HTMLFormElement>)=>{
 event.preventDefault();
 const values=new FormData(event.currentTarget);return (key:string)=>String(values.get(key)??"").trim();
};
const todayLocalInput=()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const decimalPattern="[0-9]+([.][0-9]+)?";

type Context={sourceVersion:number;serverToday:string;order:FormalOrderReceipt|null;preparationMaterialEnabled?:boolean;pending:{id:string;version:number}|null};
type Brand={code:string;name:string;productGroups:InitialCustomerOrderDraft["productGroup"][];defaultMerchandiserId:string|null};

export function ConfirmCustomerOrder({sheet,customers}:{sheet:DevelopmentSheet;customers:Brand[]}){
 const prior=sheet.document?.customerOrderDraft?.order;
 const [expanded,setExpanded]=useState(false),[ctx,setCtx]=useState<Context|null>(null),[receipt,setReceipt]=useState<FormalOrderReceipt|null>(null);
 const [materialEnabled,setMaterialEnabled]=useState(false);
 const [requestId,setRequestId]=useState<string|null>(null),[lineCount,setLineCount]=useState(1);
 const [sizeCount,setSizeCount]=useState<Record<number,number>>({0:1}),[check,setCheck]=useState<FormalTimingCheck|null>(null);
 const [pending,setPending]=useState<FormalOrderCommand|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const keys=useRef<{confirm?:string;request?:string}>({});
 const src=sourcePath(sheet.sourceId);
 useEffect(()=>{
  if(!expanded)return;
  const c=new AbortController();
  void api<Context>(src+"/formal-order","GET",undefined,undefined,c.signal)
   .then(v=>{setCtx(v);setReceipt(v.order);setMaterialEnabled(v.preparationMaterialEnabled===true);setRequestId(v.pending?.id??null);})
   .catch(e=>{if(!c.signal.aborted)setError(message(e));});
  return()=>c.abort();
 },[expanded,src]);
 const make=(value:(key:string)=>string)=>{
  if(!prior||!ctx||!sheet.designStyleNo)return;
  const brand=customers.find(c=>c.code===value("customer")),customerDate=value("contract-date")||null;
  const order:InitialCustomerOrderDraft={...prior,customerCode:value("customer"),designStyleNo:sheet.designStyleNo,
   temporaryStyleNo:prior.temporaryStyleNo||null,orderDate:value("order-date"),contractDeliveryDate:customerDate,
   ...(brand?{primaryMerchandiserId:brand.defaultMerchandiserId}:{}),requiresColorMatching:false,
   lines:Array.from({length:lineCount},(_,i)=>({poNumber:value("po-"+i)||null,formalStyleNo:null,temporaryStyleNo:null,color:value("color-"+i),colorForeign:null,
    deliveryDate:customerDate,sizes:Array.from({length:sizeCount[i]??1},(_,j)=>({size:value(`size-${i}-${j}`),quantity:value(`quantity-${i}-${j}`)}))}))};
  return FormalOrderCommandSchema.parse({expectedSourceVersion:ctx.sourceVersion,order:{...initialCustomerOrderInput(order),
   productionPlanning:{craftSteps:[],preshrink:value("preshrink")==="yes"}}});
 };
 async function preview(e:FormEvent<HTMLFormElement>){
  const values=data(e);setBusy(true);setError("");
  try{const command=make(values);if(!command)return;const c=await api<FormalTimingCheck>(src+"/formal-order/check","POST",command);
   setPending(command);setCheck(c);keys.current={};}catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function confirmFormalOrder(){
  if(!pending)return;setBusy(true);setError("");
  try{const key=keys.current.confirm??=createClientRequestId();const next=await api<FormalOrderReceipt&{preparationMaterialEnabled?:boolean}>(src+"/confirm","POST",pending,key);setReceipt(next);setMaterialEnabled(next.preparationMaterialEnabled===true);}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function requestTime(e:FormEvent<HTMLFormElement>){
  const values=data(e);if(!pending||!check)return;setBusy(true);setError("");
  try{const key=keys.current.request??=createClientRequestId();
   setRequestId((await api<{requestId:string}>(src+"/formal-order/time-request","POST",{...pending,fingerprint:check.fingerprint,reason:values("reason")},key)).requestId);}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 return <section aria-label="正式下单">
  {!expanded?<Button type="button" onClick={()=>setExpanded(true)}>客户确认下单</Button>:<h2>客户确认下单</h2>}
  {error&&<p role="alert">{error}</p>}
  {receipt?<><p role="status">正式母单已确认</p><p>逐 PO 已锁定，母单 {receipt.productionOrderId}</p>
   <ul>{receipt.lines.map(l=><li key={l.lineId}>{l.poNumber??"原款号"} · {l.color} · {l.quantity} 件 · {l.customerDate}</li>)}</ul>
   {materialEnabled&&<C2PreparationMaterialPanel key={sheet.sourceId} target={{kind:"source",id:sheet.sourceId}}/>}
   <a href={locationFor({workspace:"quotation",source:sheet.sourceId})}>打开原报价与预算</a></>:null}
  {!receipt&&requestId?<p role="status">正式时效申请待办理。<a href={locationFor({formalTimeRequest:requestId})}>打开原正式时效审批</a></p>:null}
  {!receipt&&!requestId&&expanded&&ctx&&prior&&<form onSubmit={e=>void preview(e)} onChange={()=>{setCheck(null);setPending(null);}}>
   <fieldset disabled={busy}><legend>同一开发来源的正式订购资料</legend>
    <label>正式客户<select required name="customer" defaultValue={prior.customerCode}><option value="">请选择</option>
     {customers.filter(c=>!prior.customerCode||c.code===prior.customerCode).filter(c=>c.productGroups.includes(prior.productGroup)).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
    <label>客户下单日期<input required type="date" max={ctx.serverToday} name="order-date" defaultValue={ctx.serverToday}/></label>
    <label>客户合同交期<input required type="date" name="contract-date"/></label>
    <label>是否预缩<select required name="preshrink" defaultValue=""><option value="">请选择</option><option value="yes">需要预缩</option><option value="no">无需预缩</option></select></label>
    <p>同一合同的所有 PO 共用客户合同交期。本次范围为无二次工艺、不对色的首轮开发来源。</p>
    {Array.from({length:lineCount},(_,i)=><fieldset key={i}><legend>第 {i+1} 个 PO</legend>
      <label>PO {i+1} 正式款号<input name={"po-"+i} maxLength={100}/></label>
      <label>PO {i+1} 颜色<input name={"color-"+i} required maxLength={100}/></label>
      {Array.from({length:sizeCount[i]??1},(_,j)=><div key={j}>
       <label>PO {i+1} 尺码 {j+1}<input name={`size-${i}-${j}`} required maxLength={100}/></label>
       <label>PO {i+1} 件数 {j+1}<input name={`quantity-${i}-${j}`} required type="number" step="1" min="1" max="10000000"/></label>
      </div>)}
      {(sizeCount[i]??1)<50&&<Button type="button" onClick={()=>{setCheck(null);setPending(null);setSizeCount(x=>({...x,[i]:(x[i]??1)+1}));}}>增加尺码</Button>}
     </fieldset>)}
    {lineCount<50&&<Button type="button" onClick={()=>{setCheck(null);setPending(null);setLineCount(n=>n+1);}}>增加 PO</Button>}
    <Button type="submit" variant="primary">核算正式下单时效</Button>
   </fieldset>
  </form>}
  {check&&!receipt&&!requestId&&<section aria-label="正式时效结果">
    <p role="status">{check.feasibility==="sufficient"?"正式逐 PO 时效充足":check.feasibility==="insufficient"?"正式逐 PO 时效不足":"正式时效依据不齐"}</p>
    {check.coverage.length>0&&<ul>{check.coverage.map(c=><li key={c}>{c}</li>)}</ul>}
    {check.feasibility==="sufficient"&&<Button type="button" disabled={busy} variant="primary" onClick={()=>void confirmFormalOrder()}>确认正式下单</Button>}
    {check.feasibility==="insufficient"&&<form onSubmit={e=>void requestTime(e)}><fieldset disabled={busy}>
     <label>正式时效申请原因<input name="reason" required maxLength={1000}/></label><Button type="submit">提交正式时效申请</Button></fieldset></form>}
  </section>}
 </section>;
}

type FormalSettings={version:number;nodes:Record<string,OrderTimeRule>|null;customers:Array<{code:string;name:string;defaultMerchandiserId:string|null}>;
 merchandisers:Array<{id:string;name:string}>;requests:Array<{id:string;styleNo:string}>;canSetDefault:boolean};
export function FormalOrderSettingsPage(){
 const [value,setValue]=useState<FormalSettings|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(""),[error,setError]=useState("");
 const refresh=()=>api<FormalSettings>("formal-order-settings").then(setValue);
 useEffect(()=>{void api<FormalSettings>("formal-order-settings").then(setValue).catch(e=>setError(message(e)));},[]);
 async function save(e:FormEvent<HTMLFormElement>){
  const get=data(e);if(!value)return;setBusy(true);setError("");
  try{
   const nodes=Object.fromEntries(formalCompanyNodes.map(([key,,,kind])=>[key,{kind,
    minutes:kind==="event"||kind==="date"||kind==="offset"?0:Number(get(key+"-minutes")),
    calendar:get(key+"-calendar")||null,...(kind==="offset"?{days:Number(get(key+"-days"))}:{}),reminder:{enabled:false,percent:70}}]));
   await api("formal-order-settings","PUT",{expectedVersion:value.version,nodes,reason:get("reason")},createClientRequestId());
   await refresh();setStatus("正式订单公司时效已保存。");
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function setPrimary(e:FormEvent<HTMLFormElement>){
  const get=data(e);setBusy(true);setError("");
  try{await api("customers/"+encodeURIComponent(get("customer"))+"/default-merchandiser","PUT",{merchandiserId:get("merch")},createClientRequestId());
   await refresh();setStatus("客户默认主跟单已保存，不变更已下单记录。");}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 return <Surface className="admin-card"><h1>正式订单公司时效</h1>
  {error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
  {value&&<form key={value.version} onSubmit={e=>void save(e)}><fieldset disabled={busy}><legend>正式逐 PO 适用原节点</legend>
   {formalCompanyNodes.map(([key,label,,kind])=>{const rule=value.nodes?.[key];return <fieldset key={key}><legend>{label}</legend>
    {kind==="work"||kind==="forecast"?<>
     <label>{label}分钟<input required type="number" min="0" max="525600" name={key+"-minutes"} defaultValue={rule?.minutes??""}/></label>
     <label>{label}日历<select name={key+"-calendar"} defaultValue={rule?.calendar??"continuous"}>
      <option value="continuous">连续</option><option value="natural_days">自然日</option><option value="beijing_sunday_excluded">北京时间周日除外</option></select></label>
    </>:kind==="offset"?<label>{label}<input required type="number" min="0" max="365" name={key+"-days"} defaultValue={rule?.kind==="offset"?rule.days??"":""}/></label>:<p>按原事件或目标日期登记，不另计工时。</p>}
   </fieldset>;})}
   <label>正式时效设置原因<input name="reason" required maxLength={300}/></label><Button type="submit">保存正式时效设置</Button>
  </fieldset></form>}
  {value&&value.requests.length>0&&<section aria-label="待办理正式时效"><h2>待办理正式时效申请</h2>
   <ul>{value.requests.map(r=><li key={r.id}><a href={locationFor({formalTimeRequest:r.id})}>{r.styleNo} · 打开原申请</a></li>)}</ul></section>}
  {value?.canSetDefault&&<form onSubmit={e=>void setPrimary(e)}><fieldset disabled={busy}><legend>客户默认主跟单</legend>
   <label>设置的客户<select required name="customer" defaultValue=""><option value="">请选择</option>{value.customers.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
   <label>默认主跟单<select required name="merch" defaultValue=""><option value="">请选择</option>{value.merchandisers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <Button type="submit">保存客户主跟单</Button>
  </fieldset></form>}
 </Surface>;
}
type Request={sourceId:string;version:number;state:string;reason:string;check:FormalTimingCheck;canApply:boolean;canWithdraw:boolean};
export function FormalTimeRequestPage({requestId}:{requestId:string}){
 const [value,setValue]=useState<Request|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const path="formal-order/time-requests/"+encodeURIComponent(requestId);
 useEffect(()=>{void api<Request>(path).then(setValue).catch(e=>setError(message(e)));},[path]);
 async function apply(e:FormEvent<HTMLFormElement>,action:string){
  const get=data(e);setBusy(true);setError("");
  try{await api(path+"/"+action,"POST",{expectedVersion:value?.version,reason:get("reason")},createClientRequestId());setValue(await api<Request>(path));}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 return <Surface className="admin-card"><h1>正式下单时效审批</h1>{error&&<p role="alert">{error}</p>}
 {value&&<><p>原申请：{value.reason}</p><p role="status">{value.state==="applied"?"正式时效批准并已确认母单":value.state==="withdrawn"?"已撤回":"待处理"}</p>
 {value.check.lines.map(l=><p key={l.position}>PO {l.position} · 目标 {l.goal} · 不足 {l.lateMinutes} 分钟</p>)}
 {value.canApply&&<form onSubmit={e=>void apply(e,"apply")}><label>正式批准原因<input name="reason" required maxLength={1000}/></label>
  <Button type="submit" disabled={busy}>批准并确认正式母单</Button></form>}
 {value.canWithdraw&&<form onSubmit={e=>void apply(e,"withdraw")}><label>撤回正式申请原因<input name="reason" required maxLength={1000}/></label>
  <Button type="submit" disabled={busy}>撤回正式时效申请</Button></form>}
 </>}</Surface>;
}

type Quote={productionOrderId:string;orderVersion:number;styleNo:string;serverToday:string;version:number;confirmedVersion:number|null;
 customerCode:string|null;permissions:{designer:boolean;ie:boolean;merch:boolean;root:boolean;full:boolean};
 rows:BudgetRow[];materialUnitChoices:Array<{rowId:string;pricingUnit:string;artifactId:string;artifactVersion:number}>;ieRowId:string|null;ieAssigneeId:string|null;people:Array<{id:string;name:string}>;quoteUnitCost:string|null;
 canStartSourcing?:boolean;preparationMaterialEnabled?:boolean;
 budget:null|{version:number;status:"draft"|"published";document:BudgetDocument;quoteVersion:number;publishedAt:string|null}};
export function FormalQuotationWorkspace({sourceId}:{sourceId:string|null}){
 const [quote,setQuote]=useState<Quote|null>(null),[items,setItems]=useState<Array<{sourceId:string;styleNo:string}>>([]);
 const [error,setError]=useState(""),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
 const path=sourceId?sourcePath(sourceId)+"/quotation":null;
 useEffect(()=>{
  const c=new AbortController();
  if(path)void api<Quote>(path,"GET",undefined,undefined,c.signal).then(setQuote).catch(e=>{if(!c.signal.aborted)setError(message(e));});
  else void api<{items:typeof items}>("quotations","GET",undefined,undefined,c.signal).then(v=>setItems(v.items)).catch(e=>{if(!c.signal.aborted)setError(message(e));});
  return()=>c.abort();
 },[path]);
 async function write(target:string,method:string,body:unknown,done:string){
  if(!path)return;setError("");setStatus("");setBusy(true);
  try{await api(target,method,body,createClientRequestId());setQuote(await api<Quote>(path));setStatus(done);}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 const b=quote?.budget,ie=quote?.rows.find(r=>r.rowId===quote.ieRowId),budgetPath=quote?"orders/"+quote.productionOrderId+"/budget":"";
 return <Surface className="admin-card"><h1>报价中心</h1>{error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
  {!sourceId&&<><h2>IE 加工报价／本单正式报价</h2><ul>{items.map(item=><li key={item.sourceId}>
    <a href={locationFor({workspace:"quotation",source:item.sourceId})}>{item.styleNo} · 打开原报价</a></li>)}</ul></>}
  {quote&&path&&<><h2>{quote.styleNo} · 正式单报价</h2>
   {quote.preparationMaterialEnabled&&quote.permissions.merch&&<C2PreparationMaterialPanel key={quote.productionOrderId} target={{kind:"order",id:quote.productionOrderId}}/>}
   <p>报价版本 {quote.version}{quote.confirmedVersion!==null?" · 已确认":""}</p>
   <ul>{quote.rows.map(row=><li key={row.rowId}>{row.name} · {row.consumption||"待原依据"} {row.unit} · {row.unitPrice||"待负责岗位"}</li>)}</ul>
   {quote.permissions.designer&&quote.confirmedVersion===null&&<>
    <form onSubmit={e=>{const get=data(e);void write(path+"/assignment","PUT",{expectedVersion:quote.version,ieId:get("ie")},"原纸样依据和 IE 分工已保存。");}}>
     <label>加工报价 IE<select required name="ie" defaultValue={quote.ieAssigneeId??""}><option value="">请选择</option>
      {quote.people.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><Button type="submit" disabled={busy}>采用纸样依据并指派 IE</Button>
    </form>
    {quote.materialUnitChoices.map(choice=><div key={choice.rowId}>
     <p>{quote.rows.find(row=>row.rowId===choice.rowId)?.name} · 原材料未登记计价单位；采用后须核对并重新确认单价。</p>
     <Button type="button" disabled={busy} onClick={()=>void write(path+"/material-unit","PUT",
      {expectedVersion:quote.version,...choice},"已采用同一物料的原纸样单位，请确认该单位的实际材料价。")}>
      采用原纸样计价单位（{choice.pricingUnit}）
     </Button>
    </div>)}
    {quote.rows.filter(r=>r.rowId!==quote.ieRowId).map(row=><form key={row.rowId+":"+quote.version} onSubmit={e=>{
     const get=data(e);void write(path+"/material-price","PUT",{expectedVersion:quote.version,rowId:row.rowId,unitPrice:get("price")},"本单材料价已保存。");}}>
     <label>{row.name} 单价<input name="price" required pattern={decimalPattern} defaultValue={row.unitPrice}/></label>
     <Button type="submit" disabled={busy||!row.unit.trim()}>保存材料价</Button></form>)}
    {quote.quoteUnitCost!==null&&ie?.unitPrice&&<form onSubmit={e=>{
     const get=data(e),price=get("amount");try{
      const time=new Date(get("at")).toISOString();
      const proposal={field:"customerUnitPrice" as const,value:price};
      if(calculateQuotationPricing(quote.quoteUnitCost,proposal).status!=="calculated")throw Error("缺少有效成本或报价");
      void write(path+"/confirm","POST",{customerCode:quote.customerCode,expectedVersion:quote.version,customerConfirmedTotal:price,amountScope:"per_piece",quantity:null,
       quantityUnit:"件",currency:"人民币",taxBasis:"excludes_tax",sourceKind:"explicit_customer_confirmation",sourceField:"customerConfirmedTotal",
       templateVersion:"online-quotation-v1",evidenceNote:get("evidence"),confirmedAt:time,workbenchPricing:proposal},"客户实际确认已登记。");
     }catch(err){setError(message(err));}
    }}>
     <label>实报客户不含税每件金额<input name="amount" required pattern={decimalPattern}/></label>
     <label>客户确认时刻<input name="at" required type="datetime-local" defaultValue={todayLocalInput()}/></label>
     <label>客户确认依据<input name="evidence" required maxLength={2000}/></label><Button type="submit" disabled={busy}>登记客户实际确认</Button>
    </form>}
   </>}
   {quote.permissions.ie&&ie&&quote.confirmedVersion===null&&<form key={quote.version} onSubmit={e=>{
    const get=data(e);void write(path+"/ie-price","PUT",{expectedVersion:quote.version,unitPrice:get("iePrice")},"原 IE 加工价已保存。");}}>
    <label>IE 加工单价（元/件）<input name="iePrice" required pattern={decimalPattern} defaultValue={ie.unitPrice}/></label>
    <Button type="submit" disabled={busy}>提交 IE 加工报价</Button></form>}
   {quote.permissions.full&&<section aria-label="正式预算"><h2>正式预算</h2>
    <p role="status">{b?.status==="published"?"预算已正式发布":b?"预算草稿，尚未发布":"尚无已发布预算"}</p>
    {quote.confirmedVersion!==null&&b?.status!=="published"&&<form key={b?.version??"new"} onSubmit={e=>{
     const get=data(e);void write(budgetPath,"PUT",{expectedVersion:b?.version??0,sourceQuoteVersion:quote.confirmedVersion,
       fabricType:get("fabric"),productCategory:get("category"),outsourcingScope:get("scope"),freight:get("freight"),cm:get("cm"),date:get("date")},"正式预算草稿已保存。");
    }}>
     <label>面料属性<input name="fabric" required maxLength={100} defaultValue={b?.document.fabricType}/></label>
     <label>产品类别<input name="category" required maxLength={100} defaultValue={b?.document.productCategory}/></label>
     <label>真实外发范围<input name="scope" required maxLength={1000} defaultValue={b?.document.outsourcingScope}/></label>
     <label>运输费<input name="freight" required pattern={decimalPattern} defaultValue={b?.document.freight}/></label>
     <label>CM<input name="cm" required pattern={decimalPattern} defaultValue={b?.document.cm}/></label>
     <label>预算日期<input name="date" type="date" required defaultValue={b?.document.date??quote.serverToday}/></label>
     <Button type="submit" disabled={busy}>保存预算草稿</Button>
    </form>}
    {b&&(quote.permissions.merch||quote.permissions.root)&&b.status==="draft"&&<Button type="button" disabled={busy} onClick={()=>
     void write(budgetPath+"/publish","POST",{expectedVersion:b.version,sourceQuoteVersion:b.quoteVersion},"正式预算发布成功。")}>发布正式预算</Button>}
    {(quote.permissions.merch||quote.permissions.root)&&<a href={locationFor({instruction:quote.productionOrderId})}>大货制单与客户交期</a>}
    {quote.canStartSourcing&&b?.status==="published"&&<a href={urls.pageUrl("ui/sourcing/create")+"?"+new URLSearchParams({budgetOrder:quote.productionOrderId})}>从正式预算发起外发</a>}
    {b?.status==="published"&&<p>冻结预算版本 {b.version} · 报价版本 {b.quoteVersion} · 外发预算价 {b.document.outsourcingUnitPrice} 元/件</p>}
   </section>}
  </>}
 </Surface>;
}

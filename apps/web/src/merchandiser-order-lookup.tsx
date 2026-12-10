import {useEffect,useRef,useState} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {z} from "zod";
import {createWebUrls} from "../url-contract.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {navigateInternalPage} from "./internal-navigation.js";
import {ListPagination} from "./list-pagination.js";
import {ProductionInstructionPanel} from "./production-instruction-panel.js";
import {productionMotherProgressHref} from "./production-mother-progress-route.js";

const {pageUrl}=createWebUrls(import.meta.env.BASE_URL);
const filterSchema=z.object({
 search:z.string().trim().max(100).default(""),
 page:z.coerce.number().int().min(1).max(100000).default(1),
 focus:z.uuid().optional(),
 focusAction:z.literal("progress").optional(),
 instruction:z.uuid().optional(),
 version:z.coerce.number().int().positive().max(2147483647).optional(),
}).strict().refine(value=>Boolean(value.instruction)===Boolean(value.version));
const listSchema=z.object({
 page:z.number().int().positive(),pageSize:z.literal(15),total:z.number().int().nonnegative(),
 items:z.array(z.object({orderId:z.uuid(),orderNumber:z.string(),poNumbers:z.array(z.string()),
  publishedVersion:z.number().int().positive().nullable()}).strict()).max(15),
}).strict();
type Filter=z.infer<typeof filterSchema>;
type Result=z.infer<typeof listSchema>;

function lookupHref(route:Filter){
 const params=new URLSearchParams({workspace:"merchandiser",search:route.search,page:String(route.page)});
 if(route.focus)params.set("focus",route.focus);
 if(route.instruction&&route.version){params.set("instruction",route.instruction);params.set("version",String(route.version));}
 return pageUrl("ui/digital-production")+"?"+params;
}

export function MerchandiserOrderLookup({search}:{search:string}){
 const params=new URLSearchParams(search);
 params.delete("workspace");
 const parsed=filterSchema.safeParse(Object.fromEntries(params));
 if(!parsed.success||params.size!==new Set(params.keys()).size)return <Surface>
  <p role="alert">跟单查单条件不正确。</p>
  <a href={lookupHref({search:"",page:1})}>返回跟单工作区</a>
 </Surface>;
 const route=parsed.data;
 if(route.instruction&&route.version)return <ProductionInstructionPanel orderId={route.instruction}
  publishedView={{version:route.version,returnHref:lookupHref({search:route.search,page:route.page,focus:route.instruction})}}/>;
 return <OriginalOrders route={route}/>;
}

function OriginalOrders({route}:{route:Filter}){
 const [search,setSearch]=useState(route.search),[retry,setRetry]=useState(0);
 const [result,setResult]=useState<Result|null>(null),[error,setError]=useState("");
 const [loading,setLoading]=useState(true);
 const heading=useRef<HTMLHeadingElement>(null),originalRow=useRef<HTMLAnchorElement>(null);
 const focusDone=useRef(false);
 const path="todos/merchandiser/orders?"+new URLSearchParams({page:String(route.page),search:route.search});
 useEffect(()=>{
  const abort=new AbortController();
  void firstDevelopmentExecutionRequest<unknown>(path,"GET",undefined,undefined,abort.signal)
   .then(value=>{if(!abort.signal.aborted){setResult(listSchema.parse(value));setLoading(false);}})
   .catch((reason:unknown)=>{if(!abort.signal.aborted){setError(reason instanceof Error?reason.message:"订单读取失败");setLoading(false);}});
  return()=>abort.abort();
 },[path,retry]);
 useEffect(()=>{
  if(!route.focus||!result||focusDone.current)return;
  const frame=requestAnimationFrame(()=>{
   const target=originalRow.current??heading.current;
   target?.focus({preventScroll:true});
   target?.scrollIntoView({block:"nearest"});
   focusDone.current=true;
  });
  return()=>cancelAnimationFrame(frame);
 },[route.focus,result]);
 const change=(next:Filter)=>void navigateInternalPage(lookupHref(next),{replace:true});
 const totalPages=Math.max(1,Math.ceil((result?.total??0)/(result?.pageSize??15)));
 return <Surface aria-busy={loading}>
  <h1 ref={heading} tabIndex={-1}>跟单工作区</h1>
  <p><a href={pageUrl("ui/my-tasks")}>返回我的待办</a></p>
  <h2>原授权订单</h2>
  <form onSubmit={event=>{event.preventDefault();change({search:search.trim(),page:1});}}>
   <label htmlFor="merchandiser-order-search">订单号或 PO</label>{" "}
   <input id="merchandiser-order-search" value={search} maxLength={100} onChange={event=>setSearch(event.target.value)}/>{" "}
   <Button type="submit">查找</Button>
  </form>
  {loading&&<p role="status">正在读取本人负责的正式订单…</p>}
  {error&&<p role="alert">{error} <Button onClick={()=>{setError("");setLoading(true);setRetry(v=>v+1);}}>重试读取</Button></p>}
  {result&&(result.items.length>0?<table className="instruction-quantity-table">
   <thead><tr><th scope="col">订单号</th><th scope="col">原 PO</th><th scope="col">正式制单</th><th scope="col">生产进度</th></tr></thead>
   <tbody>{result.items.map(item=><tr key={item.orderId} data-order-id={item.orderId}>
    <td>{item.orderNumber}</td><td>{item.poNumbers.join("、")||"未登记 PO"}</td>
    <td>{item.publishedVersion===null?"尚无正式制单":<a ref={route.focus===item.orderId&&!route.focusAction?originalRow:undefined}
     href={lookupHref({search:route.search,page:route.page,instruction:item.orderId,version:item.publishedVersion})}>
     打开正式制单 · 第 {item.publishedVersion} 版</a>}</td>
    <td><a ref={route.focus===item.orderId&&route.focusAction==="progress"?originalRow:undefined}
     href={productionMotherProgressHref(item.orderId,route.search,route.page)}>生产进度</a></td>
   </tr>)}</tbody>
  </table>:<p>没有符合当前搜索及授权范围的正式订单。</p>)}
  {result&&totalPages>1&&<ListPagination page={route.page} totalPages={totalPages} ariaLabel="原授权订单分页"
   onPageChange={page=>change({search:route.search,page})}/>}
 </Surface>;
}

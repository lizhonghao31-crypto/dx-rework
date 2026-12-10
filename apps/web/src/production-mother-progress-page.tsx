import {useEffect,useState} from "react";
import {z} from "zod";
import {ProductionDashboardDetailSchema,ProductionDashboardSchema,type ProductionDashboard} from "@dx-rework/contracts";
import {Button,Surface} from "@dx-rework/ui";
import {createWebUrls} from "../url-contract.js";
import {Header,Shell} from "./components.js";
import {navigateInternalPage} from "./internal-navigation.js";
import {ListPagination} from "./list-pagination.js";
import {ProductionProgressBars} from "./production-dashboard-page.js";
import {productionEventText,productionStatusLabels,progressText} from "./production-dashboard-model.js";

const {apiUrl,pageUrl}=createWebUrls(import.meta.env.BASE_URL);
const routeSchema=z.object({
 workspace:z.literal("display").optional(),motherOrderId:z.uuid(),
 supplierId:z.uuid().optional(),page:z.coerce.number().int().min(1).max(100000).default(1),
 factoryDecisionId:z.uuid().optional(),fromSearch:z.string().trim().max(100).default(""),
 fromPage:z.coerce.number().int().min(1).max(100000).default(1),
}).strict();
type ScopeRoute=z.infer<typeof routeSchema>;
type Result={list:ProductionDashboard}|{detail:z.infer<typeof ProductionDashboardDetailSchema>};

export function productionMotherProgressHref(orderId:string,search:string,page:number){
 const params=new URLSearchParams({workspace:"display",motherOrderId:orderId,fromSearch:search,fromPage:String(page)});
 return pageUrl("ui/production-dashboard")+"?"+params;
}

function progressHref(route:ScopeRoute,executionId?:string){
 const path=productionMotherProgressHref(route.motherOrderId,route.fromSearch,route.fromPage);
 const query=new URLSearchParams(path.slice(path.indexOf("?")+1));
 if(route.supplierId)query.set("supplierId",route.supplierId);
 if(route.page!==1)query.set("page",String(route.page));
 if(executionId&&route.factoryDecisionId)query.set("factoryDecisionId",route.factoryDecisionId);
 return pageUrl("ui/production-dashboard"+(executionId?"/"+executionId:""))+"?"+query;
}

function originalOrderHref(route:ScopeRoute){
 const q=new URLSearchParams({workspace:"merchandiser",search:route.fromSearch,page:String(route.fromPage),
  focus:route.motherOrderId,focusAction:"progress"});
 return pageUrl("ui/digital-production")+"?"+q;
}

export function ProductionMotherProgressPage({search,executionId}:{search:string;executionId?:string|undefined}){
 const params=new URLSearchParams(search),parsed=routeSchema.safeParse(Object.fromEntries(params));
 const valid=parsed.success&&params.size===new Set(params.keys()).size&&Boolean(executionId)===Boolean(parsed.data.factoryDecisionId)
  &&(!executionId||z.uuid().safeParse(executionId).success);
 return <Shell active="实时生产看板"><div className="sourcing-workspace production-dashboard production-board">
  <Header iconRoute="/ui/production-dashboard" title="本单生产进度" subtitle="仅显示当前母单的正式生产执行与工厂决定。" badge="母单范围"/>
  {valid&&parsed.success?<MotherProgress route={parsed.data} executionId={executionId}/>:<p role="alert">母单或工厂决定不正确，无法查看本单生产进度。</p>}
 </div></Shell>;
}

function MotherProgress({route,executionId}:{route:ScopeRoute;executionId?:string|undefined}){
 const [read,setRead]=useState<Result|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const {motherOrderId,factoryDecisionId,supplierId,page}=route;
 const query=new URLSearchParams({motherOrderId});
 if(executionId&&factoryDecisionId){query.set("factoryDecisionId",factoryDecisionId);}
 if(!executionId){query.set("page",String(page));if(supplierId)query.set("supplierId",supplierId);}
 const path=apiUrl("production-dashboard"+(executionId?"/"+executionId:"")+"?"+query);
 useEffect(()=>{
  const abort=new AbortController();
  void (async()=>{
   try{
    const response=await fetch(path,{credentials:"include",cache:"no-store",signal:abort.signal});
    const body=await response.json();
    if(!response.ok)throw new Error(body?.error?.message??"无法读取本单生产进度");
    if(abort.signal.aborted)return;
    if(executionId){
     const detail=ProductionDashboardDetailSchema.parse(body);
     if(detail.scope?.motherOrderId!==motherOrderId||detail.scope.factoryDecisionId!==factoryDecisionId||
        detail.detail.order.productionOrderId!==executionId||detail.detail.order.nativeDispatch?.orderId!==motherOrderId)
      throw new Error("生产执行与本单工厂决定不匹配");
     setRead({detail});
    }else{
     const list=ProductionDashboardSchema.parse(body);
     if(list.scope?.motherOrderId!==motherOrderId)throw new Error("生产进度返回了不同的母单范围");
     const scopedIds=new Set(list.scope.factories.map(factory=>factory.productionOrderId));
     if(list.items.some(item=>item.order.nativeDispatch?.orderId!==motherOrderId||!scopedIds.has(item.order.productionOrderId))||
        list.events.some(event=>!scopedIds.has(event.productionOrderId)))throw new Error("生产进度含有不能核实归属的记录");
     setRead({list});
    }
   }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:"无法读取本单生产进度");}
  })();
  return()=>abort.abort();
 },[path,retry,motherOrderId,executionId,factoryDecisionId]);
 const change=(next:ScopeRoute)=>void navigateInternalPage(progressHref(next),{replace:true});
 const list=read&&"list" in read?read.list:null;
 const detail=read&&"detail" in read?read.detail:null;
 const refresh=()=>{setRead(null);setError("");setRetry(value=>value+1);};
 return <div data-mother-order-id={motherOrderId} aria-busy={!read&&!error}>
  <div className="production-dashboard__toolbar">
   {executionId?<a href={progressHref({...route,factoryDecisionId:undefined})}>返回本单生产进度</a>:
    <a href={originalOrderHref(route)}>返回原查单结果</a>}
   <Button variant="secondary" disabled={!read&&!error} onClick={refresh}>刷新</Button>
  </div>
  {error?<p role="alert">{error}</p>:null}
  {!read&&!error?<p role="status">正在读取本单生产进度…</p>:null}
  {list&&<Surface>
   <h2>{list.scope?.orderNumber}</h2>
   <div className="production-dashboard__toolbar">
    <label>加工厂 <select value={supplierId??""} onChange={event=>change({...route,supplierId:event.target.value||undefined,page:1})}>
     <option value="">全部本单加工厂</option>
     {list.suppliers.map(supplier=><option key={supplier.supplierId} value={supplier.supplierId}>{supplier.supplierName}</option>)}
    </select></label>
    <Button variant="secondary" onClick={()=>change({...route,supplierId:undefined,page:1})}>重置</Button>
   </div>
   {!list.items.length?<p>本单在当前条件下暂无生产记录</p>:null}
   {list.items.map(item=>{
    const factory=list.scope?.factories.find(f=>f.productionOrderId===item.order.productionOrderId);
    return <section key={item.order.productionOrderId} data-execution-id={item.order.productionOrderId}>
     <h3>{item.order.firstStyleNo} · {item.order.supplierName}</h3>
     <p>{productionStatusLabels[item.order.status]} · {item.progress.completedQuantity} / {item.order.quantity} 件</p>
     <ProductionProgressBars item={item}/><p>{progressText(item.progress)}</p>
     {factory&&<a href={progressHref({...route,factoryDecisionId:factory.factoryDecisionId},item.order.productionOrderId)}>查看本次生产详情</a>}
    </section>;
   })}
   <section aria-label="本单生产动态"><h3>本单生产动态</h3>
    {list.events.length?<ul>{list.events.map(event=><li key={event.id}>{productionEventText(event)}</li>)}</ul>:<p>暂无本单生产动态</p>}
   </section>
   {list.totalCount>list.pageSize&&<ListPagination ariaLabel="本单生产分页" page={page} totalPages={Math.ceil(list.totalCount/list.pageSize)}
    onPageChange={nextPage=>change({...route,page:nextPage})}/>}
  </Surface>}
  {detail&&<Surface data-execution-id={detail.detail.order.productionOrderId} data-factory-decision-id={factoryDecisionId}>
   <h2>{detail.detail.order.firstStyleNo} · {detail.detail.order.supplierName}</h2>
   <p>{productionStatusLabels[detail.detail.order.status]} · {detail.progress.completedQuantity} / {detail.detail.order.quantity} 件</p>
   <ProductionProgressBars item={{order:detail.detail.order,progress:detail.progress}}/>
   <ul aria-label="本次生产的款色数量">{detail.detail.order.lines.map(line=><li key={line.position}>
    {line.styleNo} · {line.color??"未记录颜色"} · {line.completedQuantity} / {line.quantity} 件
   </li>)}</ul>
   <details><summary>生产上报与修正历史（{detail.detail.history.length} 条）</summary>
    <ul>{detail.detail.history.map(entry=><li key={entry.reportId}>{entry.businessDate} · {entry.quantity} 件 · {entry.effective?"当前有效":"已被修正"}</li>)}</ul>
   </details>
  </Surface>}
 </div>;
}

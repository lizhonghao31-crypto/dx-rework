import {z} from "zod";
import {createWebUrls} from "../url-contract.js";

const {pageUrl}=createWebUrls(import.meta.env.BASE_URL);
const routeSchema=z.object({
 workspace:z.literal("display").optional(),motherOrderId:z.uuid(),
 supplierId:z.uuid().optional(),page:z.coerce.number().int().min(1).max(100000).default(1),
 factoryDecisionId:z.uuid().optional(),fromSearch:z.string().trim().max(100).default(""),
 fromPage:z.coerce.number().int().min(1).max(100000).default(1),
}).strict();
export type ScopeRoute=z.infer<typeof routeSchema>;

export function readProductionMotherProgressRoute(search:string,executionId?:string){
 const params=new URLSearchParams(search);
 if(!params.has("motherOrderId")&&!params.has("factoryDecisionId"))return {kind:"unscoped"} as const;
 const parsed=routeSchema.safeParse(Object.fromEntries(params));
 if(!parsed.success||params.size!==new Set(params.keys()).size||
    Boolean(executionId)!==Boolean(parsed.data.factoryDecisionId)||(executionId&&!z.uuid().safeParse(executionId).success))
  return {kind:"invalid"} as const;
 return {kind:"valid",route:parsed.data} as const;
}

export function productionMotherProgressHref(orderId:string,search:string,page:number){
 const params=new URLSearchParams({workspace:"display",motherOrderId:orderId,fromSearch:search,fromPage:String(page)});
 return pageUrl("ui/production-dashboard")+"?"+params;
}

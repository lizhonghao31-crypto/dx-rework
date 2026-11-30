import {filterAuthorizedCraftRows,type CraftDirectoryView} from './secondary-craft-directory-view.js';
import {LIST_PAGE_SIZE} from '@dx-rework/contracts/reporting';
import type {SecondaryCraftList} from '@dx-rework/contracts/secondary-craft-quotation';

type CraftRow=SecondaryCraftList['items'][number];
export type CraftWorkspaceRow=CraftRow;
export type CraftWorkspaceOrder={id:string;resource:CraftRow['resource'];styleNo:string;customerCode:string|null;history:boolean;crafts:CraftWorkspaceRow[]};

/** Consume only the same already-authorized craft rows. A bulk order never
 * inherits a development board's history bucket. Rows keep native ordering. */
export function groupAuthorizedCraftOrders(rows:readonly CraftWorkspaceRow[]){
 const orders=new Map<string,CraftWorkspaceOrder>();
 for(const item of rows){
  const id=`${item.resource.kind}:${item.resource.id}`;
  let order=orders.get(id);
  if(!order){
   order={id,resource:item.resource,styleNo:item.styleNo,customerCode:item.customerCode??null,history:item.resource.kind==='source',crafts:[]};
   orders.set(id,order);
  }
  if(!item.customerAccepted)order.history=false;
  order.crafts.push(item);
 }
 return [...orders.values()];
}

export function pageAuthorizedCraftOrders(rows:readonly CraftWorkspaceRow[],view:CraftDirectoryView){
 const matching=groupAuthorizedCraftOrders(rows).filter(order=>order.history===(view.bucket==='history')).flatMap(order=>{
  const crafts=filterAuthorizedCraftRows(order.crafts,view);
  return crafts.length?[{...order,crafts}]:[];
 });
 const total=matching.length,totalPages=Math.max(1,Math.ceil(total/LIST_PAGE_SIZE)),page=Math.min(view.page,totalPages);
 return {total,totalPages,page,items:matching.slice((page-1)*LIST_PAGE_SIZE,page*LIST_PAGE_SIZE)};
}

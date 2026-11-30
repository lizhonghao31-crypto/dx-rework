import type {SecondaryCraftList} from '@dx-rework/contracts/secondary-craft-quotation';

type CraftRow=SecondaryCraftList['items'][number];
export type CraftWorkspaceRow=CraftRow&{customerAccepted?:true};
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

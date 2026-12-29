import type {MerchandiserCraftCommunication,TodoResponse} from '@dx-rework/contracts';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';

type NativeWork=Pick<TodoResponse,'todoId'|'route'|'category'|'recipientUserId'|'todoType'|'status'|'dueAt'|'taskTitle'>&Partial<Pick<TodoResponse,'requiredRole'>>;
type WorkKind='preparation'|'commercial'|'sourcing'|'delivery'|'exceptions';
type Candidate={shipSample?:true;itemId:string;kind:WorkKind;title:string;route:TodoResponse['route'];dueAt:string|null;craftCommunication?:MerchandiserCraftCommunication};
export type AuthorizedMerchandiserWorkItem=Candidate&{orderNumber:string|null;styleNo:string|null;originalOrderId?:string;poNumbers:readonly string[];
 customer:string|null;factory:string|null;urgent:boolean;state:'mine'|'waiting'|'returned'|'completed';responsibleName?:string|null};

const nativeIntents=[
 {category:'digital_material_investment',route:'digital_source_material_investment',kind:'preparation',label:'投面辅料'},
 {category:'digital_material_investment',route:'digital_order_material_investment',kind:'preparation',label:'投面辅料'},
 {category:'digital_preparation_instruction',route:'digital_production_instruction',kind:'commercial',label:'大货制单'},
 {category:'sourcing_merchandiser_correction',route:'sourcing_detail',kind:'sourcing',label:'外发退回修改'},
 {category:'sourcing_contract_return',route:'sourcing_detail',kind:'sourcing',label:'合同回传'},
 {category:'sourcing_transfer_contract_return',route:'sourcing_detail',kind:'sourcing',label:'转厂合同回传'},
 {category:'sourcing_schedule_contract_return',route:'sourcing_detail',kind:'sourcing',label:'改期合同回传'},
 {category:'sourcing_price_contract_return',route:'sourcing_detail',kind:'sourcing',label:'调价合同回传'},
] as const;
const taskIntents={
 sourcing_preparation:'sourcing',bulk_ship_sample:'delivery',factory_material_count:'delivery',
 bulk_cutting_external:'preparation',color_confirmation:'preparation',production_sheet:'commercial',
} as const satisfies Record<string,WorkKind>;
export const originalMerchandiserTaskKinds=Object.keys(taskIntents);
export function originalMerchandiserTaskKind(taskKind:string):WorkKind|undefined{
 return Object.hasOwn(taskIntents,taskKind)?taskIntents[taskKind as keyof typeof taskIntents]:undefined;
}
export const originalMerchandiserTodoCategories:readonly string[]=nativeIntents.map(intent=>intent.category);
type OriginalTaskIdentity={taskId:string;taskKind:string;craftCommunication?:MerchandiserCraftCommunication};

/** Only after the original provider authorizes the item. A module/route
 * alone does not make the task a merchandiser action. In particular, a
 * multifunction user still opens each entry in its original business role. */
export function merchandiserWorkCandidate(actor:TrustedActorContext,item:NativeWork,task?:OriginalTaskIdentity):Candidate|null{
 const craft=item.category==='digital_task'&&task?.taskKind==='process_logistics';
 const role=craft?'embroidery_washing_merchandiser':'order_merchandiser';
 if((!isRootActor(actor)&&!actor.actorRoles.includes(role))||item.recipientUserId!==actor.actorId||
  item.requiredRole!==role||item.todoType!=='business_action'||item.status!=='pending'||
  item.route.todoId!==item.todoId)return null;
 if(item.category==='digital_task'){
  const kind=craft?'delivery':task&&originalMerchandiserTaskKind(task.taskKind);
  if(!task||!kind||item.route.routeName!=='digital_production_task'||item.route.entityId!==task.taskId||item.todoId!==task.taskId||!item.taskTitle)return null;
  if(craft&&task.craftCommunication?.taskId!==task.taskId)return null;
  return {itemId:item.todoId,kind,title:item.taskTitle,route:item.route,dueAt:item.dueAt,...(task.taskKind==='bulk_ship_sample'?{shipSample:true as const}:{}),...(craft&&task.craftCommunication?{craftCommunication:task.craftCommunication}:{})};
 }
 const intent=nativeIntents.find(row=>row.category===item.category&&row.route===item.route.routeName);
 if(item.category==='sourcing_contract_return'&&item.route.tab!=='contract_return')return null;
 if(item.category==='sourcing_transfer_contract_return'&&(item.route.tab!=='contract_return'||!item.route.transferContract))return null;
 if(item.category==='sourcing_schedule_contract_return'&&(item.route.tab!=='contract_return'||item.route.contractReturn?.source!=='schedule_change'))return null;
 if(item.category==='sourcing_price_contract_return'&&(item.route.tab!=='contract_return'||item.route.contractReturn?.source!=='price_reapplication'))return null;
 return intent?{itemId:item.todoId,kind:intent.kind,title:item.taskTitle??intent.label,route:item.route,dueAt:item.dueAt}:null;
}

const pageSize=15;
const sortDue=(date:string|null)=>date===null?Infinity:Number.isFinite(Date.parse(date))?Date.parse(date):Infinity;
/** Call on the complete authorized candidate set, never a union of each
 * source's first page. Independent original actions on the same order keep
 * their distinct item IDs and remain reachable. */
export function merchandiserWorkPage(rows:readonly AuthorizedMerchandiserWorkItem[],
 filter:{state:AuthorizedMerchandiserWorkItem['state'];kind?:WorkKind;search:string;page:number}){
 const query=filter.search.trim().toLowerCase();
 const candidates=rows.filter(row=>row.state===filter.state&&(!filter.kind||row.kind===filter.kind)&&
  (!query||[row.orderNumber,row.originalOrderId,row.styleNo,row.customer,row.factory,...row.poNumbers].some(value=>value?.toLowerCase().includes(query))));
 candidates.sort((first,second)=>Number(second.urgent)-Number(first.urgent)||
  (sortDue(first.dueAt)===sortDue(second.dueAt)?0:sortDue(first.dueAt)-sortDue(second.dueAt))||
  first.itemId.localeCompare(second.itemId));
 return {items:candidates.slice((filter.page-1)*pageSize,filter.page*pageSize),page:filter.page,total:candidates.length};
}

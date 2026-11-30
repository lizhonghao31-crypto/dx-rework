import {describe,expect,it} from 'vitest';
import {groupAuthorizedCraftOrders,type CraftWorkspaceRow} from '../../apps/web/src/secondary-craft-order-directory.js';
const a:CraftWorkspaceRow={resource:{kind:'source',id:'design'},styleNo:'same style',rowId:'print',label:'印花',round:1,stage:'development',sourceVersion:1,version:1,state:'approved',authorName:null,supplier:null,note:null,canDecide:false,approvalTodoId:null,submittedAt:null,customerAccepted:true};
describe('secondary craft workbench groups only already authorized rows',()=>{
 it('keeps one order row and an unfinished craft after the same round is accepted',()=>{
  const grouped=groupAuthorizedCraftOrders([a,{...a,rowId:'stones',label:'烫钻',state:'returned'}]);
  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({history:true,crafts:[{rowId:'print'},{rowId:'stones',state:'returned'}]});
 });
 it('does not archive the new round or the formal order under the same style',()=>{
  const current={...a};
  delete current.customerAccepted;
  const orders=groupAuthorizedCraftOrders([{...current,round:2},{...a,resource:{kind:'order',id:a.resource.id}},{...a,resource:{kind:'source',id:'another order'}}]);
  expect(orders.map(x=>[x.id,x.history])).toEqual([['source:design',false],['order:design',false],['source:another order',true]]);
 });
});

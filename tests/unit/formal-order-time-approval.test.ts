import {describe,expect,it} from "vitest";
import {formalHash} from "../../apps/api/src/production-platform/formal-order-time.js";

describe("persisted formal order approval fingerprint",()=>{
 it("binds the same user facts after PostgreSQL jsonb reorders nested keys",()=>{
  const browser={expectedSourceVersion:3,order:{productionPlanning:{craftSteps:[],preshrink:false},lines:[
   {color:"蓝色",formalPoNo:"PO-1",sizes:[{size:"M",quantity:3}]},
  ]}};
  const stored={order:{lines:[{sizes:[{quantity:3,size:"M"}],formalPoNo:"PO-1",color:"蓝色"}],
   productionPlanning:{preshrink:false,craftSteps:[]}},expectedSourceVersion:3};
  expect(formalHash(stored)).toBe(formalHash(browser));
  stored.order.lines[0]!.sizes[0]!.quantity=4;
  expect(formalHash(stored)).not.toBe(formalHash(browser));
 });
 it("does not treat a changed processing sequence as equal",()=>{
  expect(formalHash({steps:["预缩","制单"]})).not.toBe(formalHash({steps:["制单","预缩"]}));
 });
});

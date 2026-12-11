// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { C3GarmentQualityPanel } from "../../apps/web/src/c3-garment-quality-panel.js";

const receiptId="c42ca9db-e44c-45e6-9309-f0618095a102";
const viewerId="current-quality-viewer";
const original={eventId:"e95fffd4-6e51-44b9-8181-e66db15866f1",qualifiedQuantity:2,problem:""};
const receipt={receiptId,viewerId,poNumber:"PO-2",orderNumber:"TEST-order",supplierName:"TEST-factory",quantity:2,
  quantityVersion:receiptId,canReinspect:true,canRecord:false,result:original,history:[]};
const block=(root:HTMLDivElement,label:string)=>Array.from(root.querySelectorAll("button")).find(b=>b.textContent===label);
const reply=(status:number,value:unknown)=>({status,ok:status>=200&&status<300,json:async()=>value});
let host:HTMLDivElement;
let root:ReturnType<typeof createRoot>;
let mounted=false;
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  sessionStorage.clear();
  host=document.createElement("div");document.body.append(host);
});
afterEach(async()=>{
  if(mounted)await act(async()=>root.unmount());
  mounted=false;host.remove();sessionStorage.clear();vi.unstubAllGlobals();
});
const mount=async()=>{
  root=createRoot(host);
  await act(async()=>root.render(createElement(C3GarmentQualityPanel,{receiptId})));
  mounted=true;
};
const click=async(label:string)=>{
  const btn=block(host,label);
  expect(btn, label).toBeDefined();expect(btn!.disabled, label).toBe(false);
  await act(async()=>btn!.click());
};
const postValue=(init:RequestInit)=>({key:new Headers(init.headers).get("idempotency-key"),body:String(init.body)});

it("keeps a committed but unacknowledged reinspection across refresh; only explicit retry reuses the original request",async()=>{
  const sent:ReturnType<typeof postValue>[]=[];
  const ours="8de73d11-30d7-4887-9d95-ccab4f8046c1";
  let current=receipt;
  vi.stubGlobal("fetch",vi.fn(async(_input:RequestInfo,init?:RequestInit)=>{
    if(init?.method!=="POST")return reply(200,current);
    sent.push(postValue(init));
    if(sent.length===1)throw new TypeError("TEST response lost after commit");
    return reply(201,{eventId:ours,receiptId,quantityVersion:receiptId});
  }));
  await mount();
  await click("再次检查本批");
  await click("登记本批复检");
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0]!.body)).toMatchObject({reinspection:true});
  expect(host.textContent).toContain("还未确认上次复检是否已保存");
  expect(block(host,"取消本次复检")).toBeUndefined();
  expect(block(host,"再次检查本批")).toBeUndefined();
  expect(host.querySelector("form")).toBeNull();
  current={...receipt,result:{eventId:"other-inspection",qualifiedQuantity:1,problem:"另一质检人登记"}};
  await act(async()=>root.unmount());mounted=false;
  await mount();
  expect(sent).toHaveLength(1);
  expect(host.textContent).toContain("另一质检人登记");
  expect(block(host,"使用原提交确认")).toBeDefined();
  expect(block(host,"再次检查本批")).toBeUndefined();
  await click("使用原提交确认");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(host.textContent).toContain("本批成衣到仓复检已登记");
  expect(host.textContent).toContain("另一质检人登记");
  expect(sessionStorage.length).toBe(0);
  await click("再次检查本批");
  await click("登记本批复检");
  expect(sent[2]?.key).not.toBe(sent[0]?.key);
});

it("keeps the same replay on an ambiguous failure, but a definitive rejection unlocks a fresh review",async()=>{
  const keys:(string|null)[]=[];
  vi.stubGlobal("fetch",vi.fn(async(_input:RequestInfo,init?:RequestInit)=>{
    if(init?.method!=="POST")return reply(200,receipt);
    keys.push(postValue(init).key);
    if(keys.length===1)return reply(502,{error:{code:"BAD_GATEWAY"}});
    return reply(409,{error:{code:"CONFLICT",message:"本批实收数量版本已变，请重新读取"}});
  }));
  await mount();
  await click("再次检查本批");
  await click("登记本批复检");
  await click("使用原提交确认");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(host.textContent).toContain("本批实收数量版本已变");
  expect(block(host,"再次检查本批")).toBeDefined();
  expect(sessionStorage.length).toBe(0);
});

it("leaves first inspection on the original submit path",async()=>{
  const primary={...receipt,canReinspect:false,canRecord:true,result:null};
  let current:object=primary, writes=0;
  vi.stubGlobal("fetch",vi.fn(async(_input:RequestInfo,init?:RequestInit)=>{
    if(init?.method!=="POST")return reply(200,current);
    expect(JSON.parse(String(init.body))).not.toHaveProperty("reinspection");
    writes++;
    current=receipt;
    return reply(201,{eventId:original.eventId,receiptId,quantityVersion:receiptId});
  }));
  await mount();
  await click("登记本批质检");
  expect(writes).toBe(1);
  expect(host.textContent).toContain("本批成衣到仓质检已登记");
  expect(sessionStorage.length).toBe(0);
});

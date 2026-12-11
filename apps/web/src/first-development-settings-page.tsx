import {useEffect,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {OrderTimeRule} from "@dx-rework/contracts/first-development-order-time";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";

const route="digital-production/pilot-settings";
const stages=[
 ["order_creation","建单","event"],["development_materials","文员核配委派","work"],["development_pattern","开发纸样","work"],
 ["development_cutting","固定裁板","work"],["development_sewing","开发车板","work"],["development_tail_check","最终尾查","work"],
 ["development_confirmation","设计确认","event"],["development_accessories","开发辅料实收（选填）","work"],
 ["development_printing","印花（按需）","work"],["development_embroidery","绣花（按需）","work"],
 ["development_craft_dispatch","发工艺（按需）","included"],["development_craft_return","回收工艺（按需）","included"],
 ["development_pre_wash_check","洗前实测（按需）","work"],["development_washing","外洗（按需）","work"],
 ["development_washing_dispatch","送洗（按需）","included"],
 ["development_sewing_transfer","转车板","included"],["development_cycle_normal","普通开发周期","supervision"],
] as const;
const optionalMinutes=new Set(["development_accessories","development_printing","development_embroidery","development_craft_dispatch","development_craft_return","development_pre_wash_check","development_washing","development_washing_dispatch"]);
const groups=["男装","女装","男童","女童"] as const;
type Settings={
 version:number;
 people:{userId:string;name:string;role:string}[];
 brands:{code:string;name:string}[];
 values:null|{time:{stageBufferMinutes:number;nodes:Record<string,OrderTimeRule>};
  numbering:{boys:string|null;girls:string|null;designers:{userId:string;code:string}[]};cutterId:string}
};

export function FirstDevelopmentSettingsPage(){
 const [data,setData]=useState<Settings|null>(null),[busy,setBusy]=useState(false);
 const [error,setError]=useState(""),[message,setMessage]=useState(""),[reload,setReload]=useState(0);
 useEffect(()=>{
  const abort=new AbortController();
  void firstDevelopmentExecutionRequest<Settings>(route,"GET",undefined,undefined,abort.signal)
    .then(value=>{if(!abort.signal.aborted)setData(value);})
    .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
  return()=>abort.abort();
 },[reload]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!data||busy)return;
  setBusy(true);setError("");setMessage("");
  try{
   const form=new FormData(e.currentTarget),value=(name:string)=>String(form.get(name)??"").trim();
   const optional=(name:string)=>value(name)||null;
   const nodes=Object.fromEntries(stages.flatMap(([key,,kind])=>{
    if(optionalMinutes.has(key)&&!value(key+"-minutes"))return [];
    return [[key,{kind,minutes:kind==="event"?0:Number(value(key+"-minutes")),
      calendar:kind==="event"?null:value(key+"-calendar"),
      reminder:{enabled:kind!=="event"&&form.has(key+"-remind"),percent:Number(value(key+"-percent")||"70")}}]];
   }));
   const designers=data.people.filter(p=>p.role==="sample_designer").flatMap(p=>value(p.userId)?[{userId:p.userId,code:value(p.userId)}]:[]);
   const newBrand=value("brand-code")||value("brand-name")||form.getAll("product-group").length?
     {code:value("brand-code"),name:value("brand-name"),productGroups:form.getAll("product-group")}:undefined;
   const result=await firstDevelopmentExecutionRequest<{version:number}>(route,"POST",{
    expectedVersion:data.version,reason:value("reason"),values:{
     time:{stageBufferMinutes:Number(value("buffer")),nodes},numbering:{boys:optional("boys"),girls:optional("girls"),designers},
     cutterId:value("cutter"),...(newBrand?{newBrand}:{}),
    },
   },createClientRequestId());
   setMessage("样板设置已保存，版本 "+result.version+"；未更改接单开关。");
   setReload(n=>n+1);
  }catch(e){setError(e instanceof Error?e.message:"没有确认配置保存结果，请刷新当前版本后重试。");}
  finally{setBusy(false);}
 }
 return <Surface className="admin-card"><h1>首轮开发样板设置</h1>
  <p>仅此开发样板使用。设置会追加审计版本，不开放新版、不改变接单开关。</p>
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  {!data&&!error&&<p role="status">正在读取样板设置…</p>}
  {data&&<form key={data.version} onSubmit={e=>void submit(e)}><fieldset disabled={busy}>
   <legend>公司时效（分钟）</legend>
   <label>阶段缓冲（分钟）<input name="buffer" type="number" required min="0" max="525600" defaultValue={data.values?.time.stageBufferMinutes}/></label>
   {stages.map(([key,label,kind])=>{
    const rule=data.values?.time.nodes[key];
    return kind==="event"?<p key={key}>{label} · 事件节点</p>:<fieldset key={key}><legend>{label}</legend>
     <label>时长<input name={key+"-minutes"} type="number" min="0" max="525600" required={!optionalMinutes.has(key)} defaultValue={rule?.minutes??""}/></label>
     <label>日历<select name={key+"-calendar"} defaultValue={rule?.calendar??"beijing_sunday_excluded"}>
      <option value="beijing_sunday_excluded">北京时间，周日除外</option><option value="natural_days">自然日</option><option value="continuous">连续</option>
     </select></label>
     <label><input type="checkbox" name={key+"-remind"} defaultChecked={rule?.reminder.enabled??false}/>提醒</label>
     <label>提醒进度（%）<input name={key+"-percent"} type="number" min="1" max="99" defaultValue={rule?.reminder.percent??70}/></label>
    </fieldset>;
   })}
   </fieldset><fieldset disabled={busy}><legend>设计编号与固定裁板</legend>
   <label>男童组代码<input name="boys" defaultValue={data.values?.numbering.boys??""}/></label>
   <label>女童组代码<input name="girls" defaultValue={data.values?.numbering.girls??""}/></label>
   {data.people.filter(p=>p.role==="sample_designer").map(p=><label key={p.userId}>{p.name} 的设计师代码
    <input name={p.userId} defaultValue={data.values?.numbering.designers.find(d=>d.userId===p.userId)?.code??""}/></label>)}
   <label>固定裁板<select required name="cutter" defaultValue={data.values?.cutterId??""}><option value="">请选择</option>
    {data.people.filter(p=>p.role==="pattern_room_worker").map(p=><option key={p.userId} value={p.userId}>{p.name}</option>)}</select></label>
   </fieldset><fieldset disabled={busy}><legend>登记本轮所需品牌（已有品牌直接沿用）</legend>
   {data.brands.length>0&&<p>已有品牌：{data.brands.map(b=>b.name+"（"+b.code+"）").join("、")}</p>}
   <label>新品牌编码<input name="brand-code" maxLength={40}/></label>
   <label>新品牌名称<input name="brand-name" maxLength={100}/></label>
   {groups.map(g=><label key={g}><input name="product-group" type="checkbox" value={g}/>{g}</label>)}
   </fieldset><label>变更原因<input name="reason" required maxLength={300}/></label>
   <Button type="submit" variant="primary" disabled={busy}>保存样板设置</Button>
  </form>}
 </Surface>;
}

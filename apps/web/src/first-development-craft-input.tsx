import {useEffect,useState} from "react";
import {Button} from "@dx-rework/ui";
import {craftLegacyLabel,craftStepIdentity,type CraftStepChoice} from "@dx-rework/contracts/first-development-craft";
import {developmentCraftRequirementOptions,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {DocumentSection} from "./document-editor.js";

type Choice=NonNullable<CraftStepChoice["specialCraft"]>;
type Props={document:DevelopmentDocument;edit:(value:Partial<DevelopmentDocument>)=>void;
 upload:(files:File[],kind:"工艺开发板",stepKey:string)=>Promise<void>;imageUrl:(id:string)=>string};
export function FirstDevelopmentCraftInput({document,edit,upload,imageUrl}:Props){
 const [choices,setChoices]=useState<Choice[]>([]),[pending,setPending]=useState(""),[error,setError]=useState("");
 const selected=document.craftSteps??[];
 useEffect(()=>{
  const abort=new AbortController();
  void firstDevelopmentExecutionRequest<{items:Choice[]}>("digital-production/special-craft-library/choices","GET",undefined,undefined,abort.signal)
   .then(value=>{if(!abort.signal.aborted)setChoices(value.items);})
   .catch(()=>{if(!abort.signal.aborted)setError("特殊工艺选项未能读取，可继续选择印花或绣花");});
  return ()=>abort.abort();
 },[]);
 const apply=(values:CraftStepChoice[])=>{
  const craftSteps=values.map((step,index)=>({...step,sequence:index+1}));
  const craft=craftLegacyLabel(craftSteps),keys=new Set(developmentCraftRequirementOptions({craft,craftSteps,washing:document.washing}).map(step=>step.key));
  edit({craft,craftSteps,craftRequirements:(document.craftRequirements??[]).filter(row=>keys.has(row.stepKey))});
 };
 const add=()=>{
  const special=choices.find(choice=>choice.id===pending);
  const next:CraftStepChoice|null=special?{craftKind:"special",specialCraft:special,sequence:1}:pending==="printing"||pending==="embroidery"?{craftKind:pending,sequence:1}:null;
  if(!next||selected.some(step=>craftStepIdentity(step)===craftStepIdentity(next)))return;
  apply([...selected,next]);setPending("");
 };
 return <DocumentSection title="工艺要求" id="development-craft-requirements">
  {document.washing!=="外洗"&&<><label>选择工艺 <select aria-label="选择工艺" value={pending} onChange={event=>setPending(event.currentTarget.value)}>
   <option value="">请选择</option><option value="printing">印花</option><option value="embroidery">绣花</option>
   {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.definition.name}</option>)}
  </select></label> <Button type="button" disabled={!pending} onClick={add}>添加本道工艺</Button></>}
  {error&&<p role="status">{error}</p>}
  {selected.length===0&&<p>无二次工艺</p>}
  {developmentCraftRequirementOptions(document).map(({key,label},index)=>{
   const prior=document.craftRequirements??[],old=prior.find(row=>row.stepKey===key);
   const row=old??{stepKey:key,part:"",specification:"",instructions:"",attachmentIds:[]};
   const update=(patch:Partial<typeof row>)=>edit({craftRequirements:[...prior.filter(other=>other.stepKey!==key),{...row,...patch}]});
   return <fieldset key={key} className="development-craft-requirement"><legend>{label}</legend>
    {key!=="外洗"&&<>
     <Button type="button" disabled={index===0} aria-label={label+"前移"} onClick={()=>{
      const next=[...selected];[next[index-1],next[index]]=[next[index]!,next[index-1]!];apply(next);
     }}>前移</Button>
     <Button type="button" aria-label={"移除"+label} onClick={()=>apply(selected.filter((_,i)=>i!==index))}>移除</Button>
     <label>{label}部位 <input value={row.part} maxLength={100} onChange={event=>update({part:event.currentTarget.value})}/></label>
     <label>{label}规格 <input value={row.specification} maxLength={100} onChange={event=>update({specification:event.currentTarget.value})}/></label>
     <label>{label}制作说明 <textarea value={row.instructions} maxLength={1000} onChange={event=>update({instructions:event.currentTarget.value})}/></label>
    </>}
    <label>添加{label}定位图 <input type="file" aria-label={"添加"+label+"定位图"} multiple accept="image/jpeg,image/png,image/webp" onChange={event=>{
     const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";if(files.length)void upload(files,"工艺开发板",key);
    }}/></label>
    {row.attachmentIds.map((id,i)=><div key={id}><a href={imageUrl(id)} target="_blank" rel="noreferrer">{label}定位图 {i+1}</a>{" "}
      <Button type="button" onClick={()=>update({attachmentIds:row.attachmentIds.filter(other=>other!==id)})}>解除本道引用</Button></div>)}
   </fieldset>;
  })}
 </DocumentSection>;
}

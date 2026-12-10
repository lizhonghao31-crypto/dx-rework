import {useCallback,useState,type FormEvent} from "react";
import {Button} from "@dx-rework/ui";
import {useOriginalReadback} from "./first-development-board-work.js";

type Material={materialId:string;name:string;category:string;quantityUnit:string;garmentColor:string};
type Quantity={lineId:string|null;materialId:string;name:string;quantity:number;unit:string};
type Fact={record_id:string;version:number;body:{state:"ready"|"partial";occurredAt:string;handoverMaterials?:Material[];quantities:Quantity[]}};
type View={sourceId:string;orderId:string;sourceVersion:number;recipientId:string;handover:Fact|null;investment:Fact|null;
 lines:Array<{lineId:string;poNumber:string|null;color:string}>};
const formatClock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
const nowLocal=()=>formatClock.format(new Date()).replace(" ","T");

export function C2PreparationMaterialPanel({target}:{target:{kind:"source"|"order";id:string}}){
 const designer=target.kind==="source";
 const path=`digital-production/${designer?"sources":"orders"}/${target.id}/production-readiness/materials`;
 const validate=useCallback((v:View)=>(designer?v.sourceId:v.orderId)===target.id,[designer,target.id]);
 const ctl=useOriginalReadback(path,path,validate),view=ctl.view;
 const [selected,setSelected]=useState("");
 const chosen=view?.handover?.body.handoverMaterials?.find(m=>m.materialId===selected);
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!view||ctl.busy||ctl.pending||!designer&&(!chosen||!view.handover))return;
  const form=new FormData(event.currentTarget),read=(name:string)=>String(form.get(name)??"").trim();
  const when=read("time");
  if(!when)return;
  const quantity=Number(read("amount"));
  if(!designer&&(!Number.isFinite(quantity)||quantity<=0||!chosen?.quantityUnit))return;
  const version=(designer?view.handover?.version:view.investment?.version)??0;
  const input={kind:designer?"design_handover":"material_investment",scopeRef:"whole",expectedVersion:version,state:"ready",
   occurredAt:when+(when.length===16?":00":"")+"+08:00",note:read("note"),sourceDocumentVersion:designer?view.sourceVersion:null,
   recipientId:designer?view.recipientId:null,evidenceIds:[],
   quantities:designer?[]:[{materialId:chosen!.materialId,lineId:read("po")||null,name:chosen!.name,quantity,unit:chosen!.quantityUnit}],
   ...(designer?{}:{investmentMaterialId:chosen!.materialId})};
  await ctl.submit(input,next=>(designer?next.handover:next.investment)?.version===version+1);
 }
 return <section aria-label={designer?"设计交资料":"本单投面辅料"}>
  <h3>{designer?"设计交资料":"本单投面辅料"}</h3>
  {ctl.error&&<p role="alert">{ctl.error}</p>}
  {(ctl.pending||(!view&&ctl.error))&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}
  {designer&&view?.handover&&<p role="status">已交接原发布资料，第 {view.handover.version} 版。</p>}
  {!designer&&view&&!view.handover&&<p>请先由设计师交接本轮发布资料。</p>}
  {!designer&&view?.investment&&<div><p role="status">已登记本单实投，第 {view.investment.version} 版。</p><ul>
    {view.investment.body.quantities.map(row=><li key={JSON.stringify([row.materialId,row.lineId,row.unit])}>{row.name} · {row.quantity} {row.unit} · {row.lineId?(view.lines.find(line=>line.lineId===row.lineId)?.color??"原款色"):"同单共享采购"}</li>)}
  </ul></div>}
  {view&&(designer||view.handover)&&<form onSubmit={event=>void save(event)}>
   <fieldset disabled={ctl.busy||ctl.pending}>
    {!designer&&<>
     <label>实际投料物料<select aria-label="实际投料物料" required value={selected} onChange={e=>setSelected(e.currentTarget.value)}>
      <option value="">请选择原交接物料</option>
      {view.handover?.body.handoverMaterials?.map(m=><option key={m.materialId} value={m.materialId}>{m.name} · {m.quantityUnit||"待核单位"}</option>)}
     </select></label>
     <label>实际采购范围<select aria-label="实际采购范围" key={selected} required={Boolean(chosen?.garmentColor)} name="po">
      {chosen?.garmentColor?<option value="">请选择对应原 PO</option>:<option value="">同单共享</option>}
      {view.lines.filter(line=>!chosen?.garmentColor||chosen.garmentColor===line.color).map(line=><option key={line.lineId} value={line.lineId}>
       {line.poNumber??"原 PO"} · {line.color}</option>)}
     </select></label>
     <label>实投数量<input required name="amount" type="number" min="0.000001" max="10000000" step="0.000001"/></label>
     {chosen&&<p>原数量单位：{chosen.quantityUnit||"单位缺失，请核对原资料"}</p>}
    </>}
    <label>实际办理时间（北京时间）<input required type="datetime-local" name="time" defaultValue={nowLocal()}/></label>
    <label>{designer?"交接说明":"投料说明"}<input required name="note" maxLength={1000}/></label>
    <Button type="submit" disabled={!designer&&!chosen?.quantityUnit}>{designer?"保存原交接记录":"保存本次实投"}</Button>
   </fieldset>
  </form>}
 </section>;
}

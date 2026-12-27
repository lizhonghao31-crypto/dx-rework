import {FactoryChanges,PoPrices,rateText} from "./sourcing-po-changes.js";
import {isNewSourcingPrice} from "./sourcing-price-presentation.js";
import { historicalSourcingPrice } from "./sourcing-price-presentation.js";
import { useEffect,useRef,useState,type Dispatch,type SetStateAction } from "react";
import { RequestSourcingPriceReapplicationSchema,type SourcingCaseSummary,type SourcingContractDocument,type SourcingPriceReapplicationState } from "@dx-rework/contracts";
import { formatBusinessCurrency } from "@dx-rework/contracts/business-display";
import { createClientRequestId } from "./client-request-id.js";

export type SourcingPriceReapplicationDraft={rates?:Record<number,string>;processes?:string[];open:boolean;price:string;reason:string;reviewReason:string;basis:{decisionId:string;documentId:string}|null};
export const emptySourcingPriceReapplicationDraft=():SourcingPriceReapplicationDraft=>({open:false,price:"",reason:"",reviewReason:"",basis:null});

type Props={catalog?:string[];search?:(q:string)=>void;item:SourcingCaseSummary;contract:SourcingContractDocument|null;canStart:boolean;canReview:boolean;isRoot:boolean;userId:string;busy:boolean;
  draft?:SourcingPriceReapplicationDraft;onDraftChange?:Dispatch<SetStateAction<SourcingPriceReapplicationDraft>>;
  read:()=>Promise<SourcingPriceReapplicationState>;save:(path:string,body:unknown,key:string)=>Promise<boolean|void>};
export function SourcingPriceReapplicationPanel({catalog=[],search,item,contract,canStart,canReview,isRoot,userId,busy,read,save,draft:controlledDraft,onDraftChange}:Props) {
  const [state,setState]=useState<SourcingPriceReapplicationState>({item:null});
  const [editing,setEditing]=useState(false);
  const [localDraft,setLocalDraft]=useState(emptySourcingPriceReapplicationDraft);
  const draft=controlledDraft??localDraft,setDraft=onDraftChange??setLocalDraft;
  const {open,price,reason,reviewReason,basis}=draft;
  const setOpen=(open:boolean)=>setDraft(current=>({...current,open}));
  const setPrice=(price:string)=>setDraft(current=>({...current,price}));
  const setReason=(reason:string)=>setDraft(current=>({...current,reason}));
  const setReviewReason=(reviewReason:string)=>setDraft(current=>({...current,reviewReason}));
  const [error,setError]=useState(""),[loaded,setLoaded]=useState(false);
  const requestKey=useRef<string|null>(null),saving=useRef(false);
  useEffect(()=>{
    let active=true;setLoaded(false);
    void read().then(result=>{if(active){setState(result);setLoaded(true);setError("");}}).catch(failure=>{if(active)setError(failure instanceof Error?failure.message:"价格申请加载失败，请重试");});
    return ()=>{active=false;};
  },[item.sourcingCaseId,item.version,contract?.sourcingContractDocumentId]);
  const pending=state.item?.status==="pending"?state.item:null;
  const changed=!!basis&&(basis.decisionId!==item.decision?.sourcingDecisionId||basis.documentId!==contract?.sourcingContractDocumentId);
  const rows=item.decision?.linePrices??[];
  const lines=rows.map(row=>({position:row.position,quantity:row.quantity,previousUnitPrice:row.unitPrice,
    unitPrice:draft.rates?.[row.position]??rateText(row.unitPrice)}));
  const processes=draft.processes??item.processes;
  const modified=JSON.stringify(processes)!==JSON.stringify(item.processes);
  const payload={unitPrice:lines.length>1?lines[0]!.unitPrice:price,changeReason:reason,expectedDecisionId:basis?.decisionId,
    expectedContractDocumentId:basis?.documentId,...(modified?{contractProcesses:processes}:{}),
    ...(lines.length>1?{linePrices:lines.map(({position,quantity,unitPrice})=>({position,quantity,unitPrice}))}:{})};
  const valid=RequestSourcingPriceReapplicationSchema.safeParse(payload).success&&(lines.length>1
    ?lines.every(l=>rateText(l.unitPrice)===rateText(l.previousUnitPrice)||isNewSourcingPrice(l.unitPrice))
    :isNewSourcingPrice(price)||rateText(price)===rateText(item.decision?.unitPrice??""));
  const editProcesses=(values:string[])=>{requestKey.current=null;setDraft(d=>({...d,processes:values}));};
  const returned=state.item?.status==="returned"&&!state.item.basisChanged?state.item:null;
  const run=async(path:string,body:unknown)=>{
    if(busy||saving.current)return;saving.current=true;setError("");
    const key=requestKey.current??createClientRequestId();requestKey.current=key;
    try {if(await save(path,body,key)===false)return;requestKey.current=null;setOpen(false);setReason("");setReviewReason("");setState(await read());}
    catch(failure){setError(failure instanceof Error?failure.message:"价格申请提交失败，请重试");}
    finally{saving.current=false;}
  };
  if(!canStart&&!pending)return null;
  return <section className={pending?"sourcing-factory-change po-review":"sourcing-factory-change"} aria-label="价格重新申请">
    {pending?<>
      <h2>{item.styleNo} · {item.decision?.supplierName} · 调价审批</h2>
      {pending.terms?<FactoryChanges item={item} terms={pending.terms}/>:<p>申请单价 {formatBusinessCurrency(pending.unitPrice)}/件</p>}
      <p>申请原因&#x3000;{pending.reason}</p>
      {pending.basisChanged?<p role="status">有效价格或合同已变化，请驳回或撤销后重新申请。</p>:null}
      {(canReview||canStart&&(isRoot||pending.requestedBy===userId))?<div className="sourcing-owner-actions">
        <label><span>处理说明</span><input disabled={busy} maxLength={500} value={reviewReason} onChange={event=>{setReviewReason(event.target.value);requestKey.current=null;}}/></label>
        <div>{canReview?<>
          <button className="dx-button dx-button--primary" type="button" disabled={busy||!reviewReason.trim()||pending.basisChanged} onClick={()=>void run(`sourcing/cases/${item.sourcingCaseId}/price-reapplications/${pending.priceRequestId}/decision`,{decision:"approved",verificationReason:reviewReason.trim()})}>批准调价</button>
          <button className="dx-button dx-button--secondary" type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void run(`sourcing/cases/${item.sourcingCaseId}/price-reapplications/${pending.priceRequestId}/decision`,{decision:"rejected",verificationReason:reviewReason.trim()})}>驳回调价</button>
          <button className="dx-button dx-button--secondary" type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void run(`sourcing/cases/${item.sourcingCaseId}/price-reapplications/${pending.priceRequestId}/decision`,{decision:"returned",verificationReason:reviewReason.trim()})}>退回申请</button>
        </>:null}{canStart&&(isRoot||pending.requestedBy===userId)?<button className="dx-button dx-button--secondary" type="button" disabled={busy||!reviewReason.trim()} onClick={()=>void run(`sourcing/cases/${item.sourcingCaseId}/price-reapplications/${pending.priceRequestId}/decision`,{decision:"cancelled",verificationReason:reviewReason.trim()})}>撤销申请</button>:null}</div>
      </div>:null}
    </>:canStart&&item.approvalSnapshot&&item.decision&&contract?<>
      {returned&&<p>已退回&#x3000;{returned.reviewReason}</p>}
      {!open?<button className="dx-button dx-button--secondary" type="button" disabled={busy||!loaded} onClick={()=>{
        setDraft({...emptySourcingPriceReapplicationDraft(),open:true,
          basis:{decisionId:item.decision!.sourcingDecisionId,documentId:contract.sourcingContractDocumentId},
          reason:returned?.reason??"",price:rateText(returned?.unitPrice??item.decision!.unitPrice),
          rates:Object.fromEntries((returned?.terms?.lines??[]).map(l=>[l.position,rateText(l.unitPrice)])),
          processes:returned?.terms?.processes??item.processes});requestKey.current=null;
      }}>{rows.length>1?"调价与工序":"重新申请"}</button>:<form className="sourcing-form-grid" onSubmit={event=>{event.preventDefault();if(valid&&!changed)void run(`sourcing/cases/${item.sourcingCaseId}/price-reapplications`,payload);}}>
        <h2 className="sourcing-form-wide">同厂调价与承包工序</h2>
        <p className="sourcing-form-wide">加工厂：{item.decision.supplierName} · 交货日期：{item.deliveryDate??"未填写"} · 合同 V{contract.contractVersion}</p>
        {lines.length>1?<PoPrices item={item} lines={lines} prefix="本次单价" busy={busy} onPrice={(position,unitPrice)=>{
          requestKey.current=null;setDraft(d=>({...d,rates:{...d.rates,[position]:unitPrice}}));
        }}/>:<><label><span>当前批准单价</span><input readOnly value={historicalSourcingPrice(item.decision.unitPrice).slice(1)}/></label>
        <label><span>重新申请单价</span><input disabled={busy} inputMode="decimal" value={editing||!price?price:historicalSourcingPrice(price).slice(1)} onFocus={()=>setEditing(true)} onBlur={()=>setEditing(false)} onChange={event=>{setPrice(event.target.value.replace(/,/g,""));requestKey.current=null;}}/></label>
        </>}
        <div className="po-terms sourcing-form-wide">
          <strong>本厂承包工序</strong>
          <datalist id="revised-crafts">{catalog.map(name=><option key={name} value={name}/>)}</datalist>
          {processes.map((v,i)=><div className="process-edit" key={i}>
            <input disabled={busy} maxLength={100} list="revised-crafts" aria-label={"承包工序 "+(i+1)} value={v} onChange={e=>{editProcesses(processes.map((n,j)=>j===i?e.target.value:n));search?.(e.target.value);}}/>
            {i>0&&<button type="button" disabled={busy} onClick={()=>{const next=[...processes];next.splice(i-1,0,...next.splice(i,1));editProcesses(next);}}>上移</button>}
            <button type="button" disabled={busy||processes.length===1} onClick={()=>editProcesses(processes.filter((_,j)=>j!==i))}>删除</button>
          </div>)}
          <button type="button" className="dx-button dx-button--secondary" disabled={busy||processes.length>=20} onClick={()=>editProcesses([...processes,""])}>＋ 新增承包工序</button>
          <small>仅适用于指定 PO 的工序，请在工序中注明 PO。工序按这里的内容写入本厂合同。</small>
        </div>
        <label className="sourcing-form-wide"><span>重新申请原因</span><input disabled={busy} maxLength={500} value={reason} onChange={event=>{setReason(event.target.value);requestKey.current=null;}}/></label>
        {changed?<p className="sourcing-form-wide" role="status">合同或价格基准已变化，请取消后重新打开申请。</p>:null}
        <div className="sourcing-form-wide sourcing-owner-actions"><button className="dx-button dx-button--primary" type="submit" disabled={busy||!valid||changed}>提交价格申请</button><button className="dx-button dx-button--secondary" type="button" disabled={busy} onClick={()=>setOpen(false)}>取消</button></div>
      </form>}
    </>:null}
    {error?<p role="alert">{error} <button className="dx-button dx-button--secondary" type="button" disabled={busy} onClick={()=>void read().then(result=>{setState(result);setLoaded(true);setError("");}).catch(failure=>setError(failure instanceof Error?failure.message:"读取失败"))}>重新读取</button></p>:null}
  </section>;
}

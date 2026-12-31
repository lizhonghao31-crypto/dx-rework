import {uploadAttachmentWithRecovery,toolsAttachmentApi,localFileScope} from "./attachment-upload-recovery.js";
import {feedbackFetch,feedbackJson} from "./request-response-feedback.js";
import { LogoutButton } from "./session-exit.js";
import {FactoryReceiptSelector} from "./production-closure-ui.js";
import { deliveryNoteBasisLabels, type ProductionReceivingSummary, type ReceivingDeliveryNote } from "@dx-rework/contracts";
import { emptyReceiptDraft, suggestReceipt, readReceiptDraft, ReceivingQuantities, type ReceiptDraft } from "./receiving-quantities.js";
import { ReceivingDialog } from "./receiving-dialog.js";
import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import { Button, Surface } from "@dx-rework/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {beginForegroundWait} from "./foreground-loading.js";

import { createWebUrls } from "../url-contract.js";
import { createClientRequestId } from "./client-request-id.js";
import {
  isImageAttachment,
  hasInvalidDeclaredImageError,
  isReceivingImageCandidate,
  normalizeReceivingImageForUpload,
  prepareAttachmentForUpload,
} from "./attachment-upload.js";
import { mapWithConcurrency } from "./concurrency.js";
import { useDebouncedValue } from "./use-debounced-value.js";
import { hasExistingReceivingSource } from "./receiving-source.js";
import {pendingReceivingReturn,type PendingReceivingSelection} from './pending-receiving-entry.js';
import "./legacy-ui.css";
import "./receiving-page.css";

const { apiUrl, pageUrl } = createWebUrls(import.meta.env.BASE_URL);
const MAX_RECEIVING_IMAGES = 3;

const businessDateDaysAgo = (daysAgo: number): string => {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! - daysAgo)).toISOString().slice(0, 10);
};

type CuttingOption = Readonly<{
  cuttingOrderId: string;
  styleNo: string;
  color: string | null;
  supplierName: string;
  actualCutCount: number;
  styleConflictCount: number;
}>;
type CuttingOptions = Readonly<{ orders: readonly CuttingOption[] }>;
type DeliveryNotes = { receiptRevision?:string; comparedByNote?:Record<string,number>; deliveryNotes: readonly ReceivingDeliveryNote[] };
type RepeatOrder = Readonly<DeliveryNotes & {
  receivingBatchId: string;
  documentQuantity: number;
  styleNo: string;
  cuttingOrderId?: string;
  color?: string | null;
  supplierName?: string;
  actualCutCount?: number;
  styleConflictCount?: number;
}>;
type RepeatOptions = Readonly<{ orders: readonly RepeatOrder[] }>;
type Receipt = Readonly<{
  balance?: {expected:number;received:number};
  receiptId: string;
  receivingBatchId: string;
  styleNo: string;
  documentQuantity: number;
  actualQuantity: number;
  defectiveQuantity: number;
  differenceQuantity: number;
  receivedAt: string;
}>;

function savedBalance({balance}:Receipt){
  if(!balance)return "";
  const {expected,received}=balance;
  return ` · 应回 ${expected} 件 · 已收 ${received} 件 · 待收 ${Math.max(0,expected-received)} 件`
    +(received>expected?` · 超收 ${received-expected} 件`:"");
}

type SelectedImage = Readonly<{ file: File; previewUrl: string }>;

const requestJson = async <T,>(path: string, init: RequestInit): Promise<T> => {
  const response = await feedbackFetch(apiUrl(path), {
    credentials: "include",
    ...init,
    headers: {
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  return feedbackJson(response,init.method??'GET',value=>value as T);
};

export async function receivingReceiptRequest(input:unknown,key:string):Promise<Receipt>{
 const response=await feedbackFetch(apiUrl("receiving/receipts"),{method:"POST",credentials:"include",headers:{"content-type":"application/json","idempotency-key":key},body:JSON.stringify(input)});
 return feedbackJson(response,"POST",value=>{if(!value||typeof value!=="object")throw Error("invalid receipt");const receipt=value as Receipt;
  if(![receipt.receiptId,receipt.receivingBatchId,receipt.styleNo,receipt.receivedAt].every(item=>typeof item==='string'&&item.length>0)||![receipt.documentQuantity,receipt.actualQuantity,receipt.defectiveQuantity,receipt.differenceQuantity].every(Number.isFinite))throw Error("invalid receipt");return receipt;});
}

const uploadPreparedReceivingImage=async(file:File,source:File):Promise<string>=>(await uploadAttachmentWithRecovery(file,`receiving:${localFileScope(source)}`,toolsAttachmentApi,undefined,undefined,source)).attachmentId;

const uploadReceivingImage = async (source: File): Promise<string> => {
  const prepared = isImageAttachment(source)
    ? await prepareAttachmentForUpload(source)
    : await normalizeReceivingImageForUpload(source);
  try {
    return await uploadPreparedReceivingImage(prepared, source);
  } catch (error) {
    if (!hasInvalidDeclaredImageError(error)) throw error;
  }

  try {
    const normalized = await normalizeReceivingImageForUpload(source);
    return await uploadPreparedReceivingImage(normalized, source);
  } catch (error) {
    if (hasInvalidDeclaredImageError(error)) {
      throw new Error(`${source.name} 图片格式无法识别，请重新选择图片`);
    }
    throw error;
  }
};

export function ReceivingPage() {
  const query=new URLSearchParams(window.location.search),pendingAllocation=query.get('pendingAllocation');
  const pendingReturn=pendingReceivingReturn(query.get('returnTo'));
  const [pendingScope,setPendingScope]=useState<PendingReceivingSelection|null>(null),[pendingError,setPendingError]=useState(''),[pendingRetry,retryPending]=useState(0);
  const [open, setOpen] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [repeatSource, setRepeatSource] = useState<"jiashun" | "other_factory" | null>(null);
  const [repeatQuery, setRepeatQuery] = useState("");
  const debouncedRepeatQuery = useDebouncedValue(repeatQuery, 180);
  const [repeatOrders, setRepeatOrders] = useState<readonly RepeatOrder[]>([]);
  const [repeatOptionsQuery, setRepeatOptionsQuery] = useState("");
  const [selectedRepeatOrder, setSelectedRepeatOrder] = useState<RepeatOrder | null>(null);
  const [repeatMenuOpen, setRepeatMenuOpen] = useState(false);
  const [repeatSearching, setRepeatSearching] = useState(false);
  const [receivedDate, setReceivedDate] = useState(businessDateDaysAgo(1));
  const [styleNo, setStyleNo] = useState("");
  const debouncedStyleNo = useDebouncedValue(styleNo, 180);
  const [cuttingOptions, setCuttingOptions] = useState<readonly CuttingOption[]>([]);
  const [cuttingOptionsQuery, setCuttingOptionsQuery] = useState("");
  const [factorySelection,setFactorySelection]=useState<{scope:string;shipment:ProductionReceivingSummary|null}|null>(null);
  const [selectedCutting, setSelectedCutting] = useState<CuttingOption | null>(null);
  const [cuttingSearching, setCuttingSearching] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ReceiptDraft>>({});
  const resetDrafts = () => setDrafts({});
  const [noteReceiptId, setNoteReceiptId] = useState("");
  const [preview, setPreview] = useState<{ image: SelectedImage; trigger: HTMLButtonElement } | null>(null);
  const [images, setImages] = useState<readonly SelectedImage[]>([]);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const selectedCuttingId=repeat?selectedRepeatOrder?.cuttingOrderId:selectedCutting?.cuttingOrderId;
  const factoryScope=open&&!pendingAllocation&&selectedCuttingId
    ? `${selectedCuttingId}:${repeat?selectedRepeatOrder?.receivingBatchId:"initial"}` : "";
  useEffect(()=>{setFactorySelection(null);},[factoryScope]);
  const acceptOnlyFactory=useCallback((shipment:ProductionReceivingSummary|null)=>{
    setFactorySelection({scope:factoryScope,shipment});
  },[factoryScope]);
  const factoryShipment=factorySelection?.scope===factoryScope?factorySelection.shipment:null;
  // An unresolved search must not fall through to the legacy style-only submission.
  const styleNeedle = styleNo.trim().toUpperCase();
  const awaitingFactory=Boolean(factoryScope&&factorySelection?.scope!==factoryScope)||
    (!pendingAllocation&&!repeat&&!selectedCutting&&styleNeedle.length>=4&&cuttingOptionsQuery!==styleNeedle);
  const factoryInput=pendingScope&&pendingAllocation?{pendingAllocation,productionOrderId:pendingScope.productionOrderId,factoryDecisionId:pendingScope.factoryDecisionId}
    :factoryShipment?{productionOrderId:factoryShipment.productionOrderId,factoryDecisionId:factoryShipment.factoryDecisionId??null}:{};
  const pendingKey = useRef<string | null>(null);
  const submitting = useRef(false);
  const updateDraft = (change: Partial<ReceiptDraft>) => {
    setDrafts(current => ({ ...current, [draftKey]: { ...raw, ...change } }));
    pendingKey.current = null;
  };
  // The same cut can be received from multiple factories. A null factory decision identifies
  // the original factory of a specific production order, never a wildcard.
  const notes = (selectedRepeatOrder?.deliveryNotes ?? []).filter(note =>
    note.productionOrderId === (factoryInput.productionOrderId ?? null)
    && note.factoryDecisionId === (factoryInput.factoryDecisionId ?? null));
  const noteSelection = noteReceiptId || (notes.length === 1 ? notes[0]!.receiptId : "");
  const selectedNote = notes.find(note => note.receiptId === noteSelection);
  const newNote = !repeat || Boolean(selectedRepeatOrder && !awaitingFactory
    && repeatSource === "other_factory" && (!notes.length || noteSelection === "new"));
  // Preserve manual counts on return, but never carry them across cuts, factories or paper notes.
  const draftKey=JSON.stringify([selectedCuttingId,selectedRepeatOrder?.receiptRevision,factoryInput.productionOrderId,
    factoryInput.factoryDecisionId,newNote?"new":noteSelection]);
  const pendingKeyForCut=JSON.stringify([selectedCuttingId,undefined,undefined,undefined,"new"]);
  // The operator may enter counts while the factory picker is loading.
  // Move those fields once to the first selected factory, never to its neighbours.
  const unassigned=!repeat&&factoryShipment?drafts[pendingKeyForCut]:undefined;
  useEffect(()=>{
    if(!unassigned)return;
    setDrafts(current=>{
      const next={...current,[draftKey]:current[draftKey]??unassigned};
      delete next[pendingKeyForCut];
      return next;
    });
  },[unassigned,draftKey,pendingKeyForCut]);
  const raw=drafts[draftKey]??unassigned??emptyReceiptDraft;
  const basis=newNote?raw.basis:selectedNote?.basis??null;
  const compared=selectedNote?selectedRepeatOrder?.comparedByNote?.[selectedNote.receiptId]:undefined;
  const due=newNote?Number(raw.document):selectedNote&&compared!==undefined?selectedNote.documentQuantity-compared:undefined;
  const draft=suggestReceipt(raw,basis,due);
  const result=readReceiptDraft(draft,basis,newNote,due);
  const missingBasis = newNote ? !draft.basis || draft.basis === "unknown" : !selectedNote;

  const uploadedIds = useRef(new Map<string, string>());
  const previewUrls = useRef(new Set<string>());

  useEffect(()=>{
    if(!pendingAllocation)return;
    const abort=new AbortController();
    setPendingError('');
    void requestJson<PendingReceivingSelection & DeliveryNotes>('receiving/pending/selection?'+new URLSearchParams({scope:pendingAllocation}).toString(),{method:'GET',signal:abort.signal}).then(data=>{
      if(abort.signal.aborted)return;
      setPendingScope(data);
      const selected={cuttingOrderId:data.cuttingOrderId,styleNo:data.styleNo,color:data.color,supplierName:data.supplierName??'工厂待核',actualCutCount:data.actualCutCount,styleConflictCount:1};
      setStyleNo(data.styleNo);setSelectedCutting(selected);
      if(data.receivingBatchId){
        if(data.documentQuantity===null)throw Error('送货单数量待核对，请查看原收货记录。');
        setRepeat(true);setRepeatQuery(data.styleNo);setSelectedRepeatOrder({...data,...selected,receivingBatchId:data.receivingBatchId,documentQuantity:data.documentQuantity});
      }
      setOpen(true);
    }).catch(error=>{if(!abort.signal.aborted)setPendingError(error instanceof Error?error.message:'未能加载待收货明细。');});
    return()=>abort.abort();
  },[pendingAllocation,pendingRetry]);

  useEffect(() => {
    const needle = debouncedRepeatQuery.trim();
    if (pendingAllocation || !repeat || !repeatSource || debouncedRepeatQuery !== repeatQuery || needle.length < 4) {
      setRepeatOrders([]);
      setRepeatOptionsQuery("");
      setRepeatSearching(false);
      return;
    }
    const controller = new AbortController();
    const finish = beginForegroundWait();
    const params = new URLSearchParams({ q: needle });
    setRepeatSearching(true);
    void requestJson<RepeatOptions>(`receiving/repeat-options?${params.toString()}`, {
      method: "GET",
      signal: controller.signal,
    })
      .then((body) => {
        if (controller.signal.aborted) return;
        setRepeatOrders(body.orders);
        setRepeatOptionsQuery(needle.toUpperCase());
        const exactMatches = body.orders.filter(
          (order) => order.styleNo.trim().toUpperCase() === needle.toUpperCase(),
        );
        if (exactMatches.length === 1) {
          setRepeatQuery(exactMatches[0]!.styleNo);
          setSelectedRepeatOrder(exactMatches[0]!);
          setRepeatMenuOpen(false);
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setRepeatOrders([]);
        setRepeatOptionsQuery("");
        setMessage(cause instanceof Error ? cause.message : "可追加收货订单加载失败");
      })
      .finally(() => { if (!controller.signal.aborted) setRepeatSearching(false); finish(); });
    return () => { controller.abort(); finish(); };
  }, [pendingAllocation, repeat, repeatSource, repeatQuery, debouncedRepeatQuery]);
  useEffect(() => {
    const needle = debouncedStyleNo.trim();
    if (pendingAllocation || !open || repeat || debouncedStyleNo !== styleNo || needle.length < 4) {
      setCuttingOptions([]);
      setCuttingOptionsQuery("");
      setCuttingSearching(false);
      return;
    }
    const controller = new AbortController();
    const finish = beginForegroundWait();
    setCuttingSearching(true);
    void requestJson<CuttingOptions>(
      `receiving/cutting-options?${new URLSearchParams({ q: needle }).toString()}`,
      { method: "GET", signal: controller.signal },
    ).then((body) => {
      if (controller.signal.aborted) return;
      setCuttingOptions(body.orders);
      setCuttingOptionsQuery(needle.toUpperCase());
      const exactMatches = body.orders.filter(
        (order) => order.styleNo.trim().toUpperCase() === needle.toUpperCase(),
      );
      if (exactMatches.length === 1) {
        setStyleNo(exactMatches[0]!.styleNo);
        setSelectedCutting(exactMatches[0]!);
        setStyleMenuOpen(false);
      }
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setCuttingOptions([]);
      setCuttingOptionsQuery("");
      setMessage(cause instanceof Error ? cause.message : "已裁正式款号加载失败");
    }).finally(() => {
      if (!controller.signal.aborted) setCuttingSearching(false);
      finish();
    });
    return () => { controller.abort(); finish(); };
  }, [pendingAllocation, open, repeat, styleNo, debouncedStyleNo]);

  useEffect(() => () => {
    for (const previewUrl of previewUrls.current) URL.revokeObjectURL(previewUrl);
    previewUrls.current.clear();
  }, []);

  const clearImages = () => {
    setPreview(null);
    setImages((current) => {
      for (const image of current) {
        URL.revokeObjectURL(image.previewUrl);
        previewUrls.current.delete(image.previewUrl);
        uploadedIds.current.delete(image.previewUrl);
      }
      return [];
    });
  };

  const clearNormalDraft = (preserveCuttingSource = false) => {
    // Keep the selected source only while redirecting to repeat receiving.
    if (!preserveCuttingSource || !selectedCutting) {
      setStyleNo("");
      setCuttingOptions([]);
      setCuttingOptionsQuery("");
      setSelectedCutting(null);
    }
    resetDrafts();
    setNoteReceiptId("");
    clearImages();
    setStyleMenuOpen(false);
  };

  const selectImages = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const selected = Array.from(files);
    if (images.length + selected.length > MAX_RECEIVING_IMAGES) {
      setMessage("送货单图片最多3张");
      return;
    }
    if (selected.some((file) => !isReceivingImageCandidate(file))) {
      setMessage("请选择手机相册中的图片文件");
      return;
    }
    const additions = selected.map((file) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrls.current.add(previewUrl);
      return { file, previewUrl };
    });
    setImages((current) => [...current, ...additions]);
    pendingKey.current = null;
    setMessage("");
  };

  const removeImage = (index: number) => {
    setImages((current) => {
      const removed = current[index];
      if (removed) {
        URL.revokeObjectURL(removed.previewUrl);
        previewUrls.current.delete(removed.previewUrl);
        uploadedIds.current.delete(removed.previewUrl);
      }
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
    pendingKey.current = null;
  };

  const submitRepeated = async () => {
    if(awaitingFactory||(pendingAllocation&&!pendingScope))return;
    if (!repeatSource) { setMessage("请先选择嘉顺收货或其他工厂收货"); return; }
    if (!selectedRepeatOrder) { setMessage("请先搜索并选择要追加收货的订单"); return; }
    if (!newNote && !selectedNote) { setMessage("请选择本次使用的送货单。"); return; }
    if (result.error) { setMessage(result.error); return; }

    if(submitting.current)return;
    submitting.current=true;setBusy(true);
    setMessage("正在保存本次收货…");
    try {
      const key = pendingKey.current ?? createClientRequestId();
      pendingKey.current = key;
      const receipt = await requestJson<Receipt>("receiving/repeat-receipts", {
        method: "POST",
        headers: { "idempotency-key": key },
        body: JSON.stringify({
          ...factoryInput,
          ...(selectedRepeatOrder.cuttingOrderId
            ? { cuttingOrderId: selectedRepeatOrder.cuttingOrderId }
            : {}),
          receivingBatchId: selectedRepeatOrder.receivingBatchId,
          source: repeatSource,
          receiptRevision: selectedRepeatOrder.receiptRevision,
          ...(selectedNote ? { deliveryNoteReceiptId: selectedNote.receiptId } : {}),
          ...(newNote ? { documentQuantity: Number(draft.document), deliveryNoteBasis: draft.basis } : {}),
          ...result.quantities,
        }),
      });
      pendingKey.current = null;
      setMessage(`收货已保存 · ${receipt.styleNo} · 实收${formatBusinessDecimal(receipt.actualQuantity)}件 · 次品${formatBusinessDecimal(receipt.defectiveQuantity)}件${savedBalance(receipt)}`);
      setRepeatQuery("");
      setRepeatOrders([]);
      setSelectedRepeatOrder(null);
      setRepeatMenuOpen(false);
      clearNormalDraft();
      setRepeatSource(null);
      setRepeat(false);
      setOpen(false);
    } catch (cause) {
      const nextMessage = cause instanceof Error ? cause.message : "提交失败，请稍后重试";
      if (nextMessage.includes("重新搜索")) setSelectedRepeatOrder(null);
      setMessage(nextMessage);
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  };

  const submit = async () => {
    if(awaitingFactory||(pendingAllocation&&!pendingScope))return;
    const trimmedStyle = (selectedCutting?.styleNo ?? styleNo).trim();
    if (!trimmedStyle) { setMessage("款号不能为空"); return; }
    if (result.error) { setMessage(result.error); return; }
    if (backfill && receivedDate !== businessDateDaysAgo(1) && receivedDate !== businessDateDaysAgo(2)) {
      setMessage("补录仅支持昨天和前天");
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    if (!pendingScope && !backfill && trimmedStyle.length >= 4) {
      try {
        const options = await requestJson<RepeatOptions>(`receiving/repeat-options?${new URLSearchParams({ q: trimmedStyle }).toString()}`, { method: "GET" });
        if (hasExistingReceivingSource(options.orders, trimmedStyle, selectedCutting?.cuttingOrderId)) {
          setRepeat(true);
          setRepeatSource(null);
          setRepeatQuery("");
          setRepeatOrders([]);
          setSelectedRepeatOrder(null);
          clearNormalDraft(true);
          setMessage("该款号已有收货记录，请到“多次收货”录入");
          submitting.current = false;
          setBusy(false);
          return;
        }
      } catch (cause) {
        setMessage(cause instanceof Error ? cause.message : "收货记录核对失败，请稍后重试");
        submitting.current = false;
        setBusy(false);
        return;
      }
    }

    setBusy(true);
    setMessage(images.length ? `正在上传 ${formatBusinessDecimal(images.length)} 张送货单图片…` : "正在提交收货…");
    try {
      const attachmentIds = await mapWithConcurrency(images, 2, async (image) => {
        let attachmentId = uploadedIds.current.get(image.previewUrl);
        if (!attachmentId) {
          attachmentId = await uploadReceivingImage(image.file);
          uploadedIds.current.set(image.previewUrl, attachmentId);
        }
        return attachmentId;
      });

      const key = pendingKey.current ?? createClientRequestId();
      pendingKey.current = key;
      const receipt = await receivingReceiptRequest({
          ...factoryInput,
          ...(selectedCutting
            ? { cuttingOrderId: selectedCutting.cuttingOrderId }
            : { styleNo: trimmedStyle }),
          documentQuantity: Number(draft.document),
          deliveryNoteBasis: draft.basis,
          ...result.quantities,
          attachmentIds,
          ...(backfill ? { receivedDate } : {}),
        },key);

      pendingKey.current = null;
      const sign = receipt.differenceQuantity > 0 ? "+" : "";
      setMessage(`${backfill ? "补录" : "收货"}成功 · 次品 ${formatBusinessDecimal(receipt.defectiveQuantity)} 件 · 差异 ${sign}${formatBusinessDecimal(receipt.differenceQuantity)} 件${savedBalance(receipt)}`);
      clearNormalDraft();
      setOpen(false);
      setBackfill(false);
    } catch (cause) {
      const nextMessage = cause instanceof Error ? cause.message : "提交失败，请稍后重试";
      if (nextMessage.includes("请到“多次收货”录入")) {
        setRepeat(true);
        setRepeatSource(null);
        setRepeatQuery("");
        setRepeatOrders([]);
        setSelectedRepeatOrder(null);
        clearNormalDraft(true);
      }
      setMessage(nextMessage);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const factory=pendingScope??factoryShipment;
  const selectedFactoryName=factory?.supplierName??(awaitingFactory?null:repeat?selectedRepeatOrder?.supplierName:selectedCutting?.supplierName);
  const factorySelector=factoryScope&&selectedCuttingId?<FactoryReceiptSelector key={factoryScope}
    cuttingOrderId={selectedCuttingId} shipment={factoryShipment} disabled={busy} onUnambiguous={acceptOnlyFactory}
    onSelect={shipment=>{setNoteReceiptId("");setFactorySelection(shipment?{scope:factoryScope,shipment}:null);pendingKey.current=null;}}/>:null;

  const quantities = <ReceivingQuantities draft={draft} disabled={busy} repeat={repeat}
    newNote={newNote} result={result} update={updateDraft} />;
  const searchIcon = <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
  </svg>;
  const source = repeat ? selectedRepeatOrder : selectedCutting;
  const origin = <>
    {factorySelector}
    {selectedFactoryName && <div className="receiving-factory-detail">
      <div><strong>{selectedFactoryName}</strong>{factory?.expectedQuantity!=null&&<span>应回 {factory.expectedQuantity} 件</span>}</div>
      {factory?.contractNumber&&<div>合同 {factory.contractNumber}</div>}
    </div>}
  </>;
  const summary = source ? <p className="receiving-meta">
    {source.color && <span className="receiving-color">{source.color}</span>}

    {source.actualCutCount !== undefined && <span>裁单合计实裁 {formatBusinessDecimal(source.actualCutCount)} 件</span>}
  </p> : (repeat ? repeatSearching : cuttingSearching) && <p className="receiving-repeat-hint">正在搜索…</p>;

  return <main className="receiving-shell receiving-governed" data-legacy-ui="receiving">
    <header className="receiving-header">
      <div className="receiving-brand">
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7 12 2l9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4" /></svg></span>
        达兴 · 仓库收货
      </div>
      <div className="receiving-nav">
        <a className="receiving-order-link" href={pageUrl("/ui/orders?returnTo=%2Fui%2Freceiving")}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 2h6v4H9zM9 11h6M9 15h5" /></svg>
          查看订货回货
        </a>
        <LogoutButton />
      </div>
    </header>
    <section className="receiving-hero">
      {pendingReturn&&<a href={pendingReturn}>返回待收货</a>}
      {open&&pendingScope&&<p className="receiving-repeat-selected">已锁定原收货范围 · {pendingScope.supplierName??'工厂待核'} · {pendingScope.poNumber??'PO 待核'} · 待收 {pendingScope.remaining} 件</p>}
      {pendingAllocation&&!open ? (pendingError?<p role="alert">{pendingError} <Button variant="secondary" onClick={()=>retryPending(v=>v+1)}>重新读取</Button></p>:!pendingScope?<p role="status">读取原待收货范围…</p>:null) : !open ? (
        <div className="receiving-entry-actions">
          <button className="receiving-start" type="button" onClick={() => { setRepeat(false); setRepeatSource(null); setBackfill(false); setOpen(true); setMessage(""); }}>
            <span aria-hidden="true">＋</span>
            <strong>点击收货</strong>
          </button>
          <button className="receiving-repeat-start" type="button" onClick={() => {
            setRepeat(true);
            setRepeatSource(null);
            setBackfill(false);
            setRepeatQuery("");
            setRepeatOrders([]);
            setSelectedRepeatOrder(null);
            resetDrafts();
            setNoteReceiptId("");
            setOpen(true);
            setMessage("");
          }}>
            多次收货
          </button>
          <button className="receiving-backfill-start" type="button" onClick={() => { setRepeat(false); setRepeatSource(null); setBackfill(true); setReceivedDate(businessDateDaysAgo(1)); setOpen(true); setMessage(""); }}>
            补录
          </button>
        </div>
      ) : repeat && !repeatSource ? (
        <Surface className="receiving-form-card">
          <h1>多次收货</h1>
          <p className="receiving-repeat-hint">请选择本次收货来源</p>
          {message ? <p className="receiving-message" role="status">{message}</p> : null}
          <button className="receiving-source-choice receiving-source-choice-jiashun" type="button" onClick={() => { setRepeatSource("jiashun"); resetDrafts(); setMessage(""); }}>
            嘉顺收货
          </button>
          <button className="receiving-source-choice receiving-source-choice-other" type="button" onClick={() => { setRepeatSource("other_factory"); resetDrafts(); setMessage(""); }}>
            其他工厂收货
          </button>
          <button className="receiving-cancel" type="button" onClick={() => { setRepeat(false); setOpen(false); }}>返回</button>
        </Surface>
      ) : repeat ? (
        <Surface className="receiving-form-card">
          <h1>{repeatSource === "jiashun" ? "嘉顺多次收货" : "其他工厂多次收货"}</h1>
          <div className="receiving-origin">
            <label className="receiving-field">
              <span>款号</span>
              <div className="receiving-style-input">
                {searchIcon}
                <input
                  aria-label="款号"
                  type="search"
                  autoComplete="off"
                  inputMode="text"
                  placeholder="输入完整款号或末尾至少4位"
                  value={repeatQuery}
                  disabled={busy||Boolean(pendingScope)}
                  onFocus={() => setRepeatMenuOpen(true)}
                  onBlur={() => window.setTimeout(() => setRepeatMenuOpen(false), 120)}
                  onChange={(event) => {
                    setNoteReceiptId("");
                    setRepeatQuery(event.target.value);
                    setRepeatOrders([]);
                    setRepeatOptionsQuery("");
                    setSelectedRepeatOrder(null);
                    setRepeatMenuOpen(true);
                    pendingKey.current = null;
                  }}
                />
                {repeatMenuOpen && repeatOptionsQuery === repeatQuery.trim().toUpperCase() && repeatOrders.length > 0 ? <div className="receiving-style-menu" role="listbox">
                  {repeatOrders.map((order) => <button
                    className="receiving-repeat-option"
                    type="button"
                    key={`${order.receivingBatchId}:${order.cuttingOrderId}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setNoteReceiptId("");
                      setRepeatQuery(order.styleNo);
                      setSelectedRepeatOrder(order);
                      setRepeatMenuOpen(false);
                      pendingKey.current = null;
                    }}
                  ><strong>{order.styleNo}</strong><small>{order.cuttingOrderId && order.supplierName && order.actualCutCount !== undefined
                    ? `${order.supplierName}${order.color ? ` · ${order.color}` : ""} · 实裁 ${formatBusinessDecimal(order.actualCutCount)} 件 · 原送货单 ${formatBusinessDecimal(order.documentQuantity)} 件`
                    : `原送货单 ${formatBusinessDecimal(order.documentQuantity)} 件`}</small></button>)}
                </div> : null}
              </div>
            </label>
            {origin}
          </div>
          {summary}
          {selectedRepeatOrder && !awaitingFactory && notes.length > 0 && <label className="receiving-field receiving-repeat-document">
            <span>本次使用的送货单</span>
            <select aria-label="本次使用的送货单" disabled={busy} value={noteSelection}
              onChange={event => { setNoteReceiptId(event.target.value); pendingKey.current = null; }}>
              {notes.length > 1 && <option value="">请选择送货单</option>}
              {notes.map((note, index) => <option key={note.receiptId} value={note.receiptId}>
                {index === 0 ? "原送货单" : `第 ${index + 1} 张送货单`} · {formatBusinessDecimal(note.documentQuantity)} 件 · {deliveryNoteBasisLabels[note.basis]}
              </option>)}
              {repeatSource === "other_factory" && <option value="new">本次另有送货单</option>}
            </select>
          </label>}
          {selectedNote&&compared!==undefined&&<p className="receiving-repeat-hint">原单已核对 {compared} 件 · 还差 {Math.max(0,due??0)} 件</p>}
          {repeatSource === "jiashun"  && !awaitingFactory && selectedRepeatOrder && !notes.length &&
            <p role="alert">本厂没有可沿用的送货单。</p>}
          {quantities}
          {message ? <p className="receiving-message" role="status">{message}</p> : null}
          <div className="receiving-form-actions">
          <button className="receiving-cancel" type="button" disabled={busy} onClick={() => {
            pendingKey.current = null;
            setNoteReceiptId("");
            resetDrafts();
            setRepeatSource(null);
            setRepeatQuery("");
            setRepeatOrders([]);
            setSelectedRepeatOrder(null);
            setOpen(false);
          }}>返回</button>
          <Button variant="primary" className="receiving-submit" disabled={busy||awaitingFactory||missingBasis} onClick={() => void submitRepeated()}>{busy ? "提交中…" : "提交多次收货"}</Button>
          </div>
        </Surface>
      ) : (
        <Surface className="receiving-form-card">
          <h1>{backfill ? "补录收货" : "收货"}</h1>
          {backfill ? <label className="receiving-field">
            <span>收货日期</span>
            <input
              type="date"
              min={businessDateDaysAgo(2)}
              max={businessDateDaysAgo(1)}
              value={receivedDate}
              disabled={busy}
              onChange={(event) => { setReceivedDate(event.target.value); pendingKey.current = null; }}
            />
          </label> : null}
          <div className="receiving-origin">
            <label className="receiving-field">
              <span>正式款号</span>
              <div className="receiving-style-input">
                {searchIcon}
                <input
                  aria-label="正式款号"
                  type="search"
                  autoComplete="off"
                  inputMode="text"
                  placeholder="输入完整款号或末尾至少4位"
                  value={styleNo}
                  disabled={busy||Boolean(pendingScope)}
                  onFocus={() => setStyleMenuOpen(true)}
                  onBlur={() => window.setTimeout(() => setStyleMenuOpen(false), 120)}
                  onChange={(event) => {
                    setStyleNo(event.target.value);
                    setSelectedCutting(null);
                    setCuttingOptions([]);
                    setCuttingOptionsQuery("");
                    setStyleMenuOpen(true);
                    pendingKey.current = null;
                  }}
                />
                {styleMenuOpen && cuttingOptionsQuery === styleNo.trim().toUpperCase() && cuttingOptions.length > 0 ? <div className="receiving-style-menu" role="listbox">
                  {cuttingOptions.map((item) => <button
                    type="button"
                    key={item.cuttingOrderId}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setStyleNo(item.styleNo);
                      setSelectedCutting(item);
                      setStyleMenuOpen(false);
                      pendingKey.current = null;
                    }}
                  ><strong>{item.styleNo}</strong><small>{item.supplierName}{item.color ? ` · ${item.color}` : ""} · 实裁 {formatBusinessDecimal(item.actualCutCount)} 件{item.styleConflictCount > 1 ? " · 同款号多条，请核对工厂/颜色" : ""}</small></button>)}
                </div> : null}
              </div>
            </label>
            {origin}
          </div>
          {summary}
          {quantities}
          <div className="receiving-images">
            <div className="receiving-images-heading">
              <span>送货单图片<span aria-hidden="true">*</span></span>
              <small>{backfill ? "补录必传，最多 3 张" : "首次必传，最多 3 张"}</small>
            </div>
            <div className="receiving-image-list">
              {images.map((image, index) => <article key={image.previewUrl}>
                <button type="button" onClick={event => setPreview({ image, trigger: event.currentTarget })}>
                  <img src={image.previewUrl} alt="" />
                  <span>送货单 {index + 1}<small>点击预览</small></span>
                </button>
                <button type="button" disabled={busy} onClick={() => removeImage(index)}>移除</button>
              </article>)}
              <label className="receiving-image-upload">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z" /><circle cx="12" cy="13" r="4" /></svg>
                {images.length >= MAX_RECEIVING_IMAGES ? "已达3张" : "选择图片"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={busy || images.length >= MAX_RECEIVING_IMAGES}
                  onChange={(event) => { selectImages(event.target.files); event.target.value = ""; }}
                />
              </label>
            </div>
            {preview && <ReceivingDialog title="送货单预览" returnFocus={preview.trigger} onClose={() => setPreview(null)}>
              <img src={preview.image.previewUrl} alt={preview.image.file.name} />
              <Button variant="secondary" onClick={() => setPreview(null)}>关闭</Button>
            </ReceivingDialog>}
          </div>
          {message ? <p className="receiving-message" role="status">{message}</p> : null}
          <div className="receiving-form-actions">
          <button className="receiving-cancel" type="button" disabled={busy} onClick={() => { updateDraft({ basis: null }); clearImages(); setBackfill(false); setOpen(false); }}>返回</button>
          <Button variant="primary" className="receiving-submit" disabled={busy||awaitingFactory||missingBasis} onClick={() => void submit()}>{busy ? "提交中…" : backfill ? "提交补录" : "提交收货"}</Button>
          </div>
        </Surface>
      )}
      {!open && message ? <p className="receiving-message" role="status">{message}</p> : null}
    </section>
  </main>;
}

export {requestJson as receivingRequestJson};

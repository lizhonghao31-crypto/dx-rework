import type {ReceiptWorkStage} from '@dx-rework/contracts/production-readiness';
import {receivingTime} from './receiving-time.js';
import {deliveryNoteBasisLabels,deliveryNoteComparisonQuantity,receiptSourceLabels} from '@dx-rework/contracts';
import {ReceiptImagePicker} from './receipt-image-picker.js';
import {ReceivingDeliveryNoteField} from './receiving-delivery-note-field.js';
import {PackingReceiptAllocationFields} from './packing-receipt-allocation-fields.js';
import {useReceivingBoardRead,localDate} from "./receiving-board-read.js";
import {useReceivingBoardEditSession} from "./receiving-board-edit-session.js";
import type {BoardStatus,BoardRow,ReceivingAttachment,ReworkStatus} from "./receiving-board-types.js";
import { Button } from "@dx-rework/ui";
import {digitalDetailReturnUrl} from "./digital-detail-route.js";

import { NavigationIcon } from "./navigation-icons.js";
import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import { KpiInstrument, StatusBadge, Surface } from "@dx-rework/ui";
import { lazy, Suspense, useState } from "react";

import { createWebUrls } from "../url-contract.js";
import { ReceivingDialog } from "./receiving-dialog.js";
import { ImageViewer } from "./image-viewer.js";
import { ListPagination } from "./list-pagination.js";
import { alertInApp } from "./system-dialog.js";
import "./order-board-page.css";
import "./legacy-ui.css";

const PendingReceivingBoard=lazy(()=>import('./pending-receiving-board.js').then(module=>({default:module.PendingReceivingBoard})));
const { apiUrl, pageUrl } = createWebUrls(import.meta.env.BASE_URL);


const dateTime = (value: string): string => receivingTime(value,{
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const historyDateTime = (value: string): string => receivingTime(value,{
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const quantity = (value: number): string => formatBusinessDecimal(value);
const signedQuantity = (value: number): string => `${value > 0 ? "+" : ""}${quantity(value)}件`;

const reworkLabel = (status: ReworkStatus,finishing=false,readonly=false,stage?:ReceiptWorkStage|null): string => {
  if(readonly&&status==='draft')return finishing?'做尾草稿':'返工草稿';
  if(finishing){
    if(status==='draft')return '继续填写做尾';
    if(status==='completed')return '做尾结束';
    if(stage==='configure')return '待配置工序';
    return stage==='finishing'?'正在做尾':'查看做尾单';
  }
  if (status === "draft") return "继续填写";
  if (status === "active") return "正在返工";
  if (status === "completed") return "返工结束";
  return "查看原单";
};

const responseError = async (response: Response, fallback: string): Promise<string> => {
  const body = await response.json().catch(() => null) as Readonly<{
    message?: string;
    error?: Readonly<{ message?: string }>;
  }> | null;
  return body?.error?.message ?? body?.message ?? fallback;
};

const attachmentUrl = (attachmentId: string, mode: "preview" | "download"): string =>
  apiUrl(`tools/attachments/${attachmentId}/download?mode=${mode}`);

export function OrderBoardPage() {
  return new URLSearchParams(window.location.search).get('view')==='pending'
    ?<Suspense fallback={<p role="status">读取中，请稍候</p>}><PendingReceivingBoard/></Suspense>:<OrderBoardOriginal/>;
}

function OrderBoardOriginal() {
  const targetValues=new URLSearchParams(window.location.search).getAll("receivingBatchId");
  const targetBatchId=targetValues[0];
  const invalidTarget=targetValues.length>1||Boolean(targetValues.length&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetBatchId??""));
  const motherReturn=digitalDetailReturnUrl(new URLSearchParams(window.location.search).get("returnTo"),import.meta.env.BASE_URL);
  const {
    startDate,setStartDate,endDate,setEndDate,query,setQuery,
    status,setStatus,debouncedQuery,data,message,pageLoading,paginationAvailable,
    canReceive,canInitiate,canInitiateFinishing,canExport,canResolveDifferences,canManagePacking,
    isRoot,setRefreshToken,retryRead,setPage,expandedRows,readFailed,resetPagination,
    toggleHistory
  } = useReceivingBoardRead(targetBatchId,invalidTarget);
  const {
    noteBasis,setNoteBasis,waste,setWaste,
    editing,setEditing,correctingReceipt,setCorrectingReceipt,deleting,setDeleting,
    editStyleNo,setEditStyleNo,editDocumentQuantity,setEditDocumentQuantity,editActualQuantity,setEditActualQuantity,
    editDefectiveQuantity,setEditDefectiveQuantity,editImages,setEditImages,receiptSource,setReceiptSource,
    receiptDocumentQuantity,setReceiptDocumentQuantity,receiptActualQuantity,setReceiptActualQuantity,receiptDefectiveQuantity,setReceiptDefectiveQuantity,
    mutationBusy,boardMutation,mutationUnknown,mutationMessage,setMutationMessage,packingEditing,
    setPackingEditing,packingQuantity,setPackingQuantity,packingTimeMode,setPackingTimeMode,packingTimeValue,setPackingTimeValue,packingAllocationsEnabled,setPackingAllocationsEnabled,packingAllocationDrafts,setPackingAllocationDrafts,differenceEditing,differenceResult,setDifferenceResult,
    differenceImages,closeDifference,selectDifferenceImages,openPacking,submitPacking,openDifference,
    submitDifference,openEdit,openReceiptCorrection,submitReceiptCorrection,submitCorrection,confirmDelete,
    recoveryActions,removeDifferenceImage
  } = useReceivingBoardEditSession(setRefreshToken);
  const noteEditor = (item:BoardRow["receivingHistory"][number],actual:string,defective:string) => {
    const good=Number(actual)-Number(defective);
    const wasteCountNeeded=noteBasis==="including_waste"||noteBasis==="including_both"||item.wasteQuantity!=null;
    const comparison=actual&&defective&&good>=0&&(waste||!wasteCountNeeded)
      ?deliveryNoteComparisonQuantity(good,Number(defective),Number(waste),noteBasis):null;
    return <>
      <label>废布数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" required={wasteCountNeeded} placeholder="未记录" value={waste} disabled={mutationBusy} onChange={event=>setWaste(event.target.value)}/></label>
      {item.deliveryNoteReceiptId?<p>沿用原送货单 · {deliveryNoteBasisLabels[item.deliveryNoteBasis]}</p>:
        <ReceivingDeliveryNoteField value={noteBasis} disabled={mutationBusy} required={item.deliveryNoteBasis!=="unknown"} onChange={setNoteBasis}/>}
      <p className="receipt-comparison-line" aria-live="polite">{noteBasis==="unknown"?"历史未记录包含项，沿用原实收核对":`正品 ${actual&&defective&&good>=0?quantity(good):"—"} 件 · 本次核对 ${comparison==null?"—":quantity(comparison)} 件`}</p>
    </>;
  };
  const [exportBusy, setExportBusy] = useState(false);
  const [attachmentViewer, setAttachmentViewer] = useState<Readonly<{
    attachments: readonly ReceivingAttachment[];
    index: number;
    title?: string;
  }> | null>(null);

  const kpis = !pageLoading&&!readFailed&&!invalidTarget ? data?.kpis : undefined;
  const kpiUnavailable = pageLoading ? "正在读取，暂不计算" : "数据未读到，暂不计算";
  const selectedAttachment = attachmentViewer?.attachments[attachmentViewer.index] ?? null;
  const dateRangeLabel = startDate === endDate ? startDate : `${startDate} 至 ${endDate}`;
  const searchMode = data?.mode === "search";
  const kpiRangeLabel = searchMode ? "全时间 · 不受所选日期影响" : dateRangeLabel;
  const liveOperationSnapshot = searchMode || endDate >= localDate();

  const downloadExport = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const params = new URLSearchParams({ startDate, endDate, status });
      if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim().toUpperCase());
      const response = await fetch(apiUrl(`receiving/board/export?${params.toString()}`), {
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(await responseError(response, "订单回货导出失败"));
      const blobUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = `订单回货-${endDate}.xlsx`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (error) {
      const text = error instanceof Error ? error.message : "订单回货导出失败";
      setMutationMessage(text);
      await alertInApp(text, { title: "导出失败" });
    } finally {
      setExportBusy(false);
    }
  };

  const reworkControl = (row: BoardRow) => {
    const className = "order-board-rework-link";
    const work=row.receivingHistory.find(item=>item.work?.orderId===row.reworkOrderId)?.work;
    const label = reworkLabel(row.reworkStatus,work?.finishing,!canInitiate&&!canInitiateFinishing,work?.stage);
    if (row.reworkStatus === null) return null;
    if (row.reworkOrderId && (canInitiate || canInitiateFinishing)) {
      return <a className={className} href={pageUrl(`ui/tasks/${row.reworkOrderId}`)}>{label}</a>;
    }
    return <span className={`${className} is-readonly`}>{label}</span>;
  };

  const rootControls = (row: BoardRow, mobile: boolean) => {
    if (!isRoot || (!row.rootCorrectable && !row.rootDeletable)) return null;
    return <div className={`order-board-root-actions order-board-root-actions--${mobile ? "mobile" : "desktop"}`}>
      {row.rootCorrectable ? <button type="button" onClick={() => openEdit(row)}>修改</button> : null}
      {row.rootDeletable ? <button type="button" className="is-danger" onClick={() => { if(boardMutation.current.hasUnknown()){setMutationMessage("原提交结果尚未确认，请先核对原提交");return;}setEditing(null); setDeleting(row); setMutationMessage(""); }}>删除</button> : null}
    </div>;
  };

  const actionControls = (row: BoardRow, mobile: boolean) => {
    const root = rootControls(row, mobile);
    if (!root) return null;
    return <div className={`order-board-actions order-board-actions--${mobile ? "mobile" : "desktop"}`}>
      {root}
    </div>;
  };

  const differenceControl = (row: BoardRow, type: "receiving" | "packing") => {
    const value = type === "receiving" ? row.differenceQuantity : row.packingDifferenceQuantity;
    const resolution = type === "receiving"
      ? row.receivingDifferenceResolution
      : row.packingDifferenceResolution;
    const canHandle = canResolveDifferences;
    if (value === null) return <strong>-</strong>;
    return <>
      <strong>{value === 0 ? "无差异" : signedQuantity(value)}</strong>
      {value !== 0 && resolution ? <button
        type="button"
        className="order-board-operation-button is-resolved"
        onClick={() => openDifference(row, type)}
      >已处理</button> : null}
      {value !== 0 && !resolution && canHandle && liveOperationSnapshot ? <button
        type="button"
        className="order-board-operation-button"
        onClick={() => openDifference(row, type)}
      >去处理</button> : null}
      {value !== 0 && !resolution && !canHandle ? <small>未处理</small> : null}
      {value !== 0 && !resolution && canHandle && !liveOperationSnapshot ? <small>历史只读</small> : null}
    </>;
  };
  return <div className="order-board-page" data-legacy-ui="receiving-board">
    <div className="order-board-heading">
      <div className="order-board-heading__title">
        {new URLSearchParams(window.location.search).get("returnTo")==="/ui/receiving"&&<a href={pageUrl("/ui/receiving")}>返回仓库收货</a>}
        {motherReturn&&<a href={motherReturn}>返回这张订单</a>}
        <h1><NavigationIcon route="/ui/orders" size="title" />订单回货</h1>
        <p>快速查看收货数量差异；少收订单默认置顶。</p>
      </div>
      {!targetBatchId&&!invalidTarget&&<div className="order-board-filters">
        {canExport ? <button
          type="button"
          className="order-board-export-button"
          title="按当前筛选导出Excel"
          aria-label="按当前筛选导出Excel"
          disabled={exportBusy}
          onClick={() => void downloadExport()}
        >{exportBusy ? "…" : "导出"}</button> : null}
        <label>开始日期<input type="date" value={startDate} max={endDate} onChange={(event) => { resetPagination(); setStartDate(event.target.value); }} /></label>
        <label>结束日期<input type="date" value={endDate} min={startDate} onChange={(event) => { resetPagination(); setEndDate(event.target.value); }} /></label>
        <label>款号<input type="search" placeholder="快速搜索款号" value={query} onChange={(event) => { resetPagination(); setQuery(event.target.value.toUpperCase()); }} /></label>
        <label>状态<select value={status} onChange={(event) => { resetPagination(); setStatus(event.target.value as BoardStatus); }}>
          <option value="all">全部状态</option>
          <option value="receiving_difference">回货有差异</option>
          <option value="packing_difference">装箱有差异</option>
          <option value="missing_packing">装箱未记录</option>
          <option value="pending">待处理</option>
          <option value="handled">已有处理</option>
          <option value="stale">待复核旧处理</option>
          <option value="normal">正常</option>
          <option value="short">少收</option>
          <option value="extra">多收</option>
          <option value="multiple">多次收货</option>
        </select></label>
      </div>}
      <div className="order-board-heading__action">
        {canReceive ? <><a className="order-board-receiving-link" href={pageUrl("ui/orders?view=pending")}>待收货</a><a className="order-board-receiving-link" href={pageUrl("ui/receiving")}>＋ 仓库收货</a></> : null}
      </div>
    </div>

    <div className="order-board-insights" aria-label="当前筛选异常摘要">
      <button aria-pressed={status === "pending"} disabled={pageLoading && status === "pending"} onClick={() => { resetPagination(); setStatus("pending"); }}>待处理差异 {data?.insights?.pendingCount ?? "—"}</button>
      <button aria-pressed={status === "missing_packing"} disabled={pageLoading && status === "missing_packing"} onClick={() => { resetPagination(); setStatus("missing_packing"); }}>装箱未记录 {data?.insights?.missingPackingCount ?? "—"}</button>
      <button aria-pressed={status === "stale"} disabled={pageLoading && status === "stale"} onClick={() => { resetPagination(); setStatus("stale"); }}>处理后数据变化 {data?.insights?.staleCount ?? "—"}</button>
      {status !== "all" ? <button onClick={() => { resetPagination(); setStatus("all"); }}>查看全部</button> : null}
    </div>
    <div className="order-board-kpis">
      <KpiInstrument
        label={searchMode ? "搜索结果订单数" : "期间收货订单数"}
        value={kpis?quantity(kpis.orderCount):"—"}
        detail={kpis?kpiRangeLabel:kpiUnavailable}
        tone="info"
      />
      <KpiInstrument
        label={searchMode ? "搜索结果累计实收" : "期间实收数量"}
        value={kpis?`${quantity(kpis.receivedQuantity)}件`:"—"}
        detail={kpis?(searchMode ? kpiRangeLabel : `${kpiRangeLabel} · 本期实收`):kpiUnavailable}
        tone="info"
      />
      <KpiInstrument
        label="异常订单数量"
        value={kpis?quantity(kpis.abnormalOrderCount):"—"}
        detail={kpis?(searchMode ? "全时间累计核对数量与送货单数量不一致" : "截至结束日期累计核对数量与送货单数量不一致"):kpiUnavailable}
        tone={!kpis?"info":kpis.abnormalOrderCount ? "warning" : "success"}
      />
      <KpiInstrument label="差异率" value={kpis?`${formatBusinessDecimal(kpis.differenceRate)}%`:"—"} detail={kpis?`绝对差异 ${quantity(kpis.differenceQuantity)} 件`:kpiUnavailable} tone={!kpis?"info":kpis.differenceRate ? "warning" : "success"} />
    </div>

    <div className="order-board-legend" aria-label="差异颜色说明">
      <span><i className="is-short" />少收</span>
      <span><i className="is-extra" />多收</span>
      <span><i className="is-even" />无差异</span>
    </div>

    <div className="order-board-list">
      {data?.rows.map((row) => {
        const tone = row.differenceQuantity < 0 ? "short" : row.differenceQuantity > 0 ? "extra" : "even";
        const historyExpanded = expandedRows.has(row.receivingBatchId);
        return <div className="order-board-item" key={row.receivingBatchId}>
        <Surface className={`order-board-row is-${tone}`}>
          <div className="order-board-row__main">
            <div className="order-board-row__style">
              <div className="order-board-row__style-heading"><span>款号</span>{reworkControl(row)}</div>
              <div className="order-board-row__style-line">
                <strong>{row.styleNo}</strong>
                <StatusBadge tone={row.nativeQualification||tone === "short" ? "danger" : tone === "extra" ? "info" : "success"}>
                  {row.nativeQualification?"原收货待核":tone === "short" ? "少收" : tone === "extra" ? "多收" : "正常"}
                </StatusBadge>
              </div>
              {row.receiptCount >= 1 ? <button
                type="button"
                className="order-board-history-toggle"
                aria-expanded={historyExpanded}
                onClick={() => toggleHistory(row.receivingBatchId)}
              >第{row.receiptCount}次收货 <span>{historyExpanded ? "收起" : "查看记录"}</span></button> : null}
            </div>
            <div className="order-board-row__confirmation-item order-board-row__cutting-confirmation">
              <span>裁床登记人</span>
              <strong>{row.cuttingRecordedBy && row.cuttingRecordedAt ? `${row.cuttingRecordedBy} · ${dateTime(row.cuttingRecordedAt)}` : "—"}</strong>
            </div>
            <div className="order-board-row__confirmation-item order-board-row__receiving-confirmation">
              <span>收货人</span>
              <strong>{row.lastReceiverName} · {dateTime(row.lastReceivedAt)}</strong>
            </div>
            <div className="order-board-row__confirmation-item order-board-row__packing-confirmation">
              <span>装箱确认人</span>
              <strong>{row.packingRecordedBy && row.packingRecordedAt ? `${row.packingRecordedBy} · ${dateTime(row.packingRecordedAt)}` : "-"}</strong>
            </div>
            {actionControls(row, false)}
            {actionControls(row, true)}
          </div>
          <div className="order-board-row__facts">
            <div className="order-board-row__cutting">
              <span>实裁数</span>
              <strong>{row.actualCutCount === null ? "—" : `${quantity(row.actualCutCount)}件`}</strong>
            </div>
            <div className="order-board-row__document">
              <span>送货单数量</span>
              <div className="order-board-row__document-value">
                <strong>{quantity(row.documentQuantity)}件</strong>
                {row.attachments.length ? <button
                  type="button"
                  className="order-board-attachment-button"
                  aria-label={`查看${row.styleNo}的送货单附件，共${quantity(row.attachments.length)}张`}
                  onClick={() => setAttachmentViewer({ attachments: row.attachments, index: 0 })}
                >查看{row.attachments.length > 1 ? `(${row.attachments.length})` : ""}</button> : null}
              </div>
            </div>
            <div className="order-board-row__actual"><span>{row.nativeQualification?'原账登记':'实收'}</span><strong>{quantity(row.cumulativeActualQuantity)}件</strong>
             {row.nativeQualification&&<small>正式有效实收 {row.nativeQualification.effectiveQuantity===null?'暂无可计数量':`${quantity(row.nativeQualification.effectiveQuantity)}件`} · {row.nativeQualification.pendingReceiptCount} 笔待核</small>}</div>
            <div className="order-board-row__defective"><span>次品/废片</span>
              <strong>{quantity(row.cumulativeDefectiveQuantity)} 件 / {row.wasteQuantity==null?"—":quantity(row.wasteQuantity)+" 片"}</strong></div>
            <div className="order-board-operation order-board-row__difference">
              <span>收货差异</span>
              <small>核对 {quantity(row.comparisonQuantity)}件{!row.comparisonProven&&" · 含历史未记录项"}</small>
              <div>{differenceControl(row, "receiving")}</div>
            </div>
            <div className="order-board-operation order-board-row__packing">
              <span>装箱数量</span>
              <div>
                <strong>{row.packingQuantity === null ? (row.packingScopeUnresolved?"待核":"-") : `${quantity(row.packingQuantity)}件`}</strong>
                {row.packingActualTime?.precision==='instant'?<small>实际 {new Date(row.packingActualTime.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</small>:row.packingActualTime?.precision==='date'?<small>实际 {row.packingActualTime.date}</small>:null}
                {canManagePacking && liveOperationSnapshot && (row.packingQuantity === null && !row.packingScopeUnresolved || isRoot) ? <button
                  type="button"
                  className="order-board-packing-button"
                  onClick={() => openPacking(row)}
                >{row.packingScopeUnresolved?"核对":row.packingQuantity === null ? "录入" : "修改"}</button> : null}
              </div>
            </div>
            <div className="order-board-operation order-board-row__packing-difference">
              <span>装箱差异</span>
              <div>{differenceControl(row, "packing")}</div>
            </div>
          </div>
        </Surface>
        {row.staleResolution ? <details className="order-board-stale-resolution"><summary>处理后数据已变化 · 待复核</summary>
          <p>旧处理对应当时快照，请按当前数量重新核对。原处理记录保留。</p>
          {row.resolutionHistory?.map(record => <div key={record.resolutionId}><strong>{record.differenceType === "receiving" ? "收货" : "装箱"}历史差异 {signedQuantity(record.differenceQuantity)}{record.comparisonQuantity!=null&&` · 核对 ${quantity(record.comparisonQuantity)}件`}</strong><span>{record.result} · {record.handledBy} · {historyDateTime(record.handledAt)}</span>
            {record.attachments?.length ? <button onClick={() => setAttachmentViewer({ attachments: record.attachments!, index: 0, title: "历史处理凭证" })}>查看处理凭证</button> : null}
          </div>)}
        </details> : null}
        {historyExpanded ? <section className="order-board-history" aria-label={`${row.styleNo}多次收货记录`}>
          {[...row.receivingHistory].reverse().map((item) => {
            const first=item.deliveryNoteReceiptId?row.receivingHistory.find(r=>r.receiptId===item.deliveryNoteReceiptId):null;
            const basis={including_defects:'含次品，不含废片',including_waste:'含废片，不含次品',including_both:'含次品和废片',excluding_defects:'都不包含',unknown:'历史未记录'}[item.deliveryNoteBasis];
            const work=item.work,workLabel=reworkLabel(work?.status??null,work?.finishing,!canInitiate&&!canInitiateFinishing,work?.stage);
            const historyTone = item.differenceQuantity < 0 ? "short" : item.differenceQuantity > 0 ? "extra" : "even";
            const historyStatus = item.differenceQuantity < 0
              ? `少收${quantity(Math.abs(item.differenceQuantity))}件`
              : item.differenceQuantity > 0
                ? `多收${quantity(item.differenceQuantity)}件`
                : "相符";
            return <article className={`order-board-history__entry is-${historyTone}`} key={item.receiptId}>
              <div>
                <span>第{item.sequence}次收货 · <strong>{item.factoryName??'加工厂未记录'}</strong> {item.poNumber} {item.color}</span>
                <small>收货人 {item.receiverName} · <time dateTime={item.receivedAt}>{historyDateTime(item.receivedAt)}</time></small>
              </div>
              <div>
                <span className="order-board-history__source">{receiptSourceLabels[item.receivingSource]} · {item.deliveryNoteReceiptId
                  ?first?`沿用第 ${first.sequence} 次送货单`:"沿用原送货单"
                  :<span>本次送货单 <strong>{quantity(item.receiptDocumentQuantity)}件</strong></span>}</span>
                <small>{basis}</small>
              </div>
              <div>
                <strong>本次实收 {quantity(item.actualQuantity)} 件</strong>
                <small>次品 {quantity(item.defectiveQuantity)} 件 · 废片 {item.wasteQuantity==null?"—":quantity(item.wasteQuantity)+" 片"}</small>
              </div>
              <div>
                <strong>本次核对 {quantity(item.comparisonQuantity)} 件</strong>
                <small>累计实收 {quantity(item.cumulativeActualQuantity)}件 · <span className="order-board-history__status">{item.pendingQualification?`待核 · ${item.pendingQualification}`:historyStatus}</span></small>
                {work&&((canInitiate||canInitiateFinishing)?<a href={pageUrl(`ui/tasks/${work.orderId}`)}>{workLabel}</a>:<span>{workLabel}</span>)}
              </div>
              {isRoot ? <Button type="button" onClick={() => openReceiptCorrection(item)}>修正本次</Button> : null}
            </article>;
          })}
        </section> : null}
        </div>;
      })}
    </div>
    {message ? <p className="order-board-message" role="status">{message}{readFailed&&<button type="button" disabled={pageLoading} onClick={retryRead}>仅重新读取回货记录</button>}</p> : null}
    {data ? <ListPagination
      page={data.page}
      totalPages={paginationAvailable?data.totalPages:null}
      ariaLabel="订单回货分页"
      onPageChange={setPage}
    /> : null}
    {mutationMessage && !editing && !deleting && !correctingReceipt && !packingEditing && !differenceEditing
      ? <p className="order-board-mutation-message" role="status">{mutationMessage}{recoveryActions}</p>
      : null}

    {attachmentViewer && selectedAttachment ? <ReceivingDialog title={attachmentViewer.title ?? "送货单附件"} onClose={() => setAttachmentViewer(null)}>
      <section
        className="order-board-attachment-modal__content"
        role="region"
        aria-label={`查看${attachmentViewer.title ?? "送货单附件"}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="order-board-attachment-modal__heading">
          <strong>{attachmentViewer.title ?? "送货单附件"} {attachmentViewer.index + 1}/{attachmentViewer.attachments.length}</strong>
          <button type="button" onClick={() => setAttachmentViewer(null)}>关闭</button>
        </div>
        <ImageViewer src={attachmentUrl(selectedAttachment.attachmentId, "preview")} alt={selectedAttachment.filename} />
        <div className="order-board-attachment-modal__actions">
          {attachmentViewer.attachments.length > 1 ? <>
            <button
              type="button"
              disabled={attachmentViewer.index === 0}
              onClick={() => setAttachmentViewer((current) => current && ({ ...current, index: current.index - 1 }))}
            >上一张</button>
            <button
              type="button"
              disabled={attachmentViewer.index === attachmentViewer.attachments.length - 1}
              onClick={() => setAttachmentViewer((current) => current && ({ ...current, index: current.index + 1 }))}
            >下一张</button>
          </> : null}
          <a href={attachmentUrl(selectedAttachment.attachmentId, "download")} rel="noreferrer" target="_blank">下载原图</a>
        </div>
      </section>
    </ReceivingDialog> : null}

    {packingEditing ? <ReceivingDialog title="录入装箱数量" busy={mutationBusy} onClose={() => setPackingEditing(null)}>
      <form className="order-board-dialog" aria-label="录入装箱数量" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void submitPacking(); }}>
        <h2>{packingEditing.packingQuantity === null ? "录入" : "修改"}装箱数量</h2>
        <p>款号：<strong>{packingEditing.styleNo}</strong>。填写当前累计已装箱数量；保存后保留上一版本。</p>
        <label>当前累计已装箱数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" value={packingQuantity} disabled={mutationBusy} onChange={(event) => setPackingQuantity(event.target.value)} /></label>
        <label>实际装箱时间<select aria-label="实际装箱时间" value={packingTimeMode} disabled={mutationBusy} onChange={event=>{setPackingTimeMode(event.target.value as typeof packingTimeMode);setPackingTimeValue('');}}>
          <option value="now">按本单当前时间登记</option><option value="instant">填写实际时间</option><option value="date">只记实际日期</option><option value="unknown">时间未记录</option>
        </select></label>
        {packingTimeMode==='instant'&&<label>实际装箱时间（北京时间）<input type="datetime-local" step="0.001" required value={packingTimeValue} disabled={mutationBusy} onChange={event=>setPackingTimeValue(event.target.value)}/></label>}
        {packingTimeMode==='date'&&<label>实际装箱日期<input type="date" required value={packingTimeValue} disabled={mutationBusy} onChange={event=>setPackingTimeValue(event.target.value)}/></label>}
        <PackingReceiptAllocationFields row={packingEditing} enabled={packingAllocationsEnabled} onEnabled={setPackingAllocationsEnabled} drafts={packingAllocationDrafts} onChange={setPackingAllocationDrafts} disabled={mutationBusy||mutationUnknown}/>
        {mutationMessage ? <p className="order-board-dialog__error" role="alert">{mutationMessage}{recoveryActions}</p> : null}
        <div className="order-board-dialog__actions">
          <button type="button" disabled={mutationBusy} onClick={() => setPackingEditing(null)}>取消</button>
          <button type="submit" className="is-primary" disabled={mutationBusy || mutationUnknown || packingQuantity === ""}>{mutationBusy ? "保存中…" : "保存"}</button>
        </div>
      </form>
    </ReceivingDialog> : null}

    {differenceEditing ? <ReceivingDialog title="差异处理" busy={mutationBusy} onClose={() => closeDifference()}>
      <form className="order-board-dialog order-board-difference-dialog" aria-label={`${differenceEditing.type === "receiving" ? "收货" : "装箱"}差异处理`} onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void submitDifference(); }}>
        <h2>{differenceEditing.type === "receiving" ? "收货差异" : "装箱差异"}{differenceEditing.resolution ? "处理结果" : "去处理"}</h2>
        <dl className="order-board-difference-snapshot">
          <div><dt>款号</dt><dd>{differenceEditing.row.styleNo}</dd></div>
          <div><dt>实收数量</dt><dd>{quantity(differenceEditing.row.cumulativeActualQuantity)}件</dd></div>
          {differenceEditing.type === "receiving"
            ? <div><dt>送货单数量</dt><dd>{quantity(differenceEditing.row.documentQuantity)}件</dd></div>
            : <div><dt>装箱数量</dt><dd>{differenceEditing.row.packingQuantity === null ? "-" : `${quantity(differenceEditing.row.packingQuantity)}件`}</dd></div>}
          {differenceEditing.type==="receiving"&&<div><dt>核对数量</dt><dd>{quantity(differenceEditing.row.comparisonQuantity)}件</dd></div>}
          <div><dt>当前差异</dt><dd>{signedQuantity(differenceEditing.type === "receiving" ? differenceEditing.row.differenceQuantity : differenceEditing.row.packingDifferenceQuantity ?? 0)}</dd></div>
        </dl>
        {differenceEditing.resolution ? <div className="order-board-resolution-detail">
          <strong>处理结果</strong>
          <p>{differenceEditing.resolution.result}</p>
          <small>处理人：{differenceEditing.resolution.handledBy} · {historyDateTime(differenceEditing.resolution.handledAt)}</small>
        </div> : <label>处理结果<textarea maxLength={500} rows={4} value={differenceResult} disabled={mutationBusy} onChange={(event) => setDifferenceResult(event.target.value)} placeholder="填写核对结果和后续处理情况" /></label>}
        {differenceEditing.resolution ? (differenceEditing.resolution.attachments?.length ? <div className="order-board-difference-evidence">
          <strong>处理凭证</strong>
          <div className="order-board-difference-evidence__images">
            {differenceEditing.resolution.attachments.map((attachment, index, attachments) => <button
              key={attachment.attachmentId} type="button" className="order-board-difference-evidence__preview"
              aria-label={`查看处理凭证${index + 1}`}
              onClick={() => setAttachmentViewer({ attachments, index, title: "处理凭证" })}
            ><img src={attachmentUrl(attachment.attachmentId, "preview")} alt={`处理凭证${index + 1}`} /></button>)}
          </div>
        </div> : null) : <div className="order-board-difference-evidence">
          <ReceiptImagePicker label="处理凭证（选填，最多3张）" accept="image/*" count={differenceImages.length}
            limit={3} disabled={mutationBusy} onPick={selectDifferenceImages}/>
          <div className="order-board-difference-evidence__images">
            {differenceImages.map((image) => <div key={image.previewUrl}>
              <img src={image.previewUrl} alt={image.file.name} />
              <button type="button" disabled={mutationBusy} onClick={() => {
                removeDifferenceImage(image);
              }}>移除</button>
            </div>)}
          </div>
        </div>}
        {mutationMessage ? <p className="order-board-dialog__error" role="alert">{mutationMessage}{recoveryActions}</p> : null}
        <div className="order-board-dialog__actions">
          <button type="button" disabled={mutationBusy} onClick={closeDifference}>{differenceEditing.resolution ? "关闭" : "取消"}</button>
          {!differenceEditing.resolution ? <button type="submit" className="is-primary" disabled={mutationBusy || mutationUnknown || !differenceResult.trim()}>{mutationBusy ? "提交中…" : "提交处理"}</button> : null}
        </div>
      </form>
    </ReceivingDialog> : null}

    {correctingReceipt ? <ReceivingDialog title="修正本次收货" busy={mutationBusy} onClose={() => setCorrectingReceipt(null)}>
      <form className="order-board-dialog" aria-label="修正本次收货" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void submitReceiptCorrection(); }}>
        <h2>修正第{correctingReceipt.sequence}次收货</h2>
        <p>原始收货记录不会被覆盖，本次修正会单独保存操作人和时间。</p>
        {correctingReceipt.receivingSource==='initial'||correctingReceipt.receivingSource==='backfill'?<p>收货来源：{correctingReceipt.receivingSource==='initial'?'首次收货':'历史补录'}（沿用原记录）</p>:<label>收货来源<select value={receiptSource} disabled={mutationBusy||Boolean(correctingReceipt.deliveryNoteReceiptId)} onChange={(event) => setReceiptSource(event.target.value as "" | "jiashun" | "other_factory")}>
          <option value="" disabled={correctingReceipt.receivingSource!=='legacy'}>{correctingReceipt.receivingSource==='legacy'?'沿用原来源（历史未分类）':'请选择收货来源'}</option>
          <option value="jiashun">嘉顺收货</option>
          <option value="other_factory">其他工厂收货</option>
        </select></label>}
        <div className="order-board-dialog__quantity-grid">
          <label>本次送货单数量<input type="number" min="1" max="10000000" step="1" inputMode="numeric" value={receiptDocumentQuantity} disabled={mutationBusy||Boolean(correctingReceipt.deliveryNoteReceiptId)} onChange={(event) => setReceiptDocumentQuantity(event.target.value)} /></label>
          <label>本次实际收货数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" value={receiptActualQuantity} disabled={mutationBusy} onChange={(event) => setReceiptActualQuantity(event.target.value)} /></label>
          <label>本次次品数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" value={receiptDefectiveQuantity} disabled={mutationBusy} onChange={(event) => setReceiptDefectiveQuantity(event.target.value)} /></label>
          {noteEditor(correctingReceipt,receiptActualQuantity,receiptDefectiveQuantity)}
        </div>
        {mutationMessage ? <p className="order-board-dialog__error" role="alert">{mutationMessage}{recoveryActions}</p> : null}
        <div className="order-board-dialog__actions">
          <button type="button" disabled={mutationBusy} onClick={() => setCorrectingReceipt(null)}>取消</button>
          <button type="submit" className="is-primary" disabled={mutationBusy || mutationUnknown || (!receiptSource&&!['legacy','initial','backfill'].includes(correctingReceipt.receivingSource)) || !receiptDocumentQuantity || receiptActualQuantity === "" || receiptDefectiveQuantity === ""}>{mutationBusy ? "保存中…" : "保存修正"}</button>
        </div>
      </form>
    </ReceivingDialog> : null}

    {editing ? <ReceivingDialog title="修改收货订单" busy={mutationBusy} onClose={() => setEditing(null)}>
      <form className="order-board-dialog" aria-label="修改收货订单" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void submitCorrection(); }}>
        <h2>修改收货订单</h2>
        <p>{editing.rootDeletable
          ? "款号改成已有款号时会自动合并；原始收货记录与被替换图片继续保留审计。"
          : "可纠正款号和数量；原始收货记录保留，已用于返工的送货单图片不变。"}</p>
        <label>款号<input value={editStyleNo} maxLength={100} disabled={mutationBusy} onChange={(event) => setEditStyleNo(event.target.value.toUpperCase())} /></label>
        <div className="order-board-dialog__quantity-grid">
          <label>送货单数量<input type="number" min="1" max="10000000" step="1" inputMode="numeric" value={editDocumentQuantity} disabled={mutationBusy} onChange={(event) => setEditDocumentQuantity(event.target.value)} /></label>
          <label>实际收货数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" value={editActualQuantity} disabled={mutationBusy} onChange={(event) => setEditActualQuantity(event.target.value)} /></label>
          <label>次品数量<input type="number" min="0" max="10000000" step="1" inputMode="numeric" value={editDefectiveQuantity} disabled={mutationBusy} onChange={(event) => setEditDefectiveQuantity(event.target.value)} /></label>
          {editing.receiptCount===1&&editing.receivingHistory[0]&&noteEditor(editing.receivingHistory[0],editActualQuantity,editDefectiveQuantity)}
        </div>
        {editing.rootDeletable ? <ReceiptImagePicker label="替换送货单图片（可选，1–3张）" accept="image/*"
          count={editImages.length} limit={3} disabled={mutationBusy} replace
          onPick={files => {
            if (files.length > 3) {
              setMutationMessage("替换送货单图片最多3张");
              return;
            }
            setEditImages(Array.from(files));
            setMutationMessage("");
          }}/> : null}
        {editing.rootDeletable
          ? editImages.length > 0
            ? <div>保存后整体替换当前图片。{editImages.map((image,index)=><div key={index} style={{overflowWrap:"anywhere"}}>
                {image.name} <Button type="button" disabled={mutationBusy} onClick={()=>setEditImages(current=>current.filter((_,i)=>i!==index))}>移除</Button>
              </div>)}</div>
            : <small>不选择新图则保留当前图片。</small>
          : <small>返工已发起，送货单图片已锁定。</small>}
        {mutationMessage ? <p className="order-board-dialog__error" role="alert">{mutationMessage}{recoveryActions}</p> : null}
        <div className="order-board-dialog__actions">
          <button type="button" disabled={mutationBusy} onClick={() => setEditing(null)}>取消</button>
          <button type="submit" className="is-primary" disabled={mutationBusy || mutationUnknown || !editStyleNo.trim() || !editDocumentQuantity || editActualQuantity === "" || editDefectiveQuantity === ""}>{mutationBusy ? "保存中…" : "保存修改"}</button>
        </div>
      </form>
    </ReceivingDialog> : null}

    {deleting ? <ReceivingDialog title="删除收货订单" busy={mutationBusy} onClose={() => setDeleting(null)}>
      <div className="order-board-dialog order-board-delete-dialog" aria-label="删除收货订单" onMouseDown={(event) => event.stopPropagation()}>
        <h2>确认删除收货订单？</h2>
        <p>款号：<strong>{deleting.styleNo}</strong></p>
        <p>删除后从订单回货隐藏，原始收货记录与图片仍保留审计。此操作仅限尚未发起返工的订单。</p>
        {mutationMessage ? <p className="order-board-dialog__error" role="alert">{mutationMessage}{recoveryActions}</p> : null}
        <div className="order-board-dialog__actions">
          <button type="button" disabled={mutationBusy} onClick={() => setDeleting(null)}>取消</button>
          <button type="button" className="is-danger" disabled={mutationBusy || mutationUnknown} onClick={() => void confirmDelete()}>{mutationBusy ? "删除中…" : "确认删除"}</button>
        </div>
      </div>
    </ReceivingDialog> : null}
  </div>;
}

import {navigateInternalPage} from './internal-navigation.js';
import {beginForegroundWait} from "./foreground-loading.js";
import {feedbackFetch,feedbackJson,unknownWriteResult} from "./request-response-feedback.js";
import "./rework-governed.css";
import { currentModuleCanWrite } from "./member-module-policy.js";
import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import {
  AttachmentResponseSchema,
  MAX_REWORK_ATTACHMENTS,
  ReworkInitiationOptionsResponseSchema,
  ReworkOrderResponseSchema,
  UploadIntentResponseSchema,
  specialProcessLabel,
  type SpecialProcessType,
  type CreateReworkDraft,
  type ReworkInitiationOptionsResponse,
  type ReworkOrderResponse,
} from "@dx-rework/contracts";
import {
  ReworkSupplyContextOptionsResponseSchema,
  ReworkSupplyContextResponseSchema,
  type ReworkSupplyContextOptionsResponse,
} from "@dx-rework/contracts/rework-supply-context";
import { Button, StatusBadge, Surface } from "@dx-rework/ui";
import { useEffect, useMemo, useRef, useState } from "react";

import { createWebUrls } from "../url-contract.js";
import { createClientRequestId } from "./client-request-id.js";
import {
  currentQcUploadConcurrency,
  currentUploadClientProfile,
  isImageUploadCandidate,
  measureAttachmentUploadStage,
  prepareAndUploadWithConcurrency,
  prepareImageUploadCandidate,
  sha256Hex,
  uploadImageWithNormalizationRetry,
  type AttachmentUploadTimingContext,
} from "./attachment-upload.js";
import { FactorySearch } from "./factory-search.js";
import {
  executeReworkSubmit,
  type PendingSubmitAttempt,
} from "./rework-submission.js";
import { SearchSelect } from "./search-select.js";
import { alertInApp, confirmInApp } from "./system-dialog.js";
import "./rework-v2-form.css";
import { GarmentReceiptCard } from "./garment-receipt-card.js";
import { garmentPhotoUrl } from "./garment-quality-photos.js";
import { digitalDetailReturnUrl } from "./digital-detail-route.js";

const { apiUrl, pageUrl, base: appBase } = createWebUrls(import.meta.env.BASE_URL);
const LOCAL_N01_DRAFT_KEY = "dx-rework:n01-local-draft:v1";

type ApiSchema<T> = Readonly<{ parse(value: unknown): T }>;
type PendingSave = Readonly<{ fingerprint: string; key: string }>;
type UploadedImage = Readonly<{
  attachmentId: string;
  filename: string;
  mimeType: string;
  previewUrl: string;
}>;
type StoredImage = Readonly<{
  attachmentId: string;
  filename: string;
  mimeType: string;
}>;
type ReceivingReworkEntry = Readonly<{
  receivingBatchId: string;
  styleNo: string;
  processingFactorySupplierId: string | null;
  merchandiserUserId: string | null;
  sourceImageAttachmentId: string | null;
  existingReworkOrderId?: string | null;
  receipt?:{poNumber:string|null;color:string|null;quantity:number;receivedAt:string|null;receivedDate:string|null};
}>;
type ReworkInitiationV2FormProps = Readonly<{
  reworkOrderId?: string;
  history?: ReadonlyArray<{label:string;value:string|null}>;
  embedded?: boolean;
  existingAttachmentCount?: number;
  imageRevision?: number;
  onOrderChanged?: () => Promise<void> | void;
}>;

type V2FormState = Readonly<{
  styleNo: string;
  factory: string;
  merchandiserUserId: string;
  tailInspectionRequired: boolean;
  specialProcessType: SpecialProcessType;
  otherCraftDescription: string;
  tailInspectionCostBearer: "" | "own_factory" | "processing_factory";
  washingSupplierId: string;
  embroiderySupplierId: string;
  fabricSupplierId: string;
  embroideryMerchandiserUserId: string;
}>;
type LocalN01Draft = Readonly<{
  schemaVersion: 2;
  receivingBatchId?: string | null;
  form: V2FormState;
  images: readonly StoredImage[];
  savedAt: string;
}>;

const initialReceivingBatchId = (): string | undefined => {
  if (typeof window === "undefined") return undefined;
  return new URLSearchParams(window.location.search).get("receivingBatchId")?.trim() || undefined;
};

const emptyForm = (): V2FormState => ({
  styleNo: "",
  factory: "",
  merchandiserUserId: "",
  tailInspectionRequired: true,
  specialProcessType: "inspection",
  otherCraftDescription: "",
  tailInspectionCostBearer: "",
  washingSupplierId: "",
  embroiderySupplierId: "",
  fabricSupplierId: "",
  embroideryMerchandiserUserId: "",
});

const isFormState = (value: unknown): value is V2FormState => {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const stringFieldsValid = [
    "styleNo",
    "factory",
    "merchandiserUserId",
    "washingSupplierId",
    "embroiderySupplierId",
    "fabricSupplierId",
    "embroideryMerchandiserUserId",
  ].every((key) => typeof row[key] === "string");
  return stringFieldsValid
    && (row.specialProcessType === undefined || ["none", "inspection", "other_craft"].includes(String(row.specialProcessType)))
    && (row.otherCraftDescription === undefined || (typeof row.otherCraftDescription === "string" && row.otherCraftDescription.length <= 100))
    && (row.tailInspectionRequired === undefined || typeof row.tailInspectionRequired === "boolean")
    && (row.tailInspectionCostBearer === undefined
      || row.tailInspectionCostBearer === ""
      || row.tailInspectionCostBearer === "own_factory"
      || row.tailInspectionCostBearer === "processing_factory");
};

const isStoredImage = (value: unknown): value is StoredImage => {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.attachmentId === "string"
    && typeof row.filename === "string"
    && typeof row.mimeType === "string";
};

const readLocalN01Draft = (): LocalN01Draft | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_N01_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2)
      || !isFormState(parsed.form)
      || !Array.isArray(parsed.images)
      || !parsed.images.every(isStoredImage)
      || typeof parsed.savedAt !== "string"
      || (parsed.receivingBatchId !== undefined
        && parsed.receivingBatchId !== null
        && typeof parsed.receivingBatchId !== "string")
    ) return null;
    const requestedBatchId = initialReceivingBatchId();
    if (!requestedBatchId || parsed.receivingBatchId !== requestedBatchId) return null;
    return {
      schemaVersion: 2,
      ...(parsed.receivingBatchId === undefined
        ? {}
        : { receivingBatchId: parsed.receivingBatchId as string | null }),
      form: {
        ...(parsed.form as V2FormState),
        tailInspectionRequired: (parsed.form as Record<string, unknown>).tailInspectionRequired !== false,
        specialProcessType: parsed.form.specialProcessType ?? (parsed.form.tailInspectionRequired === false ? "none" : "inspection"),
        otherCraftDescription: parsed.form.otherCraftDescription ?? "",
        tailInspectionCostBearer: (
          (parsed.form as Record<string, unknown>).tailInspectionCostBearer === "own_factory"
          || (parsed.form as Record<string, unknown>).tailInspectionCostBearer === "processing_factory"
        ) ? (parsed.form as V2FormState).tailInspectionCostBearer : "",
      },
      images: parsed.images as StoredImage[],
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
};

const writeLocalN01Draft = (
  form: V2FormState,
  images: readonly UploadedImage[],
  receivingBatchId?: string,
): void => {
  if (typeof window === "undefined") return;
  const draft: LocalN01Draft = {
    schemaVersion: 2,
    receivingBatchId: receivingBatchId ?? null,
    form,
    images: images.map(({ attachmentId, filename, mimeType }) => ({ attachmentId, filename, mimeType })),
    savedAt: new Date().toISOString(),
  };
  window.localStorage.setItem(LOCAL_N01_DRAFT_KEY, JSON.stringify(draft));
};

const clearLocalN01Draft = (): void => {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LOCAL_N01_DRAFT_KEY);
};

const restoredImage = (image: StoredImage): UploadedImage => ({
  ...image,
  previewUrl: apiUrl(`tools/attachments/${image.attachmentId}/download?mode=preview`),
});

const boundReports=(draft:ReworkOrderResponse)=>draft.attachmentIds.map((attachmentId,index)=>
  restoredImage({attachmentId,filename:`返工报告 ${index+1}`,mimeType:"image/*"}));

const factoryValue = (order: ReworkOrderResponse): string => {
  if (order.processingFactory?.type === "own_factory") return "own_factory";
  if (order.processingFactory?.type === "supplier") return `supplier:${order.processingFactory.supplierId}`;
  return "";
};


async function request<T>(
  path: string,
  schema: ApiSchema<T>,
  init: RequestInit = {},
): Promise<T> {
  const response = await feedbackFetch(apiUrl(path), {
    credentials: "include",
    ...init,
    headers: {
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
  return feedbackJson(response,init.method??'GET',value=>schema.parse(value));
}

const ReceivingReworkEntrySchema: ApiSchema<ReceivingReworkEntry> = {
  parse(value: unknown): ReceivingReworkEntry {
    if (!value || typeof value !== "object") throw new Error("收货订单资料格式错误");
    const row = value as Record<string, unknown>;
    if (typeof row.receivingBatchId !== "string" || typeof row.styleNo !== "string") {
      throw new Error("收货订单资料格式错误");
    }
    return {
      receivingBatchId: row.receivingBatchId,
      ...(row.receipt?{receipt:row.receipt as NonNullable<ReceivingReworkEntry['receipt']>}:{}),
      styleNo: row.styleNo,
      processingFactorySupplierId: typeof row.processingFactorySupplierId === "string"
        ? row.processingFactorySupplierId : null,
      merchandiserUserId: typeof row.merchandiserUserId === "string" ? row.merchandiserUserId : null,
      sourceImageAttachmentId: typeof row.sourceImageAttachmentId === "string"
        ? row.sourceImageAttachmentId : null,
      existingReworkOrderId: typeof row.existingReworkOrderId === "string" ? row.existingReworkOrderId : null,
    };
  },
};

export function ReworkInitiationV2Form({
  reworkOrderId,
  embedded = false,
  existingAttachmentCount = 0,
  imageRevision,
  onOrderChanged,
  history,
}: ReworkInitiationV2FormProps = {}) {
  const isFinishing = !reworkOrderId && !embedded
    && new URLSearchParams(window.location.search).get("kind") === "inhouse_finishing";
  const back=embedded?null:digitalDetailReturnUrl(new URLSearchParams(window.location.search).get('returnTo'),import.meta.env.BASE_URL);
  const receiptId=isFinishing?new URLSearchParams(window.location.search).get("receiptId"):null;
  const [fixedFactory,setFixedFactory]=useState(false);
  const [receipt,setReceipt]=useState<ReceivingReworkEntry['receipt']>();
  const [moduleWritable, setModuleWritable] = useState<boolean | null>(null);
  const [sourceImageAttachmentId, setSourceImageAttachmentId] = useState<string | null>(null);
  useEffect(() => { if(history) return; let active = true; void currentModuleCanWrite("rework").then(value => { if (active) setModuleWritable(value); }).catch(() => { if (active) setModuleWritable(false); }); return () => { active = false; }; }, []);
  const localDraftSeed = reworkOrderId || isFinishing ? null : readLocalN01Draft();
  const receivingBatchId = reworkOrderId
    ? undefined
    : initialReceivingBatchId() ?? localDraftSeed?.receivingBatchId ?? undefined;
  const [form, setForm] = useState<V2FormState>(() => localDraftSeed?.form ?? emptyForm());
  const [options, setOptions] = useState<ReworkInitiationOptionsResponse>({ merchandisers: [], factories: [] });
  const [supplyOptions, setSupplyOptions] = useState<ReworkSupplyContextOptionsResponse>({
    embroideryWashingMerchandisers: [],
    embroideryWashingSuppliers: [],
    fabricSuppliers: [],
  });
  const [order, setOrder] = useState<ReworkOrderResponse | null>(null);
  const [images, setImages] = useState<UploadedImage[]>(() => localDraftSeed?.images.map(restoredImage) ?? []);
  const [imageRetry,setImageRetry] = useState<{images:UploadedImage[];key:string;version:number}|null>(null);
  const [submitted,setSubmitted]=useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState(
    reworkOrderId
      ? "正在读取返工草稿…"
      : localDraftSeed
        ? "已恢复本机保存资料；尚未创建返工单"
        : receivingBatchId
          ? "正在读取收货订单款号…"
          : "请从订单回货发起返工",
  );
  const pendingSave = useRef<PendingSave | null>(null);
  const pendingSubmit = useRef<PendingSubmitAttempt | null>(null);
  const submitting=useRef(false);
  const previewUrls = useRef<string[]>([]);

  useEffect(() => {
    if(history) return;
    const controller=new AbortController();
    const finish=reworkOrderId||receivingBatchId?beginForegroundWait():()=>{};
    let active=true;
    const coreOptions = request(
      isFinishing ? "rework-orders/finishing/initiation-options" : "rework-orders/initiation-options",
      ReworkInitiationOptionsResponseSchema,
      { signal: controller.signal },
    );
    const optionalOptions = isFinishing ? Promise.resolve(supplyOptions) : request(
      "rework-orders/supply-context-options",
      ReworkSupplyContextOptionsResponseSchema,
      { signal: controller.signal },
    );

    if (reworkOrderId) {
      void Promise.all([
        coreOptions,
        optionalOptions,
        request(
          `rework-orders/${reworkOrderId}/draft-v2`,
          ReworkOrderResponseSchema,
          { signal: controller.signal },
        ),
        request(
          `rework-orders/${reworkOrderId}/supply-context`,
          ReworkSupplyContextResponseSchema,
          { signal: controller.signal },
        ),
      ]).then(([core, supply, draft, context]) => {
        if (!active) return;
        setOptions(core);
        setSupplyOptions(supply);
        setOrder(draft);
        if(draft.garmentEntry){
          setFixedFactory(Boolean(factoryValue(draft)));
          setSourceImageAttachmentId(draft.garmentEntry.sourceImageAttachmentId);
          setImages(boundReports(draft));
        }
        setForm({
          styleNo: draft.styleNo ?? "",
          factory: factoryValue(draft),
          merchandiserUserId: draft.merchandiserUserId ?? "",
          tailInspectionRequired: draft.tailInspectionRequired,
          specialProcessType: draft.specialProcessType ?? (draft.tailInspectionRequired ? "inspection" : "none"),
          otherCraftDescription: draft.otherCraftDescription ?? "",
          tailInspectionCostBearer: draft.tailInspectionCostBearer ?? "",
          washingSupplierId: context.washingSupplier?.supplierId ?? supply.embroideryWashingSuppliers.find(item=>item.supplierId===draft.garmentEntry?.washingSupplierId)?.supplierId ?? "",
          embroiderySupplierId: context.embroiderySupplier?.supplierId ?? supply.embroideryWashingSuppliers.find(item=>item.supplierId===draft.garmentEntry?.embroiderySupplierId)?.supplierId ?? "",
          fabricSupplierId: context.fabricSupplier?.supplierId ?? supply.fabricSuppliers.find(item=>item.supplierId===draft.garmentEntry?.fabricSupplierId)?.supplierId ?? "",
          embroideryMerchandiserUserId: context.embroideryMerchandiserUserId ?? supply.embroideryWashingMerchandisers.find(item=>item.userId===draft.garmentEntry?.embroideryMerchandiserUserId)?.userId ?? "",
        });
        setMessage(draft.originalQualityReportAvailable ? '草稿已读取 · 可沿用原质检报告' : `草稿已读取 · 当前已有 ${formatBusinessDecimal(draft.attachmentIds.length)} 份报告`);
      }).catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) return;
        setMessage(error instanceof Error ? error.message : "返工草稿加载失败");
      }).finally(finish);
    } else if (receivingBatchId) {
      void Promise.all([
        coreOptions,
        optionalOptions,
        request(
          `rework-orders/${isFinishing ? "finishing/" : ""}receiving-entry/${encodeURIComponent(receivingBatchId)}${receiptId!==null?"?"+new URLSearchParams({receiptId}):""}`,
          ReceivingReworkEntrySchema,
          { signal: controller.signal },
        ),
      ]).then(async ([core, supply, receivingEntry]) => {
        if (!active) return;
        setReceipt(receivingEntry.receipt);
        if (isFinishing && receivingEntry.existingReworkOrderId) {
          const existing = await request(
            `rework-orders/finishing/drafts/${receivingEntry.existingReworkOrderId}`,
            ReworkOrderResponseSchema, { signal: controller.signal },
          );
          if (!active) return;
          setOrder(existing);
          setSourceImageAttachmentId(receivingEntry.sourceImageAttachmentId);
          setOptions(core);
          setForm(current=>({...current,styleNo:existing.styleNo??receivingEntry.styleNo,
            factory:factoryValue(existing),
            merchandiserUserId:existing.merchandiserUserId??''}));
          setMessage("已恢复这笔收货的做尾草稿");
          return;
        }
        setSourceImageAttachmentId(receivingEntry.sourceImageAttachmentId);
        setOptions(core);
        setSupplyOptions(supply);
        const linkedFactory = receivingEntry.processingFactorySupplierId
          && core.factories.some((factory) => factory.supplierId === receivingEntry.processingFactorySupplierId)
          ? `supplier:${receivingEntry.processingFactorySupplierId}` : "";
        const linkedMerchandiser = receivingEntry.merchandiserUserId
          && core.merchandisers.some((item) => item.userId === receivingEntry.merchandiserUserId)
          ? receivingEntry.merchandiserUserId : "";
        setForm((current) => ({
          ...current,
          styleNo: receivingEntry.styleNo,
          factory: linkedFactory || current.factory,
          merchandiserUserId: linkedMerchandiser || current.merchandiserUserId,
        }));
        setFixedFactory(Boolean(receiptId&&linkedFactory));
        setMessage(linkedFactory && linkedMerchandiser
          ? "已从源订单自动带入款号、加工厂和订单跟单"
          : "已从订单回货读取款号；未能确认的资料请补充");
      }).catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) return;
        setMessage(error instanceof Error ? error.message : "收货订单资料加载失败");
      }).finally(finish);
    }

    return()=>{active=false;controller.abort();finish();};
  }, [receivingBatchId, reworkOrderId, isFinishing,receiptId]);

  useEffect(() => () => {
    previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrls.current = [];
  }, []);

  // The original order sidebar also permits uploads. Refresh its report ids and version
  // without resetting unsaved selections in the initiation form.
  useEffect(()=>{
    if(!embedded||!order||!imageRevision||imageRevision!==order.version+1)return;
    const abort=new AbortController();
    void request(`rework-orders/${order.reworkOrderId}/draft-v2`,ReworkOrderResponseSchema,{signal:abort.signal})
      .then(updated=>{
        if(abort.signal.aborted||updated.reworkOrderId!==order.reworkOrderId||updated.version!==imageRevision)return;
        setOrder(updated);
        if(updated.garmentEntry)setImages(boundReports(updated));
        pendingSave.current=null;pendingSubmit.current=null;
        setMessage("已更新报告图片");
      }).catch(reason=>{if(!abort.signal.aborted)setMessage(reason instanceof Error?reason.message:"请刷新原单核对报告");});
    return()=>abort.abort();
  },[embedded,imageRevision,order]);

  const availableImageCount = reworkOrderId
    ? order?.attachmentIds.length ?? existingAttachmentCount
    : images.length;
  const historicalValue=(label:string)=>history?.find(field=>field.label===label)?.value ?? "—";
  const canUseOtherCraft = !isFinishing && ((!reworkOrderId && !order) || order?.specialProcessType != null);
  const displayedMode = history
    ? historicalValue("工艺类型") === "其他工艺" ? "other_craft" : historicalValue("需要整查") === "是" ? "inspection" : "none"
    : form.specialProcessType;
  const specialLabel = specialProcessLabel({ specialProcessType: displayedMode });
  const specialFields = canUseOtherCraft ? {
    specialProcessType: form.specialProcessType,
    otherCraftDescription: form.specialProcessType === "other_craft" ? form.otherCraftDescription.trim() || null : null,
  } : {};
  const submissionIssue = !form.styleNo.trim()
    ? "请填写款号。"
    : !form.factory
      ? "请选择加工厂。"
      : !form.merchandiserUserId
        ? "请选择订单跟单。"
        : !isFinishing && form.specialProcessType === "other_craft" && !form.otherCraftDescription.trim()
          ? "请填写其他工艺内容。"
        : !isFinishing && form.tailInspectionRequired && !form.tailInspectionCostBearer
          ? `请选择${specialLabel}费用承担方。`
          : !isFinishing && availableImageCount <= 0 && !order?.originalQualityReportAvailable
            ? "请至少上传 1 张返工报告图片。"
            : null;
  const complete = submissionIssue === null;

  const coreFactory = (): CreateReworkDraft["processingFactory"] => {
    if (form.factory === "own_factory") return { type: "own_factory" };
    if (!form.factory.startsWith("supplier:")) return undefined;
    const supplierId = form.factory.slice("supplier:".length);
    const selected = options.factories.find((factory) => factory.supplierId === supplierId);
    return selected ? { type: "supplier", supplierId: selected.supplierId } : undefined;
  };

  const fingerprint = (): string => JSON.stringify({
    reworkOrderId: reworkOrderId ?? null,
    reworkKind: isFinishing ? "inhouse_finishing" : "qc_rework",
    receivingBatchId: receivingBatchId ?? null,receiptId,
    styleNo: form.styleNo.trim(),
    factory: form.factory,
    merchandiserUserId: form.merchandiserUserId,
    tailInspectionRequired: form.tailInspectionRequired,
    ...specialFields,
    tailInspectionCostBearer: form.tailInspectionRequired ? form.tailInspectionCostBearer : null,
    attachmentIds: images.map((image) => image.attachmentId),
  });

  const saveKey = (): string => {
    const nextFingerprint = fingerprint();
    if (pendingSave.current?.fingerprint === nextFingerprint) return pendingSave.current.key;
    const key = createClientRequestId();
    pendingSave.current = { fingerprint: nextFingerprint, key };
    return key;
  };

  const saveSupplyContext = async (targetOrderId: string): Promise<void> => {
    await request(
      `rework-orders/${targetOrderId}/supply-context`,
      ReworkSupplyContextResponseSchema,
      {
        method: "PUT",
        body: JSON.stringify({
          washingSupplierId: form.washingSupplierId || null,
          embroiderySupplierId: form.embroiderySupplierId || null,
          fabricSupplierId: form.fabricSupplierId || null,
          embroideryMerchandiserUserId: form.embroideryMerchandiserUserId || null,
        }),
      },
    );
  };

  const persistServerDraft = async (clearPendingSubmit = true): Promise<ReworkOrderResponse> => {
    if (isFinishing && order) return order;
    const processingFactory = coreFactory();
    const key = saveKey();
    let saved: ReworkOrderResponse;

    if (reworkOrderId) {
      if (!order) throw new Error("草稿仍在加载，请稍后重试");
      saved = await request(
        `rework-orders/${reworkOrderId}/draft-v2`,
        ReworkOrderResponseSchema,
        {
          method: "PUT",
          headers: { "idempotency-key": key },
          body: JSON.stringify({
            expectedVersion: order.version,
            styleNo: form.styleNo.trim() || null,
            merchandiserUserId: form.merchandiserUserId || null,
            processingFactory: processingFactory ?? null,
            tailInspectionRequired: form.tailInspectionRequired,
            ...specialFields,
            tailInspectionCostBearer: form.tailInspectionRequired
              ? form.tailInspectionCostBearer || null
              : null,
          }),
        },
      );
    } else {
      const payload = {
        styleNo: form.styleNo.trim() || null,
        merchandiserUserId: form.merchandiserUserId || null,
        tailInspectionRequired: isFinishing ? false : form.tailInspectionRequired,
        ...specialFields,
        tailInspectionCostBearer: isFinishing ? null : form.tailInspectionRequired
          ? form.tailInspectionCostBearer || null
          : null,
        processingFactory: processingFactory ?? null,
        attachmentIds: isFinishing ? [] : images.map((image) => image.attachmentId),
      };
      saved = order
        ? await request(
            `rework-orders/${order.reworkOrderId}/draft`,
            ReworkOrderResponseSchema,
            {
              method: "PUT",
              headers: { "idempotency-key": key },
              body: JSON.stringify({ expectedVersion: order.version, ...payload }),
            },
          )
        : await request(
            isFinishing ? "rework-orders/finishing/drafts" : "rework-orders/drafts",
            ReworkOrderResponseSchema,
            {
              method: "POST",
              headers: { "idempotency-key": key },
              body: JSON.stringify({
                receivingBatchId,...(receiptId!==null?{receiptId}:{}),
                ...payload,
              }),
            },
          );
    }

    setOrder(saved);
    pendingSave.current = null;
    if (clearPendingSubmit) pendingSubmit.current = null;
    if (!isFinishing) await saveSupplyContext(saved.reworkOrderId);
    return saved;
  };

  const save = async (): Promise<void> => {
    if (busy || uploading || imageRetry || submitted || submitting.current) return;
    setBusy(true);
    try {
      if (!reworkOrderId && !order) {
        if (!receivingBatchId) throw new Error("请从订单回货发起返工");
        writeLocalN01Draft(form, images, receivingBatchId);
        pendingSubmit.current = null;
        setMessage("已保存到本机；尚未创建返工单");
        return;
      }
      const saved = await persistServerDraft();
      setMessage(saved.hasOtherOpenStyleOrder
        ? "同款号存在其他未完结单；系统仅提示，不会自动合并"
        : `草稿已保存 · ${saved.styleNo ?? "未填款号"}`);
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : "草稿保存失败");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (): Promise<void> => {
    if (busy || uploading || imageRetry || submitted || submitting.current) return;
    if (submissionIssue) {
      setMessage(submissionIssue);
      await alertInApp(submissionIssue, { title: isFinishing ? "做尾单暂不能提交" : "返工单暂不能提交", confirmLabel: "知道了" });
      return;
    }
    submitting.current=true;
    if (!(await confirmInApp(isFinishing ? "确认提交本厂做尾？" : "确认提交返工单？"))) {submitting.current=false;return;}
    setBusy(true);
    setMessage(isFinishing ? "正在提交做尾…" : "正在提交返工…");
    try {
      const submitted = await executeReworkSubmit(
        order,
        pendingSubmit.current,
        () => persistServerDraft(false),
        (saved) => {
          const attempt: PendingSubmitAttempt = {
            reworkOrderId: saved.reworkOrderId,
            body: { expectedVersion: saved.version },
            key: createClientRequestId(),
          };
          pendingSubmit.current = attempt;
          return attempt;
        },
        (attempt) => request(
          `rework-orders/${attempt.reworkOrderId}/${isFinishing ? "finishing/" : ""}submit-v2`,
          ReworkOrderResponseSchema,
          {
            method: "POST",
            headers: { "idempotency-key": attempt.key },
            body: JSON.stringify(attempt.body),
          },
        ),
      );
      pendingSubmit.current = null;
      setOrder(submitted);
      setSubmitted(true);
      if(!reworkOrderId&&!isFinishing)clearLocalN01Draft();
      if (embedded) {
        setMessage(`已提交 ${submitted.reworkNo ?? "返工单"}`);
        await onOrderChanged?.();
      } else {
        if(order?.garmentEntry && back){
          try{sessionStorage.setItem('garment-result:'+back,'已提交返工单 '+(submitted.reworkNo??''));}catch{/* 保存不依赖浏览器缓存 */}
          await navigateInternalPage(back,{replace:true});
          return;
        }
        setMessage(`已提交 ${submitted.reworkNo ?? (isFinishing ? "做尾单" : "返工单")}，正在进入订单详情…`);
        // Task return paths are app-relative, including on /acceptance/.
        const source = isFinishing && back ? "?" + new URLSearchParams({ returnTo: "/" + back.slice(appBase.length) }) : "";
        window.setTimeout(() => window.location.assign(pageUrl(`ui/tasks/${submitted.reworkOrderId}`) + source), 250);
      }
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : isFinishing ? "提交做尾失败" : "提交返工失败");
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  };

  const bindReports=async(attempt:NonNullable<typeof imageRetry>)=>{
    if(!order?.garmentEntry)return;
    const attachmentIds=attempt.images.map(image=>image.attachmentId);
    setUploading(true);
    try{
      const saved=await request(`rework-orders/${order.reworkOrderId}/draft-v2`,ReworkOrderResponseSchema,{
        method:"PUT",headers:{"idempotency-key":attempt.key},
        body:JSON.stringify({expectedVersion:attempt.version,attachmentIds}),
      });
      if(saved.reworkOrderId!==order.reworkOrderId||saved.version!==attempt.version+1||
         saved.attachmentIds.length!==attachmentIds.length||!attachmentIds.every(id=>saved.attachmentIds.includes(id))){
        throw new Error("未取得本单报告保存回执");
      }
      setOrder(saved);setImageRetry(null);setImages(attempt.images);
      pendingSave.current=null;pendingSubmit.current=null;
      setMessage(attachmentIds.length?"已更新返工报告":saved.originalQualityReportAvailable?"已恢复原质检报告":"已移除返工报告");
      if(embedded)try{await onOrderChanged?.();}catch{setMessage("报告已保存，请刷新原单查看最新资料");}
    }catch(reason){
      setImageRetry(unknownWriteResult(reason)?attempt:null);
      setMessage(reason instanceof Error?reason.message:"请核对本单返工报告");
    }finally{setUploading(false);}
  };

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0 || uploading || busy || imageRetry || submitted || (embedded && !order?.garmentEntry)) return;
    const selected = Array.from(files);
    if (images.length + selected.length > MAX_REWORK_ATTACHMENTS) {
      setMessage(`每张返工单最多上传 ${MAX_REWORK_ATTACHMENTS} 张报告图片`);
      return;
    }
    if (selected.some((file) => !isImageUploadCandidate(file))) {
      setMessage("报告仅支持图片格式");
      return;
    }
    setUploading(true);
    setMessage(`正在上传 ${formatBusinessDecimal(selected.length)} 张报告图片…`);
    const uploadConcurrency = currentQcUploadConcurrency();
    try {
      const profile = currentUploadClientProfile();
      const uploaded = await prepareAndUploadWithConcurrency(
        selected,
        uploadConcurrency,
        async (file, index) => {
          const baseTiming: AttachmentUploadTimingContext = {
            diagnosticId: createClientRequestId(),
            ...profile,
            originalBytes: file.size,
            uploadBytes: file.size,
            mimeType: file.type,
          };
          const prepared = await measureAttachmentUploadStage(
            baseTiming,
            "prepare",
            () => prepareImageUploadCandidate(file),
          );
          const timing = { ...baseTiming, uploadBytes: prepared.size };
          const sha256 = await measureAttachmentUploadStage(timing, "hash", () => sha256Hex(prepared));
          return { file: prepared, timing, sha256, index };
        },
        async ({ file, timing, sha256 }, source, index): Promise<UploadedImage> => {
          setMessage(`正在上传第 ${index + 1}/${selected.length} 张报告图片…`);
          return uploadImageWithNormalizationRetry(source, file, async (candidate) => {
            const candidateTiming = candidate === file
              ? timing
              : { ...timing, uploadBytes: candidate.size, mimeType: candidate.type };
            const candidateSha256 = candidate === file
              ? sha256
              : await measureAttachmentUploadStage(
                  candidateTiming,
                  "hash",
                  () => sha256Hex(candidate),
                );
            const intent = await measureAttachmentUploadStage(
              candidateTiming,
              "intent",
              () => request(
                "tools/attachments/upload-intents",
                UploadIntentResponseSchema,
                {
                  method: "POST",
                  body: JSON.stringify({
                    filename: candidate.name,
                    mimeType: candidate.type,
                    sizeBytes: candidate.size,
                    sha256: candidateSha256,
                  }),
                },
              ),
            );
            const upload = new FormData();
            for (const [name, value] of Object.entries(intent.uploadFields)) upload.append(name, value);
            upload.append("file", candidate);
            const response = await measureAttachmentUploadStage(
              candidateTiming,
              "oss",
              () => fetch(intent.uploadUrl, { method: "POST", body: upload }),
            );
            if (!response.ok) throw new Error(`${source.name} 上传失败`);
            const finalized = await measureAttachmentUploadStage(
              candidateTiming,
              "finalize",
              () => request(
                `tools/attachments/${intent.attachmentId}/finalize`,
                AttachmentResponseSchema,
                { method: "POST" },
              ),
            );
            const previewUrl = URL.createObjectURL(candidate);
            previewUrls.current.push(previewUrl);
            return {
              attachmentId: finalized.attachmentId,
              filename: finalized.filename,
              mimeType: finalized.mimeType,
              previewUrl,
            };
          });
        },
      );
      if(order?.garmentEntry){
        await bindReports({images:[...images,...uploaded],key:createClientRequestId(),version:order.version});
        return;
      }
      setImages((current) => [...current, ...uploaded]);
      pendingSave.current = null;
      pendingSubmit.current = null;
      setMessage(`报告上传完成，共 ${formatBusinessDecimal(images.length + uploaded.length)} 张`);
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : "报告上传失败");
    } finally {
      setUploading(false);
    }
  };

  const removeImage = (attachmentId: string): void => {
    if(order?.garmentEntry){
      if(!busy&&!uploading&&!imageRetry&&!submitted)void bindReports({images:images.filter(image=>image.attachmentId!==attachmentId),key:createClientRequestId(),version:order.version});
      return;
    }
    setImages((current) => {
      const removed = current.find((image) => image.attachmentId === attachmentId);
      if (removed && previewUrls.current.includes(removed.previewUrl)) {
        URL.revokeObjectURL(removed.previewUrl);
        previewUrls.current = previewUrls.current.filter((url) => url !== removed.previewUrl);
      }
      return current.filter((image) => image.attachmentId !== attachmentId);
    });
    pendingSave.current = null;
    pendingSubmit.current = null;
  };

  const embroiderySupplierOptions = useMemo(() => supplyOptions.embroideryWashingSuppliers.map((supplier) => ({
    value: supplier.supplierId,
    label: supplier.supplierName,
  })), [supplyOptions.embroideryWashingSuppliers]);
  const fabricSupplierOptions = useMemo(() => supplyOptions.fabricSuppliers.map((supplier) => ({
    value: supplier.supplierId,
    label: supplier.supplierName,
  })), [supplyOptions.fabricSuppliers]);

  const entry=order?.garmentEntry;
  const originalReports=entry&&order?.originalQualityReportAvailable&&!images.length?entry.originalReportIds:[];
  const card=entry??(isFinishing&&receipt?{
    ...receipt,styleNo:form.styleNo,
    factoryName:options.factories.find(f=>`supplier:${f.supplierId}`===form.factory)?.supplierName??(form.factory==='own_factory'?'本厂':null),
    merchandiserName:options.merchandisers.find(m=>m.userId===form.merchandiserUserId)?.displayName??null,
  }:null);
  const sourceId=entry?.receiptId??receiptId;
  const sourceImage=sourceImageAttachmentId&&sourceId?apiUrl(`digital-production/quality/garment/receipts/${sourceId}/style/${sourceImageAttachmentId}`):null;
  if (!history && moduleWritable !== true) return <Surface><p>{moduleWritable === null ? "正在读取操作权限…" : "当前账号仅可查看返工订单。"}</p>{reworkOrderId ? <a href={pageUrl(`ui/tasks/${reworkOrderId}`)}>查看订单详情</a> : null}</Surface>;
  return <div data-dx-ui="governed" className={`rework-v2-page rework-governed${card?" garment-linked":""}${embedded ? " is-embedded" : ""}`}>
    {!embedded ? <div className="rework-v2-heading">
      <div>
        <h1>{isFinishing ? "本厂做尾" : "发起返工"}</h1>
        {back&&<a href={back}>返回清单</a>}
        {!entry&&<p>{receipt?<>{receipt.poNumber} · {receipt.color} · {receipt.receivedAt?new Date(receipt.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):receipt.receivedDate??'日期待核'} · 本笔实收 {receipt.quantity} 件</>:isFinishing ? "沿用订单回货与源单资料发起做尾。" : "只填返工真正需要的资料；款号由订单回货自动带入。"}</p>}
      </div>
      <StatusBadge tone={complete ? "success" : "info"}>{complete ? "可以提交" : "填写中"}</StatusBadge>
    </div> : null}

    <Surface className="rework-v2-core">
      {card?<GarmentReceiptCard source={card} image={sourceImage}/>:<div className="rework-v2-section-heading">
        <div><h2>{embedded ? "返工核心资料" : "核心资料"}</h2><p><strong>*</strong> 为必填；其他资料按实际情况补充。</p></div>
        {embedded ? <StatusBadge tone={availableImageCount || order?.originalQualityReportAvailable ? "success" : "info"}>{order?.originalQualityReportAvailable ? '可沿用原质检报告' : `${formatBusinessDecimal(availableImageCount)} 份报告`}</StatusBadge> : null}
      </div>}
      <div className="rework-v2-grid">
        {!card&&<label><span>款号 <b>*</b></span><input value={history ? historicalValue("款号") : form.styleNo} disabled={Boolean(history) || busy || Boolean(receivingBatchId || order?.receivingBatchId)} readOnly={Boolean(receivingBatchId || order?.receivingBatchId)} onChange={(event) => { setForm({ ...form, styleNo: event.target.value }); pendingSubmit.current = null; }} placeholder="从订单回货自动带入" /></label>}
        {(!card||!(fixedFactory||isFinishing&&order))&&<label><span>加工厂 <b>*</b></span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("加工厂")} /> : <FactorySearch factories={options.factories} value={form.factory} disabled={busy||fixedFactory||Boolean(isFinishing&&order)} onChange={(factory) => { setForm({ ...form, factory, tailInspectionCostBearer: factory === "own_factory" && form.tailInspectionCostBearer === "processing_factory" ? "" : form.tailInspectionCostBearer }); pendingSubmit.current = null; }} />}</div></label>}
        {(!card||!card.merchandiserName||!form.merchandiserUserId)&&<label><span>订单跟单 <b>*</b></span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("订单跟单")} /> : <SearchSelect options={options.merchandisers.map((item) => ({ value: item.userId, label: item.displayName }))} value={form.merchandiserUserId} placeholder="搜索订单跟单" emptyText="没有匹配的订单跟单" disabled={busy||Boolean(isFinishing&&order)} onChange={(merchandiserUserId) => { setForm({ ...form, merchandiserUserId }); pendingSubmit.current = null; }} />}</div></label>}
        {!isFinishing ? <fieldset className="rework-v2-tail-choice" disabled={busy || Boolean(history)}>
          <legend>是否需要整查？</legend>
          <label><input type="radio" name="tailInspectionRequired" checked={displayedMode === "inspection"} onChange={() => { setForm({ ...form, specialProcessType: "inspection", tailInspectionRequired: true }); pendingSubmit.current = null; }} />是</label>
          <label><input type="radio" name="tailInspectionRequired" checked={displayedMode === "none"} onChange={() => { setForm({ ...form, specialProcessType: "none", tailInspectionRequired: false, tailInspectionCostBearer: "" }); pendingSubmit.current = null; }} />否</label>
          {canUseOtherCraft || displayedMode === "other_craft" ? <label><input type="radio" name="tailInspectionRequired" checked={displayedMode === "other_craft"} onChange={() => { setForm({ ...form, specialProcessType: "other_craft", tailInspectionRequired: true }); pendingSubmit.current = null; }} />其他工艺</label> : null}
        </fieldset> : null}
        {!isFinishing && displayedMode === "other_craft" ? <label className="rework-v2-other-craft"><span>其他工艺内容 <b>*</b></span><textarea maxLength={100} value={history ? historicalValue("其他工艺内容") : form.otherCraftDescription} disabled={busy || Boolean(history)} placeholder="请输入需要完成的工艺，最多100字" onChange={(event) => { setForm({ ...form, otherCraftDescription: event.target.value }); pendingSubmit.current = null; }} /></label> : null}
        {!isFinishing && (history ? historicalValue("需要整查")==="是" : form.tailInspectionRequired) ? <fieldset className="rework-v2-tail-choice" disabled={busy || Boolean(history)}>
          <legend>谁承担{specialLabel}费用？ <b>*</b></legend>
          <label><input type="radio" name="tailInspectionCostBearer" checked={(history ? historicalValue("整查费用承担方") : form.tailInspectionCostBearer) === "own_factory"} onChange={() => { setForm({ ...form, tailInspectionCostBearer: "own_factory" }); pendingSubmit.current = null; }} />本厂</label>
          <label><input type="radio" name="tailInspectionCostBearer" checked={(history ? historicalValue("整查费用承担方") : form.tailInspectionCostBearer) === "processing_factory"} disabled={form.factory === "own_factory"} onChange={() => { setForm({ ...form, tailInspectionCostBearer: "processing_factory" }); pendingSubmit.current = null; }} />加工厂</label>
        </fieldset> : null}
      </div>
      {!isFinishing ? <details className="rework-v2-more">
        <summary>更多信息</summary>
        <div className="rework-v2-grid rework-v2-grid--more">
          <label><span>洗水厂</span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("洗水厂")} /> : <SearchSelect options={embroiderySupplierOptions} value={form.washingSupplierId} placeholder="没有可留空" emptyText="没有匹配的洗水厂" disabled={busy} onChange={(washingSupplierId) => { setForm({ ...form, washingSupplierId }); pendingSubmit.current = null; }} />}</div></label>
          <label><span>印绣花厂</span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("印绣花厂")} /> : <SearchSelect options={embroiderySupplierOptions} value={form.embroiderySupplierId} placeholder="没有可留空" emptyText="没有匹配的印绣花厂" disabled={busy} onChange={(embroiderySupplierId) => { setForm({ ...form, embroiderySupplierId }); pendingSubmit.current = null; }} />}</div></label>
          <label><span>面辅料供应商</span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("面辅料供应商")} /> : <SearchSelect options={fabricSupplierOptions} value={form.fabricSupplierId} placeholder="没有可留空" emptyText="没有匹配的面辅料供应商" disabled={busy} onChange={(fabricSupplierId) => { setForm({ ...form, fabricSupplierId }); pendingSubmit.current = null; }} />}</div></label>
          <label><span>印绣花跟单</span><div className="rework-v2-control">{history ? <input readOnly value={historicalValue("印绣花跟单")} /> : <SearchSelect options={supplyOptions.embroideryWashingMerchandisers.map((item) => ({ value: item.userId, label: item.displayName }))} value={form.embroideryMerchandiserUserId} placeholder="没有可留空" emptyText="没有匹配的印绣花跟单" disabled={busy} onChange={(embroideryMerchandiserUserId) => { setForm({ ...form, embroideryMerchandiserUserId }); pendingSubmit.current = null; }} />}</div></label>
        </div>
      </details> : null}
      {isFinishing && !sourceImage && sourceImageAttachmentId ? <div className="rework-v2-image-grid">
        <a href={apiUrl(`tools/attachments/${sourceImageAttachmentId}/download?mode=preview`)} target="_blank" rel="noreferrer">
          <img src={apiUrl(`tools/attachments/${sourceImageAttachmentId}/download?mode=preview`)} alt="源订单款图" />
        </a>
      </div> : null}
      {order?.hasOtherOpenStyleOrder ? <p className="rework-v2-same-style-warning">同款号存在其他未完结单；系统仅提示，不会自动合并</p> : null}
    </Surface>

    {(!embedded || entry) && !isFinishing && !history ? <Surface className="rework-v2-images">
      <div className="rework-v2-section-heading">
        <div><h2>上传报告 <b>*</b></h2><p>{originalReports.length?"更换仅用于本张返工单，原质检报告保留。":<>至少 1 张，最多 {MAX_REWORK_ATTACHMENTS} 张；支持 JPEG / PNG / WebP。</>}</p></div>
        {originalReports.length?<StatusBadge tone="success">已带入本次质检报告</StatusBadge>:<StatusBadge tone={images.length ? "success" : "info"}>{images.length}/{MAX_REWORK_ATTACHMENTS}</StatusBadge>}
      </div>
      {entry&&originalReports.length>0&&<div className="garment-pictures">
        {originalReports.map((id,i)=>{
          const src=garmentPhotoUrl(entry,entry.eventId,id);
          return <a key={id} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`原质检报告 ${i+1}`}/>预览</a>;
        })}
      </div>}
      {imageRetry&&<button type="button" disabled={uploading} onClick={()=>void bindReports(imageRetry)}>重新保存报告</button>}
      <label className="rework-v2-upload">
        <span>{uploading ? "正在上传…" : originalReports.length?"更换":"＋ 上传报告"}</span>
        <input type="file" accept="image/*" multiple disabled={busy || uploading || !!imageRetry || submitted || !!reworkOrderId&&!order || images.length >= MAX_REWORK_ATTACHMENTS} onChange={(event) => { void uploadFiles(event.target.files); event.target.value = ""; }} />
      </label>
      {images.length ? <div className="rework-v2-image-grid">
        {images.map((image) => <article key={image.attachmentId}>
          <a href={image.previewUrl} target="_blank" rel="noreferrer"><img src={image.previewUrl} alt={image.filename} /></a>
          <button type="button" disabled={busy || uploading || !!imageRetry || submitted} onClick={() => removeImage(image.attachmentId)}>移除</button>
        </article>)}
      </div> : null}
    </Surface> : null}

    {!history && <div className="rework-v2-action-area">
      <div className="rework-v2-actions">
        {!isFinishing ? <Button
          type="button"
          disabled={busy || uploading || !!imageRetry || submitted || (Boolean(reworkOrderId) && !order)}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >{busy ? "处理中…" : "保存草稿"}</Button> : null}
        <Button
          type="button"
          variant="primary"
          disabled={busy || uploading || !!imageRetry || submitted || (Boolean(reworkOrderId) && !order)}
          onClick={() => void submit()}
        >{isFinishing ? "提交做尾" : "提交返工"}</Button>
      </div>
      <p className="rework-v2-action-feedback" role="status">{message}</p>
    </div>}
  </div>;
}

export {request as reworkFormRequest};

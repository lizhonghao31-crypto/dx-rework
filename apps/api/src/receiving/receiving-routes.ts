import type {C3CompletedResourceControl,C3SpecialClosurePersistence} from "../production-platform/c3-resource-lifecycle.js";
import { z } from "zod";
import type { AttachmentService } from "../tools/attachments.js";
import { c3ArrivalQualityPhoto, C3QualityLeadInput, C3GarmentInspectionInput, type C3GarmentQuality } from "./c3-garment-quality.js";
import type { C3GarmentReceiving } from "./c3-garment-receiving.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { CreateUploadIntentSchema, hasReceivingPackingRole, hasOrderReceivingRole } from "@dx-rework/contracts";
import type { DeliveryNoteBasis, DeliveryNoteBasisChange } from "@dx-rework/contracts";
import { isDeliveryNoteBasis } from "./receiving-delivery-note.js";

import { businessActor, isRootUser } from "../access/business-authority.js";
import { assertDataExportPolicy } from "../access/data-export-policy.js";
import type { RootAuthority } from "../access/root-authority.js";
import type { AuthUser } from "../auth/service.js";
import { ApplicationError } from "../platform/errors.js";
import { buildWorkbook } from "../reporting/xlsx-workbook.js";
import type { ReceivingService } from "./receiving-service.js";

const token = (request: FastifyRequest): string | undefined => request.headers.cookie
  ?.split(";")
  .map((part) => part.trim())
  .find((part) => part.startsWith("dx_rework_session="))
  ?.slice("dx_rework_session=".length);

const idempotencyKey = (request: FastifyRequest): string => {
  const value = request.headers["idempotency-key"];
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(value)) {
    throw new ApplicationError("VALIDATION_ERROR", "收货提交缺少有效请求标识", 400);
  }
  return value;
};

const readQuantities = (body: Record<string, unknown>) => {
  if (body.goodQuantity === undefined) {
    return {
      actualQuantity: Number(body.actualQuantity),
      ...(body.defectiveQuantity === undefined ? {} : { defectiveQuantity: Number(body.defectiveQuantity) }),
    };
  }
  const good = body.goodQuantity;
  const defective = body.defectiveQuantity;
  if (body.actualQuantity !== undefined || typeof good !== "number" || typeof defective !== "number"
      || !Number.isInteger(good) || !Number.isInteger(defective) || good < 0 || defective < 0) {
    throw new ApplicationError("VALIDATION_ERROR", "请分别填写有效的正品和次品数量", 400);
  }
  return { actualQuantity: good + defective, defectiveQuantity: defective };
};

const basisField = (value: unknown): { deliveryNoteBasis?: DeliveryNoteBasis } => {
  if (value === undefined) return {};
  if (!isDeliveryNoteBasis(value)) throw new ApplicationError("VALIDATION_ERROR", "送货单口径无效", 400);
  return { deliveryNoteBasis: value };
};

const basisChangeField = (value: unknown): { deliveryNoteBasisChange?: DeliveryNoteBasisChange } => {
  if (value === undefined) return {};
  if (!value || typeof value !== "object") throw new ApplicationError("VALIDATION_ERROR", "送货单口径无效", 400);
  const { receiptId, expectedBasis, basis } = value as Record<string, unknown>;
  if (typeof receiptId !== "string" || !isDeliveryNoteBasis(expectedBasis) || !isDeliveryNoteBasis(basis)) {
    throw new ApplicationError("VALIDATION_ERROR", "送货单口径无效", 400);
  }
  return { deliveryNoteBasisChange: { receiptId: batchId(receiptId), expectedBasis, basis } };
};

const scopeField = (value: unknown): { scope?: string } => {
  if (value === undefined) return {};
  if (typeof value !== "string" || !value || value.length > 200)
    throw new ApplicationError("VALIDATION_ERROR", "原待收范围无效", 400);
  return { scope: value };
};

const createBody = (input: unknown): {
  cuttingOrderId?: string;
  scope?: string;
  styleNo?: string;
  documentQuantity: number;
  actualQuantity: number;
  defectiveQuantity?: number;
  attachmentIds: readonly string[];
  deliveryNoteBasis?: DeliveryNoteBasis;
  receivedDate?: string;
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "收货信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  const hasCuttingOrder = typeof body.cuttingOrderId === "string" && body.cuttingOrderId.trim() !== "";
  const hasStyleNo = typeof body.styleNo === "string" && body.styleNo.trim() !== "";
  if (!hasCuttingOrder && !hasStyleNo) {
    throw new ApplicationError("VALIDATION_ERROR", "款号不能为空", 400);
  }
  if (body.attachmentIds !== undefined && (
    !Array.isArray(body.attachmentIds)
    || body.attachmentIds.some((value) => typeof value !== "string")
  )) {
    throw new ApplicationError("VALIDATION_ERROR", "送货单图片信息无效", 400);
  }
  if (body.receivedDate !== undefined && typeof body.receivedDate !== "string") {
    throw new ApplicationError("VALIDATION_ERROR", "补录日期无效", 400);
  }
  return {
    ...scopeField(body.pendingAllocation),
    ...(hasCuttingOrder ? { cuttingOrderId: batchId(body.cuttingOrderId as string) } : {}),
    ...(hasStyleNo ? { styleNo: (body.styleNo as string).trim() } : {}),
    documentQuantity: Number(body.documentQuantity),
    ...readQuantities(body),
    ...basisField(body.deliveryNoteBasis),
    attachmentIds: (body.attachmentIds as string[] | undefined) ?? [],
    ...(typeof body.receivedDate === "string" ? { receivedDate: body.receivedDate } : {}),
  };
};

const mutationBody = (input: unknown): {
  expectedVersion: number;
  styleNo: string;
  documentQuantity: number;
  actualQuantity: number;
  defectiveQuantity?: number;
  attachmentIds?: readonly string[];
  deliveryNoteBasisChange?: DeliveryNoteBasisChange;
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "收货订单修改信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  if (typeof body.styleNo !== "string") {
    throw new ApplicationError("VALIDATION_ERROR", "款号不能为空", 400);
  }
  if (body.attachmentIds !== undefined && (
    !Array.isArray(body.attachmentIds)
    || body.attachmentIds.some((value) => typeof value !== "string")
  )) {
    throw new ApplicationError("VALIDATION_ERROR", "替换送货单图片信息无效", 400);
  }
  return {
    expectedVersion: Number(body.expectedVersion),
    styleNo: body.styleNo,
    documentQuantity: Number(body.documentQuantity),
    ...readQuantities(body),
    ...basisChangeField(body.deliveryNoteBasisChange),
    ...(body.attachmentIds === undefined
      ? {}
      : { attachmentIds: body.attachmentIds as string[] }),
  };
};

const receiptCorrectionBody = (input: unknown): {
  expectedVersion: number;
  source?: "jiashun" | "other_factory";
  documentQuantity: number;
  actualQuantity: number;
  defectiveQuantity: number;
  deliveryNoteBasisChange?: DeliveryNoteBasisChange;
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "收货记录修正信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  const change = basisChangeField(body.deliveryNoteBasisChange);
  if (body.source !== "jiashun" && body.source !== "other_factory" && !(change.deliveryNoteBasisChange && body.source === undefined)) {
    throw new ApplicationError("VALIDATION_ERROR", "请选择嘉顺收货或其他工厂收货", 400);
  }
  return {
    expectedVersion: Number(body.expectedVersion),
    ...change,
    ...(body.source === "jiashun" || body.source === "other_factory" ? { source: body.source } : {}),
    documentQuantity: Number(body.documentQuantity),
    defectiveQuantity: Number.NaN,
    ...readQuantities(body),
  };
};

const deleteBody = (input: unknown): { expectedVersion: number } => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "收货订单版本无效", 400);
  }
  return { expectedVersion: Number((input as Record<string, unknown>).expectedVersion) };
};

const packingBody = (input: unknown): {
  expectedVersion: number;
  expectedPackingRevisionId: string | null;
  packingQuantity: number;
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "装箱数量信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  return {
    expectedVersion: Number(body.expectedVersion),
    expectedPackingRevisionId: typeof body.expectedPackingRevisionId === "string"
      ? body.expectedPackingRevisionId
      : null,
    packingQuantity: Number(body.packingQuantity),
  };
};

const resolutionBody = (input: unknown): {
  expectedVersion: number;
  expectedDocumentQuantity: number;
  expectedActualQuantity: number;
  expectedPackingRevisionId: string | null;
  differenceType: "receiving" | "packing";
  result: string;
  attachmentIds: readonly string[];
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "差异处理信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  if (body.differenceType !== "receiving" && body.differenceType !== "packing") {
    throw new ApplicationError("VALIDATION_ERROR", "差异类型无效", 400);
  }
  if (body.attachmentIds !== undefined && (!Array.isArray(body.attachmentIds)
      || body.attachmentIds.some((value) => typeof value !== "string"))) {
    throw new ApplicationError("VALIDATION_ERROR", "处理凭证信息无效", 400);
  }
  if (typeof body.result !== "string") {
    throw new ApplicationError("VALIDATION_ERROR", "请填写处理结果", 400);
  }
  return {
    expectedVersion: Number(body.expectedVersion),
    expectedDocumentQuantity: Number(body.expectedDocumentQuantity),
    expectedActualQuantity: Number(body.expectedActualQuantity),
    expectedPackingRevisionId: typeof body.expectedPackingRevisionId === "string"
      ? body.expectedPackingRevisionId
      : null,
    differenceType: body.differenceType,
    result: body.result,
    attachmentIds: (body.attachmentIds as string[] | undefined) ?? [],
  };
};

const batchId = (input: string): string => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input)) {
    throw new ApplicationError("VALIDATION_ERROR", "收货订单标识无效", 400);
  }
  return input;
};

const repeatBody = (input: unknown): {
  cuttingOrderId?: string;
  scope?: string;
  receivingBatchId: string;
  source: "jiashun" | "other_factory";
  documentQuantity?: number;
  actualQuantity: number;
  defectiveQuantity?: number;
  deliveryNoteBasis?: DeliveryNoteBasis;
  deliveryNoteReceiptId?: string;
} => {
  if (!input || typeof input !== "object") {
    throw new ApplicationError("VALIDATION_ERROR", "多次收货信息不完整", 400);
  }
  const body = input as Record<string, unknown>;
  if (typeof body.receivingBatchId !== "string") {
    throw new ApplicationError("VALIDATION_ERROR", "请选择要追加收货的订单", 400);
  }
  if (body.cuttingOrderId !== undefined
      && (typeof body.cuttingOrderId !== "string" || body.cuttingOrderId.trim() === "")) {
    throw new ApplicationError("VALIDATION_ERROR", "已裁正式款号关联无效", 400);
  }
  if (body.source !== "jiashun" && body.source !== "other_factory") {
    throw new ApplicationError("VALIDATION_ERROR", "请选择嘉顺收货或其他工厂收货", 400);
  }
  if (body.deliveryNoteReceiptId !== undefined && typeof body.deliveryNoteReceiptId !== "string") {
    throw new ApplicationError("VALIDATION_ERROR", "原送货单标识无效", 400);
  }
  if (body.source === "other_factory" && body.documentQuantity === undefined && body.deliveryNoteReceiptId === undefined) {
    throw new ApplicationError("VALIDATION_ERROR", "请填写本次送货单数量", 400);
  }
  return {
    ...scopeField(body.pendingAllocation),
    ...(typeof body.cuttingOrderId === "string"
      ? { cuttingOrderId: batchId(body.cuttingOrderId) }
      : {}),
    receivingBatchId: batchId(body.receivingBatchId),
    source: body.source,
    ...(body.documentQuantity === undefined || (body.source !== "other_factory" && body.deliveryNoteReceiptId === undefined)
      ? {} : { documentQuantity: Number(body.documentQuantity) }),
    ...(typeof body.deliveryNoteReceiptId === "string" ? { deliveryNoteReceiptId: batchId(body.deliveryNoteReceiptId) } : {}),
    ...basisField(body.deliveryNoteBasis),
    ...readQuantities(body),
  };
};

export type ReceivingHttpDependencies = Readonly<{
  authenticate(value: string | undefined): Promise<AuthUser>;
  service: ReceivingService;
  garmentReceiving?: C3GarmentReceiving;
  garmentQuality?: C3GarmentQuality;
  arrivalControl?:C3CompletedResourceControl;
  arrivalClosure?:C3SpecialClosurePersistence;
  garmentQualityFiles?: AttachmentService;
  root?: RootAuthority;
}>;

export function registerReceivingRoutes(app: FastifyInstance, dependencies: ReceivingHttpDependencies): void {
  const readUser = async (request: FastifyRequest): Promise<AuthUser> => {
    const user = await dependencies.authenticate(token(request));
    const root = await isRootUser(dependencies.root, user.id);
    if (!root && !user.businessRoles?.length) {
      throw new ApplicationError("NO_BUSINESS_ROLE", "未分配业务角色", 403);
    }
    return user;
  };

  app.get("/receiving/analysis", async (request, reply) => {
    const user = await readUser(request);
    const actor = await businessActor(dependencies.root, user, request.id, "receiving:read");
    reply.header("Cache-Control", "no-store");
    return dependencies.service.analysis(actor, request.query);
  });

  const creator = async (request: FastifyRequest) => {
    const user = await dependencies.authenticate(token(request));
    const root = await isRootUser(dependencies.root, user.id);
    const orderReceiver = hasOrderReceivingRole(user.businessRoles ?? [])
      && user.capabilities.includes("receiving:create");
    if (!root && !orderReceiver) {
      throw new ApplicationError("FORBIDDEN", "仅仓管人员、仓库主管或尾部主管可登记收货", 403);
    }
    return businessActor(
      dependencies.root,
      user,
      request.id,
      "receiving:create",
      root ? "warehouse_receiver" : undefined,
    );
  };

  const rootCorrector = async (request: FastifyRequest) => {
    const user = await dependencies.authenticate(token(request));
    if (!(await isRootUser(dependencies.root, user.id))) {
      throw new ApplicationError("FORBIDDEN", "只有Root可以修改或删除收货订单", 403);
    }
    return businessActor(
      dependencies.root,
      user,
      request.id,
      "receiving:correct",
    );
  };

  const boardOperator = async (
    request: FastifyRequest,
    capability: "receiving:resolve_difference" | "receiving:packing_manage" | "receiving:export",
  ) => {
    const user = await dependencies.authenticate(token(request));
    const root = await isRootUser(dependencies.root, user.id);
    const roles = user.businessRoles ?? [];
    const permitted = user.capabilities.includes(capability)
      && (capability === "receiving:export" || (capability === "receiving:packing_manage"
        ? hasReceivingPackingRole(roles) : roles.includes("order_merchandiser")));
    if (!root && !permitted) {
      throw new ApplicationError("FORBIDDEN", "没有权限执行此订单回货操作", 403);
    }
    const trusted = await businessActor(dependencies.root, user, request.id, capability,
      root && capability === "receiving:resolve_difference" ? "order_merchandiser" : undefined);
    if (capability === "receiving:export") assertDataExportPolicy(trusted, "general");
    return trusted;
  };

  if (dependencies.garmentQuality) {
    const service = dependencies.garmentQuality;
    const qualityActor = async (request:FastifyRequest) => businessActor(dependencies.root,
      await readUser(request),request.id,"todo:view");
    const {arrivalControl,arrivalClosure}=dependencies;
    if(arrivalControl&&arrivalClosure){
      const actor=async(request:FastifyRequest)=>businessActor(dependencies.root,await readUser(request),request.id,"digital_production:view");
      app.post<{Params:{kind:string;resourceId:string}}>("/digital-production/lifecycle/:kind/:resourceId",async request=>{
        const input=z.object({action:z.enum(["pause","resume","cancel"]),reason:z.string().trim().min(1).max(1000)}).strict().safeParse(request.body);
        const {kind,resourceId}=request.params;
        if(!input.success||(kind!=="order"&&kind!=="source"))throw new ApplicationError("VALIDATION_ERROR","请核对业务范围、动作与原因",400);
        return arrivalControl.control(await actor(request),{kind,id:batchId(resourceId)},input.data.action,input.data.reason,idempotencyKey(request));
      });
      const closure="/digital-production/orders/:orderId/closure";
      app.get<{Params:{orderId:string}}>(closure,async(request,reply)=>{
        void reply.header("Cache-Control","no-store");
        return arrivalClosure.read(await actor(request),batchId(request.params.orderId));
      });
      app.post<{Params:{orderId:string}}>(closure,async request=>{
        const data=z.object({expectedRevision:z.string().regex(/^[0-9a-f]{64}$/),reason:z.string().trim().min(1).max(2000)}).strict().safeParse(request.body);
        if(!data.success)throw new ApplicationError("VALIDATION_ERROR","须核对原结案版本和未清事项",400);
        return arrivalClosure.close(await actor(request),batchId(request.params.orderId),data.data,idempotencyKey(request));
      });
    }
    const settings="/digital-production/orders/:orderId/qc-progress/settings";
    app.get<{Params:{orderId:string}}>(settings,async(request,reply)=>{
      void reply.header("Cache-Control","no-store");
      return service.settings(await qualityActor(request),batchId(request.params.orderId));
    });
    app.post<{Params:{orderId:string}}>(settings,async request=>{
      const input=C3QualityLeadInput.safeParse(request.body);
      if(!input.success)throw new ApplicationError("VALIDATION_ERROR","请核对质检负责人配置版本",400);
      return service.assign(await qualityActor(request),batchId(request.params.orderId),input.data,idempotencyKey(request));
    });
    const path="/receiving/receipts/:receiptId/quality";
    const files=dependencies.garmentQualityFiles;
    if(files){
      const target=z.object({quantityVersion:z.uuid()}).strict();
      const upload=target.extend({upload:CreateUploadIntentSchema});
      const invalid=()=>new ApplicationError("VALIDATION_ERROR","请核对原质检批次及图片",400);
      app.post<{Params:{receiptId:string}}>(path+"/upload-intents",async(request,reply)=>{
        const data=upload.safeParse(request.body);
        if(!data.success||!["image/jpeg","image/png","image/webp"].includes(data.data.upload.mimeType))throw invalid();
        const actor=await qualityActor(request);
        await service.authorizeUpload(actor,batchId(request.params.receiptId),data.data.quantityVersion);
        return reply.code(201).send(await files.createUploadIntent(actor,data.data.upload));
      });
      app.post<{Params:{receiptId:string;attachmentId:string}}>(path+"/photos/:attachmentId/finalize",async request=>{
        const data=target.safeParse(request.body);
        if(!data.success)throw invalid();
        const actor=await qualityActor(request);
        await service.authorizeUpload(actor,batchId(request.params.receiptId),data.data.quantityVersion);
        return files.finalize(actor,batchId(request.params.attachmentId));
      });
      app.get<{Params:{receiptId:string;eventId:string;attachmentId:string}}>(path+"/:eventId/photos/:attachmentId",async(request,reply)=>{
        void reply.header("Cache-Control","no-store");
        const actor=await qualityActor(request),receipt=batchId(request.params.receiptId),event=batchId(request.params.eventId),attachment=batchId(request.params.attachmentId);
        const grant=await files.createDownloadIntent(actor,attachment,binding=>binding.entityType===c3ArrivalQualityPhoto
          &&binding.entityId===event?service.canReadPhoto(actor,receipt,event,attachment):Promise.resolve(false),"inline",undefined,{requireBound:true});
        return reply.redirect(grant.downloadUrl);
      });
    }
    app.get<{Params:{receiptId:string}}>(path,async(request,reply)=>{
      void reply.header("Cache-Control","no-store");
      return service.read(await qualityActor(request),batchId(request.params.receiptId));
    });
    app.post<{Params:{receiptId:string}}>(path,async(request,reply)=>{
      const input=C3GarmentInspectionInput.safeParse(request.body);
      if(!input.success)throw new ApplicationError("VALIDATION_ERROR","请填写本批合格数量和质量问题",400);
      const outcome=await service.record(await qualityActor(request),batchId(request.params.receiptId),input.data,idempotencyKey(request));
      if(outcome.reused)void reply.header("idempotency-replayed","true");
      return reply.code(201).send(outcome.response);
    });
  }
  if (dependencies.garmentReceiving) {
    const service = dependencies.garmentReceiving;
    app.get<{ Querystring: { q?: string; page?: string; status?: string } }>("/receiving/pending", async (request, reply) => {
      void reply.header("Cache-Control", "no-store");
      return service.pending(await creator(request), request.query.q ?? "", Number(request.query.page ?? "1"), request.query.status ?? "open");
    });
    app.get<{ Querystring: { scope?: string } }>("/receiving/pending/selection", async (request, reply) => {
      void reply.header("Cache-Control", "no-store");
      return service.selection(await creator(request), request.query.scope ?? "");
    });
  }
  app.get<{ Querystring: { q?: string } }>("/receiving/cutting-options", async (request) => {
    await creator(request);
    return { orders: await dependencies.service.listCuttingOptions(request.query.q ?? "") };
  });

  app.get<{ Querystring: { q?: string; deliveryNotes?: string } }>("/receiving/repeat-options", async (request) => {
    await creator(request);
    const query = request.query.q ?? "";
    return { orders: request.query.deliveryNotes === "true"
      ? await dependencies.service.listRepeatOptionsWithDeliveryNotes(query)
      : await dependencies.service.listRepeatOptions(query) };
  });

  app.get<{ Querystring: { q?: string } }>("/receiving/style-options", async (request) => {
    await readUser(request);
    return { styles: await dependencies.service.listStyleOptions(request.query.q ?? "") };
  });

  app.get<{ Querystring: {
    page?: string;
    date?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    status?: string;
  } }>("/receiving/board", async (request) => {
    await readUser(request);
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const startDate = request.query.startDate ?? request.query.date ?? today;
    const endDate = request.query.endDate ?? request.query.date ?? startDate;
    const page = Number(request.query.page ?? "1");
    if (!Number.isInteger(page) || page < 1 || page > 100_000) {
      throw new ApplicationError("VALIDATION_ERROR", "分页页码无效", 400);
    }
    return dependencies.service.board(
      startDate,
      endDate,
      request.query.q ?? "",
      request.query.status ?? "all",
      page,
    );
  });

  app.get<{ Querystring: {
    date?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    status?: string;
  } }>("/receiving/board/export", async (request, reply) => {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const startDate = request.query.startDate ?? request.query.date ?? today;
    const endDate = request.query.endDate ?? request.query.date ?? startDate;
    const board = await dependencies.service.exportBoard(
      await boardOperator(request, "receiving:export"),
      startDate,
      endDate,
      request.query.q ?? "",
      request.query.status ?? "all",
    );
    const resolutionStatus = (value: { result: string; handledBy: string; handledAt: string } | null): string =>
      value ? "已处理" : "未处理";
    const workbook = buildWorkbook([
      {
        name: "订单汇总",
        rows: [
          ["筛选范围", board.mode === "search" ? "全时间款号搜索" : `${board.startDate} 至 ${board.endDate}`, "状态", board.status],
          ["导出时间", new Date().toISOString(), "订单数", board.totalCount],
          ["款号", "实裁数", "裁床登记人", "裁床登记时间", "送货单数量", "实收数量", "次品数量", "收货差异", "收货差异状态", "收货差异处理结果", "收货差异处理人", "收货差异处理时间", "装箱数量", "装箱差异", "装箱差异状态", "装箱差异处理结果", "装箱差异处理人", "装箱差异处理时间", "最近收货", "收货人"],
          ...board.rows.map((row) => [
            row.styleNo,row.actualCutCount,row.cuttingRecordedBy ?? "",row.cuttingRecordedAt ?? "",
            row.documentQuantity,row.cumulativeActualQuantity,row.defectiveQuantity,row.differenceQuantity,
            row.differenceQuantity === 0 ? "无差异" : resolutionStatus(row.receivingDifferenceResolution),
            row.receivingDifferenceResolution?.result ?? "",row.receivingDifferenceResolution?.handledBy ?? "",row.receivingDifferenceResolution?.handledAt ?? "",
            row.packingQuantity,row.packingDifferenceQuantity,
            row.packingDifferenceQuantity === null ? "未录入" : row.packingDifferenceQuantity === 0 ? "无差异" : resolutionStatus(row.packingDifferenceResolution),
            row.packingDifferenceResolution?.result ?? "",row.packingDifferenceResolution?.handledBy ?? "",row.packingDifferenceResolution?.handledAt ?? "",
            row.lastReceivedAt,row.lastReceiverName,
          ]),
        ],
      },
      {
        name: "收货明细",
        rows: [
          ["筛选范围", board.mode === "search" ? "全时间款号搜索" : `${board.startDate} 至 ${board.endDate}`, "状态", board.status],
          ["导出时间", new Date().toISOString(), "订单数", board.totalCount],
          ["款号", "收货次序", "来源", "本次送货单", "本次实收", "本次次品", "累计实收", "收货差异", "收货人", "收货时间"],
          ...board.rows.flatMap((row) => row.receivingHistory.map((item) => [
            row.styleNo,item.sequence,
            item.receivingSource === "other_factory" ? "其他工厂" : item.receivingSource === "jiashun" ? "嘉顺" : "来源待确认",
            item.receiptDocumentQuantity,item.actualQuantity,item.defectiveQuantity,item.cumulativeActualQuantity,item.differenceQuantity,
            item.receiverName,item.receivedAt,
          ])),
        ],
      },
    ]);
    return reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="receiving-board-${board.endDate}.xlsx"`)
      .send(workbook);
  });

  app.post<{ Params: { receivingBatchId: string } }>(
    "/receiving/batches/:receivingBatchId/packing-revisions",
    async (request, reply) => {
      const input = packingBody(request.body);
      const result = await dependencies.service.recordPacking(
        await boardOperator(request, "receiving:packing_manage"),
        { receivingBatchId: batchId(request.params.receivingBatchId), ...input },
        idempotencyKey(request),
      );
      if (result.reused) void reply.header("idempotency-replayed", "true");
      return reply.code(201).send(result.value);
    },
  );

  app.post<{ Params: { receivingBatchId: string } }>(
    "/receiving/batches/:receivingBatchId/difference-resolutions",
    async (request, reply) => {
      const input = resolutionBody(request.body);
      const result = await dependencies.service.resolveDifference(
        await boardOperator(request, "receiving:resolve_difference"),
        { receivingBatchId: batchId(request.params.receivingBatchId), ...input },
        idempotencyKey(request),
      );
      if (result.reused) void reply.header("idempotency-replayed", "true");
      return reply.code(201).send(result.value);
    },
  );

  app.post("/receiving/repeat-receipts", async (request, reply) => {
    const result = await dependencies.service.createRepeated(
      await creator(request),
      repeatBody(request.body),
      idempotencyKey(request),
    );
    if (result.reused) void reply.header("idempotency-replayed", "true");
    return reply.code(201).send(result.value);
  });

  app.post("/receiving/receipts", async (request, reply) => {
    const result = await dependencies.service.create(
      await creator(request),
      createBody(request.body),
      idempotencyKey(request),
    );
    if (result.reused) void reply.header("idempotency-replayed", "true");
    return reply.code(201).send(result.value);
  });

  app.post<{ Params: { receiptId: string } }>(
    "/receiving/receipts/:receiptId/corrections",
    async (request) => dependencies.service.correctReceipt(
      await rootCorrector(request),
      batchId(request.params.receiptId),
      receiptCorrectionBody(request.body),
    ),
  );

  app.patch<{ Params: { receivingBatchId: string } }>(
    "/receiving/batches/:receivingBatchId",
    async (request) => dependencies.service.correctBatch(
      await rootCorrector(request),
      batchId(request.params.receivingBatchId),
      mutationBody(request.body),
    ),
  );

  app.delete<{ Params: { receivingBatchId: string } }>(
    "/receiving/batches/:receivingBatchId",
    async (request) => dependencies.service.deleteBatch(
      await rootCorrector(request),
      batchId(request.params.receivingBatchId),
      deleteBody(request.body).expectedVersion,
    ),
  );
}

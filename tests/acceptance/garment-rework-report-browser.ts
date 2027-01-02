import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { beijingCalendarDate } from "@dx-rework/contracts/digital-production";
import { SaveProcessConfigurationSchema } from "@dx-rework/contracts";
import { businessNow } from "../../apps/api/src/acceptance-clock/business-time.js";
import { DigitalProductionTaskService } from "../../apps/api/src/production-platform/task-service.js";
import { FactoryFlowService } from "../../apps/api/src/production-platform/factory-flow-service.js";
import { OrderClosureService } from "../../apps/api/src/production-platform/order-closure-service.js";
import { ProductionReportingService } from "../../apps/api/src/sourcing/production-reporting-service.js";
import { ProductionClosureService } from "../../apps/api/src/sourcing/production-closure-service.js";
import { ReceivingService } from "../../apps/api/src/receiving/receiving-service.js";
import { ReworkInitiationService } from "../../apps/api/src/rework/service.js";
import { ReworkV2SubmissionService } from "../../apps/api/src/rework/v2-submission-service.js";
import { ProcessConfigurationService } from "../../apps/api/src/rework/process-configuration-service.js";
import { WorkReportingService } from "../../apps/api/src/rework/work-reporting-service.js";
import { ProcessWorkerPlanService } from "../../apps/api/src/rework/process-worker-plan-service.js";
import type { supplychainSettingsBrowser } from "./supplychain-settings-browser.js";

type Browser = Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
type Tab = Awaited<ReturnType<Browser["open"]>>;

// Prepare a real warehouse receipt and an original quality issue. Neither the 60 on the
// delivery note nor the two (or 20) QC issues define the 55-piece reporting ceiling.
export async function start(h: Browser, other: boolean, reviewInBrowser = false) {
  const { f, db } = h;
  const order = await f.bulkReady("无", undefined, 1, f.sourcing, { quantity: 60 });
  const cut = (await db.query("SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1", [order.caseId])).rows[0].cutting_order_id;
  const cutter = { ...f.people["cutting-worker"]!, authorizationCapability: "cutting:records:create", authorizationCapabilities: ["cutting:records:create"] };
  await order.cutting.record(cutter, cut, { pieceCount: 1, actualCutCount: 60, attachmentIds: [await f.image(cutter)] }, randomUUID());
  const warehouse = { ...f.people.warehouse!, authorizationCapability: "receiving:create", authorizationCapabilities: ["receiving:create"] };
  const flow = new FactoryFlowService(db), state = await flow.read(f.root, order.id), now = businessNow(), day = beijingCalendarDate(now);
  const shipped = await flow.dispatch(warehouse, order.id, { expectedRevision: state.revision, supplierId: f.supplierId, occurredAt: now.toISOString(), note: "TEST actual factory dispatch" }, randomUUID());
  await new DigitalProductionTaskService(db).reassign(f.root, (await flow.read(f.root, order.id)).tasks.find(t => t.taskKind === "factory_production_qc")!.taskId, f.people.qc!.actorId, randomUUID());
  const productionOrderId = shipped.currentProduction!.productionId, reporting = new ProductionReportingService(db);
  await reporting.report(f.root, productionOrderId, { position: 1, quantity: 60, businessDate: day }, randomUUID());
  for (const action of ["complete", "ship"] as const)
    await reporting.execute(f.root, productionOrderId, action, { businessDate: day, confirmed: true }, randomUUID());
  const receiving = new ReceivingService(db, undefined, undefined, new ProductionClosureService(db));
  const { receiptId } = (await receiving.create(warehouse, { cuttingOrderId: cut, productionOrderId, factoryDecisionId: null,
    documentQuantity: 60, actualQuantity: 60, defectiveQuantity: 5, deliveryNoteBasis: "including_defects",
    attachmentIds: [await f.image(warehouse)] }, randomUUID())).value;
  const qc = { ...f.people.qc!, authorizationCapability: "rework:initiate", authorizationCapabilities: ["rework:initiate"] };
  const checked = await new OrderClosureService(db).recordQuality(f.people.qc!, order.id, {
    receiptId, quantityVersion: receiptId, qualifiedQuantity: other ? 40 : 58, problem: "TEST 衣袖收口", timeMode: "now",
  }, randomUUID());
  const initiation = new ReworkInitiationService(db, "anchor-test");
  const { value: draft } = await initiation.createGarmentDraft(qc, {
    orderId: order.id, receiptId, quantityVersion: receiptId, eventId: checked.eventId,
  }, randomUUID());
  const id = draft.reworkOrderId;
  expect(draft.reworkQuantity).toBe(other ? 20 : 2);
  const configured = await initiation.updateDraft(qc, id, { expectedVersion: draft.version, attachmentIds: [await f.image(qc)],
    ...(other ? { specialProcessType: "other_craft", otherCraftDescription: "包边", tailInspectionRequired: true, tailInspectionCostBearer: "own_factory" }
      : { tailInspectionRequired: false }) }, randomUUID());
  const submitted = await new ReworkV2SubmissionService(db, "anchor-test").submit(qc, id, { expectedVersion: configured.value.version }, randomUUID());
  await configure(h, id, submitted.value.version, other, false, reviewInBrowser);
  return id;
}

async function configure(h: Browser, id: string, orderVersion: number, other: boolean, split = false, reviewInBrowser = false) {
  const { f, db } = h;
  const config = new ProcessConfigurationService(db), plan = new ProcessWorkerPlanService(db);
  const tail = { ...f.people["tail-supervisor"]!, authorizationCapability: "process:configure", authorizationCapabilities: ["process:configure", "work:assign"] };
  const ie = { ...f.people.ie!, authorizationCapability: "process:review", authorizationCapabilities: ["process:review"] };
  const saved = await config.saveDraft(tail, id, SaveProcessConfigurationSchema.parse({ expectedOrderVersion: orderVersion, items: [
    { source: "custom", customProcessName: "修袖", plannedQuantity: 1, pricingUnit: "piece", unitPrice: 1 },
    ...(split ? [{ source: "custom", customProcessName: "修边", plannedQuantity: 1, pricingUnit: "piece", unitPrice: 2 }] : []),
    ...(other ? [
      { source: "custom", customProcessName: "改领", plannedQuantity: 1, pricingUnit: "piece", unitPrice: 2 },
      { source: "custom", customProcessName: "包边", executionKind: "tail_inspection", plannedQuantity: 1, pricingUnit: "piece", unitPrice: 3.5 },
    ] : []),
  ] }), randomUUID());
  const active = saved.value.configuration!;
  const workers = await Promise.all(["worker-a", "worker-b"].map(async key => (await db.query(
    "SELECT person_id FROM business_people WHERE app_user_id=$1", [f.people[key]!.actorId])).rows[0].person_id as string));
  const version = { expectedOrderVersion: saved.value.orderVersion, expectedConfigurationVersion: active.configurationVersion };
  await plan.save({ ...tail, authorizationCapability: "work:assign" }, id, { ...version, configurationId: active.configurationId,
    assignments: active.items.map((item, i) => ({ configurationItemId: item.configurationItemId, memberIds: other ? [workers[i % 2]!] : split && i === 1 ? [workers[0]!] : workers })) }, randomUUID());
  const queue = await config.submit(tail, id, version, randomUUID());
  if (reviewInBrowser) {
    const tab = await h.open(ie.actorId, 1165, {}, "/ui/tasks/" + id, true);
    try {
      const { page } = tab;
      await page.getByRole("button", { name: "核价通过", exact: true }).click();
      const posted = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/process-configuration/review"));
      await page.locator('[data-system-dialog-kind="confirm"] button').last().click();
      const result = await posted;
      expect(result.status(), await result.text()).toBe(200);
      expect((await result.json()).reworkStatus).toBe("in_progress");
    } finally { await tab.close(); }
    return;
  }
  const approved = await config.review(ie, id, { expectedOrderVersion: queue.value.orderVersion,
    expectedConfigurationVersion: queue.value.configuration!.configurationVersion, decision: "approved" }, randomUUID());
  await plan.activateAfterIeApproval(id, approved.value.configuration!.configurationVersion, randomUUID());
}

function reportingScreen(h: Browser, id: string) {
  const { people } = h.f;
  const open = (who: string, path: string, width = 1165) => h.open(people[who]!.actorId, width, {}, path, true);
  const worker = (who: string, kind = "worker") => open(who, `/ui/frontline/tasks?kind=${kind}&rework=${id}`, 390);
  const submit = async ({ page }: Tab, quantity: number, rejected = false) => {
    const post = page.waitForResponse(r => r.request().method() === "POST" && /\/work-tasks\/[^/]+\/reports$/.test(r.url()));
    await page.getByRole("dialog", { name: "返工执行报数" }).getByRole("button", { name: "确认", exact: true }).click();
    const result = await post;
    expect(result.request().postDataJSON().actualQuantity).toBe(quantity);
    if (rejected) expect([400, 409]).toContain(result.status());
    else expect(result.status(), await result.text()).toBe(201);
    return result;
  };
  const enter = async ({ page }: Tab, quantity: number, special = false) => {
    await page.getByRole("button", { name: special ? /包边完成&报数/ : "我已完工&上数" }).click();
    await page.getByRole("dialog", { name: "返工执行报数" }).getByRole("spinbutton").fill(String(quantity));
    expect(await page.getByRole("button", { name: "保存修正" }).count()).toBe(0);
  };
  return { open, worker, enter, submit };
}

export async function reportGarmentRework(h: Browser, other: boolean) {
  const id = await start(h, other, !other);
  const { open, worker, enter, submit } = reportingScreen(h, id);
  const shots = join(process.env.M01_SETTINGS_NATIVE_EVIDENCE ?? h.evidence, "reporting");
  await mkdir(shots, { recursive: true });
  const first = await worker("worker-a");
  try {
    await enter(first, other ? 10 : 50);
    await submit(first, other ? 10 : 50);
  } finally { await first.close(); }
  const second = await worker("worker-b");
  try {
    await enter(second, other ? 8 : 10);
    if (!other) {
      await submit(second, 10, true);
      const alert = second.page.locator('[data-system-dialog-kind="alert"]');
      await alert.getByText(/已报\s*50\s*件.*还能报\s*5\s*件/).waitFor();
      await second.page.screenshot({ path: join(shots, "report-limit.png") });
      await alert.getByRole("button", { name: "知道了" }).click();
      const tail = await open("tail-supervisor", `/ui/tasks/${id}?node=work_reporting`);
      try {
        const group = tail.page.locator(".n04-process-group").filter({ hasText: "修袖" });
        await group.locator(".n04-process-group__main").click();
        const input = group.getByRole("spinbutton", { name: /工人甲.*有效数量/ });
        await input.fill("45");
        expect(await tail.page.getByRole("button", { name: "确认数量并提交 IE" }).count()).toBe(0);
        expect(await tail.page.getByLabel(/拟提交单价/).count()).toBe(0);
        await tail.page.screenshot({ path: join(shots, "supervisor-before.png"), fullPage: true });
        const save = tail.page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/work-report-quantity-corrections"));
        await group.getByRole("button", { name: "保存修正" }).click();
        const result = await save;
        expect(result.status(), await result.text()).toBe(200);
        expect(result.request().postDataJSON().corrections).toMatchObject([{ expectedCorrectionVersion: 0, effectiveQuantity: 45 }]);
        await group.getByText(/原报 50 件.*有效 45 件/).waitFor();
        await tail.page.setViewportSize({ width: 390, height: 844 });
        await group.getByRole("button", { name: "保存修正" }).scrollIntoViewIfNeeded();
        expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await tail.page.screenshot({ path: join(shots, "supervisor-after-mobile.png"), fullPage: true });
      } finally { await tail.close(); }
      expect(await second.page.getByRole("dialog", { name: "返工执行报数" }).getByRole("spinbutton").inputValue()).toBe("10");
    }
    await submit(second, other ? 8 : 10);
  } finally { await second.close(); }
  if (other) {
    const third = await worker("worker-a", "tail_inspection");
    try { await enter(third, 6, true); await submit(third, 6); } finally { await third.close(); }
  }
  for (const ie of [false, true]) {
    const tab = await open(ie ? "ie" : "tail-supervisor", `/ui/tasks/${id}?node=${ie ? "final_quantity_ie_review" : "whole_order_review"}`);
    try {
      const { page } = tab;
      const submitReview = page.getByRole("button", { name: ie ? "通过" : "确认数量并提交 IE", exact: true });
      await submitReview.waitFor();
      await page.screenshot({ path: join(shots, (other ? "other" : "corrected") + (ie ? "-ie.png" : "-tail.png")), fullPage: true });
      if (!ie) expect(await submitReview.getAttribute("data-ready"), await page.locator(".whole-order-review-flow").innerText()).toBe("true");
      const groups = page.locator(".quantity-process-card .quantity-process-toggle");
      expect(await groups.first().innerText()).toContain(other ? "10" : "55");
      if (other) {
        expect(await groups.nth(1).innerText()).toContain("8");
        expect(await page.locator(".quantity-tail-toggle").innerText()).toMatch(/包边[\s\S]*6 件/);
        expect(await page.locator(".whole-order-review-flow").innerText()).not.toMatch(/其他工艺余量|工序超数|超过其他工艺/);
      }
      await submitReview.click();
      const post = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/whole-order-review/" + (ie ? "ie-review" : "approve")));
      await page.getByRole("button", { name: "确认", exact: true }).click();
      const result = await post;
      expect(result.status(), await result.text()).toBe(200);
      if (!ie) {
        const versions = result.request().postDataJSON().expectedReportVersions;
        expect(versions.map((entry: { version: number }) => entry.version).sort()).toEqual(other ? [0, 0, 0] : [0, 1]);
      }
      expect((await result.json()).reworkStatus).toBe(ie ? "pending_responsibility_determination" : "pending_final_quantity_ie_review");
    } finally { await tab.close(); }
  }
  const totals = await h.db.query(`SELECT actual_quantity::int AS original,settlement_quantity::int AS effective,group_amount::float8 AS amount
    FROM rework_work_reports WHERE rework_order_id=$1 ORDER BY actual_quantity DESC`, [id]);
  expect(totals.rows).toEqual(other ? [{ original: 10, effective: 10, amount: 10 }, { original: 8, effective: 8, amount: 16 }, { original: 6, effective: 6, amount: 21 }]
    : [{ original: 50, effective: 45, amount: 45 }, { original: 10, effective: 10, amount: 10 }]);
}

// Same PO and receiving batch: A received 4 + 96, B received 4 including one defective.
// The old one-piece issue is neither an execution limit nor a pool for the other receipts.
export async function verifyReceipt027(h: Browser, orderId: string, batch: string, oldReceipt: string, splitReceipt: string, splitSupplier: string) {
  const { f, db } = h;
  const qc = { ...f.people.qc!, authorizationCapability: "rework:initiate", authorizationCapabilities: ["rework:initiate"] };
  const scopes = [
    { receipt: oldReceipt, factory: f.supplierId, cap: 4, numeric: true },
    { receipt: splitReceipt, factory: splitSupplier, cap: 3, numeric: false },
  ];
  const wages = async () => (await db.query(`
    SELECT rework_receipt_identity(w) receipt, w.processing_factory_supplier_id factory, w.rework_quantity::int issue,
      r.work_report_id, r.submitted_by, r.actual_quantity::int reported, r.settlement_quantity::int settled,
      r.receipt_good_limit::int frozen, i.wage_item_id, i.actual_quantity_snapshot::int snapshot, i.payable_amount::float8 amount
    FROM rework_orders w JOIN rework_work_reports r USING(rework_order_id)
    LEFT JOIN rework_wage_items i ON i.work_report_id=r.work_report_id AND i.rework_order_id=w.rework_order_id
    WHERE w.source_receiving_batch_id=$1 ORDER BY r.actual_quantity,r.work_report_id`, [batch])).rows;
  let original: Awaited<ReturnType<typeof wages>> = [];
  for (const { receipt, factory, cap, numeric } of scopes) {
    const tab = await h.open(qc.actorId, 1165, {}, "/ui/my-tasks", true);
    let id: string;
    try {
      const photos = [await f.image(qc)];
      const path = h.base + "/api/digital-production/quality/garment/receipts/" + receipt;
      const post = (url: string, data: Record<string, unknown>) =>
        tab.context.request.post(url, { headers: { "idempotency-key": randomUUID() }, data });
      if (numeric) {
        await new OrderClosureService(db).recordQuality(f.people.qc!, orderId, { receiptId: receipt, quantityVersion: receipt,
          qualifiedQuantity: 3, timeMode: "now", problem: "TEST 027 原一件问题", attachmentIds: photos }, randomUUID());
      } else {
        const saved = await post(path, { quantityVersion: receipt, expectedEventId: null, result: "unqualified", attachmentIds: photos });
        expect(saved.status(), await saved.text()).toBe(200);
      }
      const detail = await tab.context.request.get(path);
      expect(detail.status(), await detail.text()).toBe(200);
      const check = (await detail.json()).inspection;
      expect(check).toMatchObject({ result: "unqualified", qualifiedQuantity: numeric ? 3 : null, attachmentIds: photos });
      const created = await post(h.base + "/api/rework-orders/garment-quality/drafts",
        { orderId, receiptId: receipt, quantityVersion: receipt, eventId: check.eventId });
      expect(created.status(), await created.text()).toBe(201);
      const draft = await created.json();
      expect(draft).toMatchObject({ receivingBatchId: batch, reworkQuantity: numeric ? 1 : null });
      id = draft.reworkOrderId;
      const configured = await new ReworkInitiationService(db, "anchor-test").updateDraft(qc, id,
        { expectedVersion: draft.version, tailInspectionRequired: false }, randomUUID());
      const submitted = await new ReworkV2SubmissionService(db, "anchor-test").submit(qc, id, { expectedVersion: configured.value.version }, randomUUID());
      await configure(h, id, submitted.value.version, false, !numeric);
    } finally { await tab.close(); }

    if (!numeric) {
      // An independent process already at its own cap must not consume the sleeve process.
      const actor = { ...f.people["worker-a"]!, authorizationCapability: "work:report", authorizationCapabilities: ["work:report"] };
      const reports = new WorkReportingService(db), tasks = await reports.list(actor, id);
      const edge = tasks.tasks.find(task => task.processName === "修边")!;
      await reports.submitReport(actor, edge.workTaskId, { expectedOrderVersion: tasks.orderVersion, actualQuantity: cap,
        completedAt: businessNow().toISOString() }, randomUUID());
    }
    const { worker, enter, submit, open } = reportingScreen(h, id);
    const first = await worker("worker-a");
    try { await enter(first, 1); await submit(first, 1); } finally { await first.close(); }
    const second = await worker("worker-b");
    try {
      await enter(second, cap);
      const rejected = await submit(second, cap, true);
      const alert = second.page.locator('[data-system-dialog-kind="alert"]');
      await alert.getByRole("button", { name: "知道了" }).click();
      await second.page.getByRole("dialog", { name: "返工执行报数" }).getByRole("spinbutton").fill("2");
      const accepted = await submit(second, 2);
      expect(await rejected.text()).toContain(`这道工序已报 1 件，还能报 ${cap - 1} 件`);
      const request = accepted.request();
      const replay = await second.context.request.post(request.url(), { data: request.postDataJSON(),
        headers: { "idempotency-key": request.headers()["idempotency-key"]! } });
      expect(replay.status(), await replay.text()).toBe(201);
      expect(replay.headers()["idempotency-replayed"]).toBe("true");
      expect((await replay.json()).workReportId).toBe((await accepted.json()).workReportId);
    } finally { await second.close(); }

    for (const ie of [false, true]) {
      const view = await open(ie ? "ie" : "tail-supervisor", `/ui/tasks/${id}?node=${ie ? "final_quantity_ie_review" : "whole_order_review"}`);
      try {
        const page = view.page;
        await page.getByRole("button", { name: ie ? "通过" : "确认数量并提交 IE", exact: true }).click();
        const post = page.waitForResponse(r => r.request().method() === "POST" &&
          r.url().endsWith("/whole-order-review/" + (ie ? "ie-review" : "approve")));
        await page.getByRole("button", { name: "确认", exact: true }).click();
        const saved = await post;
        expect(saved.status(), await saved.text()).toBe(200);
      } finally { await view.close(); }
    }
    const rows = await wages();
    const own = rows.filter(row => row.receipt === receipt);
    expect(own.map(row => [row.reported, row.settled, row.snapshot, row.amount])).toEqual(
      numeric ? [[1, 1, 1, 1], [2, 2, 2, 2]] : [[1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 6]]);
    expect(own.map(row => row.submitted_by)).toEqual([f.people["worker-a"]!.actorId, f.people["worker-b"]!.actorId,
      ...(numeric ? [] : [f.people["worker-a"]!.actorId])]);
    for (const row of own) expect(row).toMatchObject({ factory, frozen: cap, issue: numeric ? 1 : null, wage_item_id: expect.any(String) });
    if (numeric) original = own;
    else expect(rows.filter(row => row.receipt !== splitReceipt)).toEqual(original);
  }
}

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { DispatchSourcingOrderSchema, SourcingProductionOrderSchema } from "@dx-rework/contracts";
import { SourcingProductionService } from "../../apps/api/src/sourcing/sourcing-production-service.js";
import { IdempotencyRepository, IdempotencyService, OperationEventRepository } from "../../apps/api/src/tools/repositories.js";

const actor = (role: string, capability = "sourcing:view") => ({
  actorId: randomUUID(), actorRoles: [role], authorizationCapability: capability,
  authorizationCapabilities: [capability], requestId: randomUUID(),
});

describe("SSP-06 production contract and authorization", () => {
  it("requires explicit confirmation and does not accept prices or finance approval", () => {
    const body = { sourcingContractDocumentId: randomUUID(), confirmed: true };
    expect(DispatchSourcingOrderSchema.safeParse(body).success).toBe(true);
    for (const extra of [{ confirmed: false }, { daxingUnitPrice: "888.1234" }, { financeMatched: true }]) {
      expect(DispatchSourcingOrderSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  });
  it.each(["factory_payables", "ie_reviewer", "warehouse_keeper", "worker", "production_management", "owner_group"])(
    "does not give %s dispatch authority even with a misassigned capability", async (role) => {
      const connect = vi.fn();
      const service = new SourcingProductionService({ connect } as unknown as Pool);
      await expect(service.dispatch(actor(role, "sourcing:contract:record"), randomUUID(), {
        sourcingContractDocumentId: randomUUID(), confirmed: true,
      }, randomUUID())).rejects.toMatchObject({ statusCode: 403 });
      expect(connect).not.toHaveBeenCalled();
    },
  );
  it.each(["factory_payables", "ie_reviewer", "warehouse_keeper", "worker"])(
    "rejects production queries by %s before database access", async (role) => {
      const query = vi.fn();
      const service = new SourcingProductionService({ query } as unknown as Pool);
      await expect(service.list(actor(role))).rejects.toMatchObject({ statusCode: 403 });
      await expect(service.get(actor(role), randomUUID())).rejects.toMatchObject({ statusCode: 403 });
      expect(query).not.toHaveBeenCalled();
    },
  );
  it("keeps missing first report distinct from elapsed production time", () => {
    const data = {
      productionOrderId: randomUUID(), sourcingCaseId: randomUUID(), decisionVersion: 1, sourceCaseArchived: false,
      sourcingContractDocumentId: randomUUID(), contractNumber: "DX-WF-20260905-000001", contractVersion: 1,
      supplierId: randomUUID(), supplierName: "长名称加工厂", gender: "男装", styleName: "梭织短裤",
      quantity: 5000, processes: ["车缝", "包装"], deliveryDate: "2026-10-20", firstStyleNo: "DX-A",
      dispatchedBy: randomUUID(), dispatchedAt: new Date().toISOString(), status: "in_production",
      firstReportedOn: null, reportingState: "pending_first_report", timeProgress: null, progressAlert: null,
      lines: [{ position: 1, styleNo: "DX-A", alternateStyleNo: null, color: "黑色", quantity: 5000 }],
    };
    expect(SourcingProductionOrderSchema.parse(data)).toMatchObject({ timeProgress: null, firstReportedOn: null });
    for (const extra of [{ daxingUnitPrice: "888.1234" }, { totalAmount: "1234.00" }, { bankAccount: "6222" }]) {
      expect(SourcingProductionOrderSchema.safeParse({ ...data, ...extra }).success).toBe(false);
    }
  });
  it("prevents finance status from becoming a dispatch prerequisite again", () => {
    const service = readFileSync(new URL("../../apps/api/src/sourcing/sourcing-production-service.ts", import.meta.url), "utf8");
    const migration = readFileSync(new URL("../../apps/api/migrations/0148_sourcing_formal_dispatch.sql", import.meta.url), "utf8");
    expect(service).not.toMatch(/sourcing_finance_reconciliations|pending_finance_reconciliation|contract_fingerprint/);
    expect(migration).not.toMatch(/sourcing_finance_reconciliations|contract_fingerprint/);
  });
});

describe("C2 warehouse dispatch transaction", () => {
  it("rejects a stale cut basis and writes corrected PO quantities once for the original case", async () => {
    const warehouse = actor("warehouse_receiver", "digital_production:view");
    const caseId = randomUUID();
    const orderId = randomUUID();
    const contractId = randomUUID();
    const supplierId = randomUUID();
    const approvalId = randomUUID();
    const eventId = randomUUID();
    const now = new Date("2026-12-10T10:10:00.000Z");
    const originalCuts = [3, 4].map((quantity, i) => ({ lineId: randomUUID(), position: i + 1,
      poNumber: "TEST-PO-" + (i + 1), cuttingRecordId: randomUUID(), version: 1, quantity }));
    const basis = { order_id: orderId, sourcing_case_id: caseId, preparation_id: randomUUID(),
      instruction_version: 1, warehouse_worker_id: warehouse.actorId, approval_id: approvalId, supplier_id: supplierId,
      contract_id: contractId, contract_status: "ready", last_cut_at: new Date("2026-12-10T10:09:00.000Z"),
      lines: originalCuts };
    type ProductionSeed = { production_order_id: string; dispatched_at: Date; status: "in_production" };
    let created: ProductionSeed | null = null;
    let eventAfter: unknown;
    const inserted: Array<[string, unknown[]]> = [];
    const tx: string[] = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith("BEGIN") || sql === "COMMIT" || sql === "ROLLBACK") { tx.push(sql); return { rows: [] }; }
      if (sql.includes("c2_factory_dispatch_basis")) return { rows: [basis] };
      if (sql.includes("digital_preparation_responsibilities")) {
        return { rows: [{ sourcing_case_id: caseId, warehouse_worker_id: warehouse.actorId }] };
      }
      if (sql.includes("FROM app_users u")) return { rows: [{}], rowCount: 1 };
      if (sql.startsWith("SELECT source_case.sourcing_case_id")) {
        return { rows: [{ sourcing_case_id: caseId, sourcing_approval_snapshot_id: approvalId,
          sourcing_contract_document_id: contractId, contract_status: "ready" }] };
      }
      if (sql.includes("FROM sourcing_production_orders production")) {
        return { rows: created ? [{ ...created, native_dispatch: eventAfter, sourcing_case_id: caseId,
          source_case_archived: false, decision_version: 1, sourcing_contract_document_id: contractId,
          contract_number: "TEST-C2-CONTRACT", contract_version: 1, supplier_id: supplierId,
          supplier_name_snapshot: "测试厂", gender: "男装", style_name_snapshot: "测试款", quantity: 7,
          processes: ["车缝"], delivery_date: "2027-01-19", first_style_no: "TEST-PO-1", dispatched_by: warehouse.actorId,
          lines: originalCuts.map(row => ({ position: row.position, styleNo: row.poNumber, alternateStyleNo: null,
            color: "黑色", quantity: row.quantity })),
        }] : [] };
      }
      if (sql.startsWith("SELECT CURRENT_TIMESTAMP")) return { rows: [{ now }] };
      if (sql.startsWith("SELECT")) return { rows: [] }; // Existing advisory and identity/row locks.
      const table = /^INSERT INTO (sourcing_production_\w+)/.exec(sql)?.[1];
      if (!table) throw new Error("Unexpected query: " + sql);
      inserted.push([table, params]);
      if (table === "sourcing_production_orders") {
        created = { production_order_id: String(params[0]), dispatched_at: new Date(String(params[5])), status: "in_production" };
      }
      return { rows: [] };
    });
    const records = new IdempotencyRepository();
    const replies = new Map<string, { kind: "completed"; statusCode: number; response: unknown }>();
    const createToken = "test-acquisition";
    vi.spyOn(records, "begin").mockImplementation(async (_db, input) =>
      replies.get(input.key) ?? { kind: "acquired", acquisitionToken: createToken });
    vi.spyOn(records, "complete").mockImplementation(async (_db, input) => {
      replies.set(input.key, { kind: "completed", statusCode: input.statusCode, response: input.response });
    });
    const events = new OperationEventRepository();
    const append = vi.spyOn(events, "append").mockImplementation(async (_db, author, event) => {
      expect(author).toMatchObject({ actorId: warehouse.actorId, authorizationCapability: "digital_production:view" });
      expect(event).toMatchObject({ action: "sourcing.production.dispatch", entityType: "sourcing_production_order" });
      const body = event.after as { nativeDispatch: unknown };
      eventAfter = body.nativeDispatch;
      return eventId;
    });
    const database = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const service = new SourcingProductionService(database, new IdempotencyService(records), events);
    const prior = await service.nativeDispatchState(warehouse, orderId);
    expect(prior.basis?.lines).toEqual(originalCuts);
    basis.lines = [{ ...originalCuts[0]!, version: 2, quantity: 2 }, originalCuts[1]!];
    const input = { contractId, supplierId, expectedBasis: prior.basis!.revision, note: "测试合同按最新裁床实数发厂" };
    await expect(service.dispatchNative(warehouse, orderId, input, "stale")).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.at(-1)).toBe("ROLLBACK");
    expect(inserted).toHaveLength(0);
    expect(append).not.toHaveBeenCalled();

    const current = await service.nativeDispatchState(warehouse, orderId);
    expect(current.basis?.lines).toEqual(basis.lines);
    const submit = { ...input, expectedBasis: current.basis!.revision };
    const receipt = await service.dispatchNative(warehouse, orderId, submit, "actual-dispatch");
    expect(receipt).toMatchObject({ status: "in_production", dispatchedAt: now.toISOString(),
      nativeDispatch: { orderId, instructionVersion: 1, lines: [
        { position: 1, poNumber: "TEST-PO-1", quantity: 2 }, { position: 2, poNumber: "TEST-PO-2", quantity: 4 },
      ] } });
    expect(append.mock.calls[0]?.[2].after).toMatchObject({ nativeDispatch: { lines: basis.lines } });
    expect(await service.dispatchNative(warehouse, orderId, submit, "actual-dispatch")).toEqual(receipt);
    await expect(service.dispatchNative(warehouse, orderId, submit, "new-key")).rejects.toMatchObject({ statusCode: 409 });
    expect(append).toHaveBeenCalledTimes(1);
    expect(inserted.map(([table]) => table)).toEqual([
      "sourcing_production_orders", "sourcing_production_lines", "sourcing_production_transitions",
    ]);
    expect(inserted[0]?.[1].slice(0, 3)).toEqual([receipt.productionOrderId, warehouse.actorId, eventId]);
    expect(inserted[1]?.[1][0]).toBe(receipt.productionOrderId);
    expect(inserted[2]?.[1].slice(1, 4)).toEqual([receipt.productionOrderId, warehouse.actorId, eventId]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { recordedFabric } from "../../apps/api/src/cutting/cutting-fabric-history.js";

import {
  CUTTING_FINANCE_READ_ROLES,
  CUTTING_RECORD_ROLES,
  CUTTING_VIEW_ROLES,
  CuttingOrderListItemSchema,
  CreateCuttingRecordSchema,
} from "@dx-rework/contracts";

describe("cutting source contract", () => {
  it("requires counts and the cutting sheet without accepting a second usage record", () => {
    const input = { pieceCount: 0, actualCutCount: 40, attachmentIds: ["00000000-0000-4000-8000-000000000001"] };
    expect(CreateCuttingRecordSchema.parse(input)).toEqual(input);
    expect(CreateCuttingRecordSchema.safeParse({ ...input, attachmentIds: [] }).success).toBe(false);
    expect(CreateCuttingRecordSchema.safeParse({ ...input, fabricUse: [] }).success).toBe(false);
  });

  it("reads historical usage as entered without exposing internal warehouse references", async () => {
    const lot = {
      key: "legacy", materialId: "00000000-0000-4000-8000-000000000001", name: "主布",
      batchNumber: 1, unit: "米", issued: "8", issuedAt: "2026-12-01T00:00:00.000Z", receiptVersion: 1, used: "3",
    };
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ lots: [{ ...lot, reportId: "private" }] }] })
      .mockResolvedValueOnce({ rows: [{ lots: null }] });
    expect(await recordedFabric({ query }, "original")).toEqual([lot]);
    expect(await recordedFabric({ query }, "new")).toEqual([]);
  });

  it("keeps formal and alternate style identities distinct in the safe projection", () => {
    const parsed = CuttingOrderListItemSchema.parse({
      cuttingOrderId: "00000000-0000-4000-8000-000000000001",
      sourcingCaseId: "00000000-0000-4000-8000-000000000002",
      sourcePosition: 1,
      formalStyleNo: null,
      alternateStyleNo: "TEMP-001",
      displayStyleNo: "TEMP-001",
      styleName: "测试款",
      gender: "女装",
      color: "黑色",
      contractNumber: null,
      contractQuantity: 100,
      supplierId: "00000000-0000-4000-8000-000000000003",
      supplierName: "测试加工厂",
      merchandiserId: "00000000-0000-4000-8000-000000000004",
      merchandiserName: "测试跟单",
      deliveryDate: "2026-09-30",
      cuttingProcess: "in_house",
      cuttingProcessOther: null,
      processes: ["车缝"],
      approvedAt: "2026-09-18T08:00:00.000Z",
      status: "pending",
      pieceCount: null,
      actualCutCount: null,
      recordedByName: null,
      recordedAt: null,
      outOfRange: null,
    });
    expect(parsed.formalStyleNo).toBeNull();
    expect(parsed.displayStyleNo).toBe("TEMP-001");
  });

  it("adds warehouse supervisor as a reader while keeping recorder roles unchanged", () => {
    expect(CUTTING_VIEW_ROLES).toEqual([
      "cutting_supervisor",
      "cutting_worker",
      "owner_group",
      "production_management",
      "pmc",
      "order_merchandiser",
      "warehouse_supervisor",
      ...CUTTING_FINANCE_READ_ROLES,
    ]);
    expect(CUTTING_RECORD_ROLES).toEqual(["cutting_supervisor","cutting_worker"]);
    for (const excluded of ["sample_finance","warehouse_receiver","warehouse_keeper","pattern_room_supervisor","pattern_room_worker"]) {
      expect(CUTTING_VIEW_ROLES).not.toContain(excluded as never);
      expect(CUTTING_RECORD_ROLES).not.toContain(excluded as never);
    }
    expect(CUTTING_RECORD_ROLES).not.toContain("warehouse_supervisor");
  });
});

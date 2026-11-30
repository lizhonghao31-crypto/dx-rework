import { readFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import { ensureWithinSourceReceivingActualQuantity } from "../../apps/api/src/rework/receiving-quantity-ceiling.js";

describe("receiving-linked rework quantity ceiling", () => {
  it("rejects quantities above the exact source receiving actual quantity", async () => {
    const database = {
      query: async () => ({ rows: [{ quantity: "100" }] }),
    };
    await expect(ensureWithinSourceReceivingActualQuantity(
      database as never,
      "00000000-0000-4000-8000-000000000001",
      [{ label: "返工工序报数", quantity: 101 }],
    )).rejects.toThrow("返工工序报数不能超过本次实收数量 100 件");
    await expect(ensureWithinSourceReceivingActualQuantity(
      database as never,
      "00000000-0000-4000-8000-000000000001",
      [{ label: "整查返件总数", quantity: 100 }],
    )).resolves.toBeUndefined();
  });

  it("keeps legacy orders without a receiving batch compatible", async () => {
    const database = {
      query: async () => ({ rows: [{ quantity: null }] }),
    };
    await expect(ensureWithinSourceReceivingActualQuantity(
      database as never,
      "00000000-0000-4000-8000-000000000002",
      [{ label: "返工工序报数", quantity: 999 }],
    )).resolves.toBeUndefined();
  });

  it("uses the independent craft ceiling without replacing the ordinary receiving ceiling", async () => {
    const database = {
      query: vi.fn(async (sql: string) => ({ rows: [{
        quantity: sql.includes("rework_craft_quantity_ceiling") ? "120" : "100",
      }] })),
    };
    const orderId = "00000000-0000-4000-8000-000000000003";
    const craft = { label: "自定义工序报数", quantity: 120, independentCraft: true };
    await expect(ensureWithinSourceReceivingActualQuantity(database as never, orderId, [craft, {
      label: "普通工序报数", quantity: 100,
    }])).resolves.toBeUndefined();
    await expect(ensureWithinSourceReceivingActualQuantity(database as never, orderId, [craft, {
      label: "普通工序报数", quantity: 101,
    }])).rejects.toThrow("普通工序报数不能超过本次实收数量 100 件");
    await expect(ensureWithinSourceReceivingActualQuantity(database as never, orderId, [{
      ...craft, quantity: 121,
    }])).rejects.toThrow("自定义工序报数不能超过本单返工总数 120 件");
  });

  it("covers every persisted quantity path with a database guard", async () => {
    const migration = await readFile("apps/api/migrations/0141_rework_receiving_quantity_ceiling.sql", "utf8");
    for (const table of [
      "rework_process_configuration_items",
      "rework_process_quantity_adjustments",
      "rework_work_reports",
      "rework_work_report_quantity_revisions",
      "rework_tail_inspection_reports",
      "rework_tail_completion_quantities",
    ]) {
      expect(migration).toContain(table);
    }
    expect(migration).toContain("source_receiving_batch_id");
    expect(migration).toContain("exceeds source receiving actual quantity ceiling");
  });

  it("shows explicit dialogs when quantity or workflow submissions fail", async () => {
    const [work, tail, whole, configuration, legacy] = await Promise.all([
      readFile("apps/web/src/work-reporting-form.tsx", "utf8"),
      readFile("apps/web/src/tail-inspection-panel.tsx", "utf8"),
      readFile("apps/web/src/whole-order-review-panel.tsx", "utf8"),
      readFile("apps/web/src/process-worker-assignment-form.tsx", "utf8"),
      readFile("apps/web/src/legacy-process-configuration-form.tsx", "utf8"),
    ]);
    expect(work).toContain('title: "返工报数提交失败"');
    expect(work).toContain('title: "流程提交失败"');
    expect(tail).toContain('title: "整查报数提交失败"');
    expect(whole).toContain('title: "数量提交失败"');
    expect(configuration).toContain('title: "工序配置提交失败"');
    expect(legacy).toContain('title: "工序配置提交失败"');
  });
});

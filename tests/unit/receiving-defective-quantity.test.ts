import { readFile } from "node:fs/promises";

import type { Pool } from "pg";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyReceiptDraft, readReceiptDraft, suggestReceipt, ReceivingQuantities } from "../../apps/web/src/receiving-quantities.js";
import { describe, expect, it, vi } from "vitest";

import { RECEIVING_BOARD_BASE_SQL } from "../../apps/api/src/receiving/receiving-quantity-query.js";
import { ReceivingService } from "../../apps/api/src/receiving/receiving-service.js";

describe("receiving defective quantity", () => {
  it("keeps garment counts identical across all inclusion choices and both input modes", () => {
    const draft = { ...emptyReceiptDraft, entered: "97", defective: "3", waste: "2", document: "102" };
    const totals = { ...draft, total: true, entered: "100" };
    for (const [basis, comparison] of [
      ["including_defects", 100], ["including_waste", 99], ["including_both", 102], ["excluding_defects", 97],
    ] as const) {
      const good = readReceiptDraft(draft, basis, true);
      const total = readReceiptDraft(totals, basis, true);
      expect(good.quantities).toEqual({ goodQuantity: 97, defectiveQuantity: 3, wasteQuantity: 2 });
      expect(total.quantities).toEqual({ actualQuantity: 100, defectiveQuantity: 3, wasteQuantity: 2 });
      expect(good.alternate).toBe(100);
      expect(total.alternate).toBe(97);
      for (const result of [good, total]) {
        expect(result).toMatchObject({ error: null, comparison, difference: comparison - 102 });
      }
    }
    expect(readReceiptDraft(draft, null, true).error).toBeTruthy();
    expect(readReceiptDraft(draft, "unknown", true).error).toBeTruthy();
    expect(readReceiptDraft(draft, "unknown", false)).toMatchObject({ error: null, comparison: null, difference: null });
    expect(readReceiptDraft(draft, "including_defects", false)).toMatchObject({ comparison: 100, difference: null });
    expect(readReceiptDraft({ ...totals, entered: "2" }, "including_waste", true).error).toContain("次品数量不能超过");
    expect(readReceiptDraft({ ...draft, waste: "-1" }, "including_both", true).error).toContain("废布数量");
  });

  it("rejects a defective count above actual receipt quantity before opening a transaction", async () => {
    const connect = vi.fn();
    const service = new ReceivingService({ connect } as unknown as Pool);

    await expect(service.create({
      actorId: "00000000-0000-4000-8000-000000000001",
      actorRoles: ["warehouse_receiver"],
      authorizationCapability: "receiving:create",
      authorizationCapabilities: ["receiving:create"],
      requestId: "receiving-defective-test",
    }, {
      styleNo: "STYLE-DEFECTIVE",
      documentQuantity: 2,
      actualQuantity: 1,
      defectiveQuantity: 2,
    }, "receiving-defective-key")).rejects.toThrow("次品数量不能超过实际收货数量");

    expect(connect).not.toHaveBeenCalled();
  });

  it("persists, audits, positions and cumulatively displays the new fact", async () => {
    const [migration, routes, service, receivingPage, boardPage, boardStyles] = await Promise.all([
      readFile("apps/api/migrations/0095_receiving_defective_quantity.sql", "utf8"),
      readFile("apps/api/src/receiving/receiving-routes.ts", "utf8"),
      readFile("apps/api/src/receiving/receiving-service.ts", "utf8"),
      readFile("apps/web/src/receiving-page.tsx", "utf8"),
      readFile("apps/web/src/order-board-page.tsx", "utf8"),
      readFile("apps/web/src/order-board-page.css", "utf8"),
    ]);
    expect(service).toContain("readReceivingBoard");

    expect(migration).toContain("defective_quantity integer NOT NULL DEFAULT 0");
    expect(migration).toContain("defective_quantity<=actual_quantity");
    expect(migration).toContain("defective_quantity_adjustment");
    expect(routes).toContain("body.defectiveQuantity === undefined ? 0");
    expect(service).toContain("defectiveQuantity: input.defectiveQuantity");
    expect(RECEIVING_BOARD_BASE_SQL).toMatch(
      /sum\(r\.defective_quantity\)\+\(?batch\.defective_quantity_adjustment\)?\)::bigint AS current_defective_quantity/,
    );
    expect(receivingPage).toMatch(/\{quantities\}\s*<div className="receiving-images">[\s\S]*?送货单图片/);
    const fields = renderToStaticMarkup(createElement(ReceivingQuantities, {
      draft: emptyReceiptDraft, update: () => {}, newNote: true, repeat: false, disabled: false,
      result: readReceiptDraft(emptyReceiptDraft, null, true),
    }));
    expect(fields).toMatch(/正品数量.*次品数量.*废布数量/);
    expect(fields.match(/type="radio"/g)).toHaveLength(4);
    expect(fields).not.toContain('value="unknown"');
    expect(fields).not.toContain('checked=""');
    expect(boardPage).toContain("<span>次品/废片</span>");
    expect(boardPage).toContain('{quantity(row.cumulativeDefectiveQuantity)} 件 / {row.wasteQuantity==null?"—":quantity(row.wasteQuantity)+" 片"}');
    expect(boardStyles).toContain("repeat(7,minmax(82px,1fr))");
  });
});

describe("amount shown on the selected delivery note",()=>{
  it.each([
    ["excluding_defects",757,773],["including_defects",741,757],
    ["including_waste",752,768],["including_both",736,752],
  ] as const)("counts only the declared items for %s",(basis,good,actual)=>{
    const raw={...emptyReceiptDraft,basis,document:"757",defective:"16",waste:"5"};
    for(const total of [false,true]){
      const draft=suggestReceipt({...raw,total},basis,757);
      expect(draft.entered).toBe(String(total?actual:good));
      expect(readReceiptDraft(draft,basis,true)).toMatchObject({comparison:757,difference:0,alternate:total?good:actual});
      const manual={...draft,manual:true,entered:"741"};
      expect(suggestReceipt(manual,"including_both",999)).toEqual(manual);
    }
  });
  it("never guesses an old note or fills a paid-off balance twice",()=>{
    for(const due of [undefined,0,-1])expect(suggestReceipt(emptyReceiptDraft,"excluding_defects",due).entered).toBe("");
    expect(suggestReceipt(emptyReceiptDraft,"unknown",757).entered).toBe("");
    expect(suggestReceipt(emptyReceiptDraft,null,757).entered).toBe("");
  });
});

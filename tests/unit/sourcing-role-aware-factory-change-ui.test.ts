import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("sourcing role-aware transfer UI", () => {
  it("keeps five main nodes and exposes transfer for the three authorized roles on the current page", async () => {
    const page = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(page).toContain('{ key: "finance", number: "05", label: "财务核对", role: "财务" }');
    expect(page).not.toContain('{ key: "contract"');
    expect(page).toContain('canMerchandiserTransfer ? "order_merchandiser" : null');
    expect(page).toContain('selectedNode === "management"');
    expect(page).toContain('selectedNode === "owner"');
    expect(page).toContain('canOwnerTransfer ? "owner_group"');
    expect(page).toContain("供应链总监首次提交加工厂和单价后开放");
    expect(page).not.toContain("订单已完成归档，转厂入口已关闭");
    expect(page).toContain('factoryChange?.status === "pending_owner" ? Math.max(mainStep, 3)');
  });

  it("routes the three initiators and two approvers to the role-aware backend endpoints", async () => {
    const page = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(page).toContain("useSourcingDetailRead(sourcingCaseId,request");
    expect(await readFile("apps/web/src/sourcing-detail-read.ts","utf8")).toContain("factory-changes/current");
    expect(page).toContain("factory-changes/management");
    expect(page).toContain("factory-changes/owner");
    expect(page).toContain('factory-changes/${factoryChange.factoryChangeRequestId}/decision');
    expect(page).toContain('factory-changes/${factoryChange.factoryChangeRequestId}/owner-decision');
    expect(page).toContain("订单转厂正在审批，财务核对已暂停");
  });

  it("keeps finance read-only, owner decisions concise and future nodes unavailable", async () => {
    const page = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(page).toContain("按批准的加工厂、单价、数量和总额核对。");
    expect(page).toContain("发现差异，请填写原因。");
    const approved=page.split('aria-label="老板批准的选厂决定">')[1]?.split('</dl>')[0];
    for(const field of ["批准加工厂","批准单价","批准数量","批准总额"])expect(approved).toContain("<dt>"+field+"</dt><dd>");
    expect(approved).not.toMatch(/<(input|select|textarea)\b/);
    expect(page).toContain("差异交供应链总监核实，财务不能在这里改价。");
    expect(page).toContain("sourcing-owner-decision__lead");
    expect(page).not.toContain('className="sourcing-owner-summary"');
    expect(page).toContain('state === "future"');
    expect(page).toContain('aria-disabled="true"');
    expect(page).toContain("requestedNodeIsAccessible");
  });

  it("normalizes monetary inputs and preserves the responsive mobile boundary", async () => {
    const [page, css] = await Promise.all([
      readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8"),
      readFile("apps/web/src/sourcing-workspace.css", "utf8"),
    ]);
    const prices=await readFile("apps/web/src/sourcing-detail-prices.ts","utf8");
    expect(page).toContain("useSourcingDetailPrices(sourcingCaseId,item");
    expect(prices).toContain("item.decision?.linePrices.find");
    expect(prices).toContain("item.ieQuote?.linePrices.find");
    expect(page).toContain("linesTotalPreview(decision.linePrices, item.lineItems)");
    expect(page).toContain('activeBusinessInput === "factory-change-unit-price" ? factoryChangeDraft.unitPrice');
    expect(page).not.toContain("factoryChangeUnitPriceEdited");
    expect(prices).toContain('touched.current.has("transfer")?current.transfer:next.transfer');
    expect(page).toContain("resetFactoryChange=false");
    expect(page).toContain("if(resetFactoryChange){");
    expect(page).toContain('prices.confirmed("transfer")');
    expect(prices).toContain('transfer:{supplierId:"",unitPrice:item?.decision?.unitPrice||"",changeReason:""}');
    expect(page).toContain('setFactoryChangeReviewReason("");');
    expect(page).toContain('"转厂申请已提交", true');
    expect(page).toContain("formatBusinessCurrency(factoryChange.proposedUnitPrice)");
    expect(page).not.toContain("isMobileClient");
    expect(page).not.toContain("该模块当前仅开放电脑端");
    expect(css).toContain("@media (max-width: 800px)");
    expect(css).toContain(".sourcing-factory-change__review > div");
    expect(css).toContain(".sourcing-factory-change__review input");
    expect(css).toContain(".sourcing-order-detail .rework-workflow__node.is-future");
  });
});

import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("PR-08 information display", () => {
  it("keeps range KPIs while labeling all-time style search explicitly", async () => {
    const [service, page] = await Promise.all([
      readFile("apps/api/src/receiving/receiving-service.ts", "utf8"),
      readFile("apps/web/src/order-board-page.tsx", "utf8"),
    ]);
    expect(service).toContain("abnormalOrderCount");
    expect(service).toContain("count(*) FILTER (WHERE difference_quantity<>0)");
    expect(service).toContain("prior_actual_quantity");
    expect(service).toContain("delivery_note_quantity");
    expect(service).toContain('const mode = needle ? "search" : "range"');
    expect(page).toContain('"搜索结果订单数" : "期间收货订单数"');
    expect(page).toContain('"搜索结果累计实收" : "期间实收数量"');
    expect(page).toContain('label="异常订单数量"');
    expect(page).toContain('label="差异率"');
    expect(page).toContain("全时间 · 不受所选日期影响");
    expect(page).toContain("startDate");
    expect(page).toContain("endDate");
    expect(page).not.toContain("<span>原收货</span>");
    expect(page).toContain("row.receiptCount > 1 ? <button");
    expect(page).toContain("第{row.receiptCount}次收货");
    expect(page).toContain("查看记录");
    expect(page).toContain("<ReceivedQuantityLabel>累计实收</ReceivedQuantityLabel>");
    expect(page).toContain('className="received-quantity-value">{quantity(item.cumulativeActualQuantity)}件');
    expect(page).toContain("historyDateTime(item.receivedAt)");
    // The separately authorized C3 link is navigation, not a legacy result,
    // status filter, KPI, or receipt-history label.
    const actionsStart = page.indexOf('<div className="order-board-heading__action">');
    const resultsStart = page.indexOf('<div className="order-board-kpis">');
    expect(actionsStart).toBeGreaterThanOrEqual(0);
    expect(resultsStart).toBeGreaterThan(actionsStart);
    const actions = page.slice(actionsStart, resultsStart);
    const pendingNavigation = /\{canSeePending\s*&&\s*<a className="order-board-receiving-link" href=\{pageUrl\("\/ui\/orders"\)\s*\+\s*"\?view=pending"\}>待收货<\/a>\}/;
    expect(actions).toMatch(pendingNavigation);
    expect(page.slice(0, actionsStart)).not.toContain("待收");
    expect(actions.replace(pendingNavigation, "")).not.toContain("待收");
    expect(page.slice(resultsStart)).not.toContain("待收");
  });

  it("keeps supplier and temporary-worker wage facts visible without changing deduction math", async () => {
    const [detail, exportService] = await Promise.all([
      readFile("apps/web/src/wages/wage-period-detail.tsx", "utf8"),
      readFile("apps/api/src/wages/wage-export-service.ts", "utf8"),
    ]);
    expect(detail).toContain("supplierNameSnapshot");
    expect(detail).toContain("temporaryWageMultiplier");
    expect(exportService).toContain('"工资月份","供应商"');
    expect(exportService).toContain("temporary_wage_multiplier");
  });
});

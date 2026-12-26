import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { contractIePrices, sourcingDecisionNeedsReason } from "../../apps/web/src/sourcing-price-presentation.js";
import { validateSourcingDecision } from "../../apps/web/src/sourcing-submit-validation.js";

describe("sourcing form feedback", () => {
  it("labels both dates as required while preserving date controls and field bindings", async () => {
    const source = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(source).toContain('预计裁片发出日期（工厂发出，必填）</span><input type="date" required aria-required="true" value={estimatedCutPieceSendDate}');
    expect(source).toContain('默认加工厂交货日（选填）');
    expect(source).toContain('要求交货日期（到工厂，必填）');
    expect(source).toContain('required={!digitalPo} aria-required={!digitalPo}');
    expect(source).toContain('本 PO 加工厂交货日（必填）</span><input type="date" required');
    expect(source).toContain("validateSourcingCreate({ gender, styleName, estimatedCutPieceSendDate, deliveryDate");
  });
  it("clears the previous failure on retry and success, retaining failure blocking", async () => {
    const source = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(source).toContain("setUploading(true);\n    setUploadFailed(false);");
    expect(source).toContain("batch.completed.set(sourceFile,result)");
    expect(source).toContain("batch.order.flatMap(file=>batch.completed.get(file)??[])");
    expect(source).toContain("uploadBatch.current=null;\n      setUploadFailed(false);");
    expect(source).toContain("uploadFailed && !uploading ? <><p role=\"alert\"");
    expect(source).toContain("重试剩余图片");
    expect(source).toContain("imageCount: images.length, uploading, uploadFailed");
    expect(source).toContain("setUploadFailed(true);");
  });
  it("wires first-line price cascade independently into IE and management forms", async () => {
    const source = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    const prices=await readFile("apps/web/src/sourcing-detail-prices.ts","utf8");
    expect(source).toContain("useSourcingDetailPrices(sourcingCaseId,item");
    expect(source).toContain('priceInput("quote", line.position, price)');
    expect(source).toContain('priceInput("decision", line.position, price)');
    expect(prices).toContain('import {applySourcingPriceCascade} from "./sourcing-price-cascade.js"');
    expect(prices).toContain('kind==="quote"?quoteOverrides:decisionOverrides');
    expect(prices).toContain("applySourcingPriceCascade(lines,position,next,overrides.current)");
  });

  it("keeps order list filters compact, input-driven and free of a submit search button", async () => {
    const source = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(source).toContain('className="sourcing-search" aria-label="外发订单筛选"');
    expect(source).toContain('aria-label="订单状态"');
    expect(source).toContain('aria-label="性别"');
    expect(source).toContain('aria-label="款式类别"');
    expect(source).toContain("useDebouncedValue(search.trim(), 180)");
    expect(source).toContain("useDebouncedValue(styleName.trim(), 180)");
    expect(source).not.toContain('type="submit">搜索</button>');
    expect(source).toContain("returnTo={loadedPath??listPath}");
    expect(source).toContain("const listBackPath = sourcingReturnPath(window.location.search);");
  });
  it("provides inline reason feedback and avoids sending a known-invalid decision", async () => {
    const source = await readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8");
    expect(source).toContain('aria-describedby={missingDecisionReason ? "sourcing-decision-reason-hint" : undefined}');
    expect(source).toContain("const referenceLines=contractIePrices(item.ieQuote,includesFinishing)");
    expect(source).toContain("sourcingDecisionNeedsReason(decision.linePrices, referenceLines)");
    expect(source).toContain("validateSourcingDecision(decision, referenceLines, processes)");
    expect(source).toContain('disabled={writeBlocked || feedback.uncertain || priceComposing("decision")}');
    expect(source).toContain("if (issues.length) { await feedback.reject(issues); return; }");
    expect(source).not.toContain("历史价格不会自动截断");
    expect(source).not.toContain("任一行调价时必须填写原因");
    expect(source).not.toContain("未调价可选");
  });
  it("compares every factory line with its chosen IE scope before requiring a reason", () => {
    const quote = {
      sourcingIeQuoteId: "1f8856bf-48b8-4a6e-af25-0b5c8b6de658", quoteVersion: 1,
      quotedBy: "76c83d00-be8c-4017-adcf-fd44ca3ef8f1", quotedAt: "2026-12-26T00:00:00Z", quoteReason: "TEST",
      unitPrice: "15.50", quantity: 100, totalAmount: "1550.00", finishingUnitPrice: "1.00",
      linePrices: [
        { position: 1, quantity: 40, unitPrice: "15.50", totalAmount: "620.00" },
        { position: 2, quantity: 60, unitPrice: "15.50", totalAmount: "930.00" },
      ],
    };
    const decision = { supplierId: "factory", decisionReason: "", cuttingProcess: "in_house", cuttingProcessOther: "" };
    for (const [included, price, needsReason] of [
      [false, "15.50", false], [false, "15.51", true], [true, "16.50", false], [true, "16.51", true],
    ] as const) {
      const basis = contractIePrices(quote, included);
      const linePrices = [{ position: 2, unitPrice: price }, { position: 1, unitPrice: "15" }];
      expect(sourcingDecisionNeedsReason(linePrices, basis)).toBe(needsReason);
      expect(validateSourcingDecision({ ...decision, linePrices }, basis, []).map(issue => issue.fieldId))
        .toEqual(needsReason ? ["sourcing-decision-reason"] : []);
      expect(validateSourcingDecision({ ...decision, linePrices, decisionReason: "TEST" }, basis, [])).toEqual([]);
    }
    expect(quote.linePrices.map(line => line.unitPrice)).toEqual(["15.50", "15.50"]);
  });
});

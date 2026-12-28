import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

describe("sourcing finance readonly confirmation", () => {
  it("accepts only a declared result and derives core facts on the server", async () => {
    const [contract, service, page] = await Promise.all([
      readFile("packages/contracts/src/sourcing.ts", "utf8"),
      readFile("apps/api/src/sourcing/sourcing-service.ts", "utf8"),
      readFile("apps/web/src/sourcing-workspace-page.tsx", "utf8"),
    ]);
    expect(contract).toContain('result: z.enum(["match", "difference"])');
    expect(contract).not.toContain("supplierId: IdSchema,\n  unitPrice: MoneyInputSchema,\n  quantity:");
    expect(service).toContain("source.expected_unit_price");
    expect(service).toContain("source.expected_total_amount");
    expect(service).toContain('input.result === "difference"');
    expect(page).toContain("按批准的加工厂、单价、数量和总额核对。");
    expect(page).toContain("发现差异，请填写原因。");
    const approved=page.split('aria-label="老板批准的选厂决定">')[1]?.split('</dl>')[0];
    for(const field of ["批准加工厂","批准单价","批准数量","批准总额"])expect(approved).toContain("<dt>"+field+"</dt><dd>");
    expect(approved).not.toMatch(/<(input|select|textarea)\b/);
    expect(page).toContain("确认与合同一致");
    expect(page).toContain("提交差异核实");
    expect(page).not.toContain("发起中途换厂");
    expect(page).not.toContain("实际加工厂");
  });
});

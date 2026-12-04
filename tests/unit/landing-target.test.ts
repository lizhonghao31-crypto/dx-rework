import { describe, expect, it } from "vitest";

import { frontlineTaskEntries, frontlineTaskKind, frontlineTaskRequirements, landingTarget, mobileFrontlineTaskEntries, showMobileReceivingModule } from "../../apps/web/src/landing-target.js";
import { hasPageAccess } from "../../apps/web/src/auth.js";

const user = (capabilities: string[], businessRoles: string[] = []) => ({
  id: "test-user",
  displayName: "测试用户",
  capabilities,
  businessRoles,
});

describe("business landing target", () => {
  it("routes external payables users to the external responsibility queue", () => {
    expect(landingTarget(user(["external_responsibility:view"]))).toBe("ui/external-responsibilities");
  });

  it("routes responsibility-only users to N07 instead of work reporting", () => {
    expect(landingTarget(user(["responsibility:takeover"]))).toBe("ui/responsibility");
  });

  it("routes wage users to a page they can actually open", () => {
    expect(landingTarget({ ...user(["wage:view"]), businessRoles: ["wage_month_close_accountant"] })).toBe("ui/finance");
    expect(landingTarget(user(["wage:view"]))).toBeNull();
  });

  it("routes each single frontline role directly to its own work page", () => {
    expect(landingTarget(user(["receiving:create", "todo:view"], ["warehouse_receiver"]))).toBe("ui/receiving");
    expect(landingTarget(user(["work:report", "todo:view"], ["worker"]))).toBe("ui/frontline/tasks?kind=worker");
    expect(landingTarget(user(["work:report", "tail_inspection:report", "todo:view"], ["worker"]))).toBe("ui/frontline");
    expect(landingTarget(user(["tail_inspection:report", "todo:view"], ["tail_inspector"]))).toBe("ui/frontline/tasks?kind=tail_inspection");
  });

  it("keeps the frontline chooser only when an account has multiple frontline jobs", () => {
    expect(landingTarget(user(
      ["receiving:create", "work:report", "todo:view"],
      ["warehouse_receiver", "worker"],
    ))).toBe("ui/frontline");
  });

  it("does not treat a role without its matching capability as a direct work entry", () => {
    expect(landingTarget(user(["todo:view"], ["warehouse_receiver"]))).toBe("ui/my-tasks");
  });

  it("opens the order board with only the packing role and grant, without shifting warehouse landing", () => {
    expect(landingTarget(user(["receiving:packing_manage"], ["packing_worker"]))).toBe("ui/orders");
    expect(landingTarget(user([], ["packing_worker"]))).toBeNull();
    expect(landingTarget(user(["receiving:packing_manage"], ["warehouse_receiver"]))).toBeNull();
    expect(landingTarget(user(["receiving:create", "receiving:packing_manage"], ["warehouse_receiver", "packing_worker"]))).toBe("ui/receiving");
  });

  it("keeps each original frontline landing after adding packing, independent of role order", () => {
    for (const [role, capability, href] of [
      ["worker", "work:report", "ui/frontline/tasks?kind=worker"],
      ["tail_inspector", "tail_inspection:report", "ui/frontline/tasks?kind=tail_inspection"],
      ["warehouse_receiver", "receiving:create", "ui/receiving"],
    ]) {
      const grants = [capability!, "todo:view", "receiving:packing_manage"];
      expect(landingTarget(user(grants, [role!, "packing_worker"]))).toBe(href);
      expect(landingTarget(user(grants, ["packing_worker", role!]))).toBe(href);
    }
    expect(landingTarget(user(["work:report", "tail_inspection:report", "todo:view", "receiving:packing_manage"], ["worker", "packing_worker"]))).toBe("ui/frontline");
    expect(landingTarget(user(["work:report", "todo:view", "receiving:packing_manage"], ["owner_group", "worker", "packing_worker"]))).toBe("ui/my-tasks");
  });

  it("uses the original destinations for only the effective personal task kinds and one receiving module", () => {
    const worker = user(["work:report", "todo:view"], ["worker"]);
    const mixed = user([...worker.capabilities, "receiving:packing_manage"], ["worker", "packing_worker"]);
    const tail = user(["tail_inspection:report"], ["tail_inspector"]);
    const packer = user(["receiving:packing_manage"], ["packing_worker"]);
    expect(mobileFrontlineTaskEntries(mixed).map(({ label, href }) => [label, href])).toEqual([["本人返工任务", "ui/frontline/tasks?kind=worker"]]);
    expect(mobileFrontlineTaskEntries(tail).map(entry => entry.href)).toEqual(["ui/frontline/tasks?kind=tail_inspection"]);
    expect(mobileFrontlineTaskEntries(packer)).toEqual([]);
    expect(mobileFrontlineTaskEntries({ ...mixed, businessRoles: ["owner_group", ...mixed.businessRoles] })).toEqual([]);
    expect([worker, mixed, tail, packer, user([], ["packing_worker"]), user(["receiving:create"], ["warehouse_receiver"]), user(["todo:view"], ["owner_group"])]
      .map(showMobileReceivingModule)).toEqual([false, true, false, true, false, true, true]);
    for (const account of [worker, tail, packer, user(["work:report", "tail_inspection:report"], ["worker"]), user(["work:report"], ["tail_inspector"])]) {
      for (const kind of ["worker", "tail_inspection"] as const) {
        const urlKind = frontlineTaskKind(`?kind=${kind}`);
        expect(frontlineTaskRequirements(urlKind).some(requirement => hasPageAccess(account, requirement)))
          .toBe(frontlineTaskEntries(account).some(entry => entry.kind === kind));
      }
    }
  });

  it("routes Root and management users to their actionable todo landing", () => {
    expect(landingTarget({
      ...user(["receiving:create", "todo:view"], ["warehouse_receiver"]),
      isRoot: true,
    })).toBe("ui/my-tasks");
    expect(landingTarget(user(
      ["dashboard:management:read", "work:report", "todo:view"],
      ["owner_group", "worker"],
    ))).toBe("ui/my-tasks");
    expect(landingTarget({
      ...user(["todo:view"], ["owner_group"]),
      isRoot: true,
    })).toBe("ui/my-tasks");
  });

  it("does not expose the retired management cockpit as a landing target", () => {
    expect(landingTarget(user(["dashboard:management:read", "todo:view"], ["system_admin"])))
      .toBe("ui/my-tasks");
  });

  it("routes master-data-only users to a page they can actually open", () => {
    expect(landingTarget(user(["master_data:manage"]))).toBe("ui/master-data");
  });

  it("does not guess an unauthorized default page for an unknown role", () => {
    expect(landingTarget(user([],["unknown_role"]))).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { canOpenC2WarehouseMenu, c2WarehouseMenuEnabled, c2WarehouseMenuEntry } from "../../apps/web/src/c2-warehouse-navigation.js";

describe("C2 native warehouse navigation", () => {
  it.each(["warehouse_receiver", "warehouse_supervisor"])("uses the existing C2 warehouse role %s", role => {
    expect(canOpenC2WarehouseMenu({ businessRoles: [role] })).toBe(true);
  });

  it("does not give legacy receiving, C3 quality or management roles a warehouse work menu", () => {
    expect(canOpenC2WarehouseMenu(null)).toBe(false);
    for (const role of ["quality_control", "production_management", "owner_group", "order_merchandiser", "packing_worker"]) {
      expect(canOpenC2WarehouseMenu({ businessRoles: [role] })).toBe(false);
    }
  });

  it("uses only the existing warehouse route when the formal fabric surface is mounted", () => {
    expect(c2WarehouseMenuEntry.href).toBe("/ui/digital-production?workspace=warehouse");
    for (const mode of ["accepting", "stopped"]) {
      expect(c2WarehouseMenuEnabled({ mode, formalEnabled: true, warehouseFabricEnabled: true })).toBe(true);
      expect(c2WarehouseMenuEnabled({ mode, formalEnabled: true })).toBe(false);
      expect(c2WarehouseMenuEnabled({ mode, warehouseFabricEnabled: true })).toBe(false);
    }
    expect(c2WarehouseMenuEnabled({ mode: "off", formalEnabled: true, warehouseFabricEnabled: true })).toBe(false);
    expect(c2WarehouseMenuEnabled(null)).toBe(false);
  });
});

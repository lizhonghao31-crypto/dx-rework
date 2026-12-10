import { hasWarehouseReceivingRole } from "@dx-rework/contracts";
import type { AuthorizedUser } from "./auth.js";

export function canOpenC2WarehouseMenu(user: Pick<AuthorizedUser, "businessRoles"> | null): boolean {
  return hasWarehouseReceivingRole(user?.businessRoles ?? []);
}

export function c2WarehouseMenuEnabled(state: unknown): boolean {
  if (!state || typeof state !== "object") return false;
  const { mode, formalEnabled, warehouseFabricEnabled } = state as Record<string, unknown>;
  return (mode === "accepting" || mode === "stopped")
    && formalEnabled === true && warehouseFabricEnabled === true;
}

export const c2WarehouseMenuEntry = {
  name: "仓库中心",
  description: "办理本人已分派的原主布收料、验布与预缩",
  href: "/ui/digital-production?workspace=warehouse",
} as const;

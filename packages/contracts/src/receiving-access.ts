import { WAREHOUSE_RECEIVING_ROLES } from "./warehouse-access.js";

/** Roles that may first record packing quantity. Corrections are Root-only. */
export const hasReceivingPackingRole = (roles: readonly string[]): boolean =>
  roles.includes("tail_supervisor") || roles.includes("packing_worker");

// Only the original order receiving flow. Do not grant warehouse assignments or dispatch.
export const ORDER_RECEIVING_ROLES = [...WAREHOUSE_RECEIVING_ROLES, "tail_supervisor"] as const;
export const hasOrderReceivingRole = (roles: readonly string[]): boolean =>
  ORDER_RECEIVING_ROLES.some(role => roles.includes(role));

/** Roles that may first record packing quantity. Corrections are Root-only. */
export const hasReceivingPackingRole = (roles: readonly string[]): boolean =>
  roles.includes("tail_supervisor") || roles.includes("packing_worker");

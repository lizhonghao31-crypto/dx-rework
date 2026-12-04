import { hasReceivingPackingRole, WAREHOUSE_RECEIVING_ROLES, type FrontlineTaskKind } from "@dx-rework/contracts";
import { canAccessFinance } from "./finance-access.js";
import type { AuthorizedUser, PageAccessRequirement } from "./auth.js";

const has = (user: AuthorizedUser, capability: string): boolean =>
  user.capabilities.includes(capability);
const hasRole = (user: AuthorizedUser, role: string): boolean =>
  user.businessRoles?.includes(role) === true;

const FRONTLINE_ROLES = new Set(["warehouse_receiver", "worker", "tail_inspector", "packing_worker"]);

const hasStandardWorkspaceRole = (user: AuthorizedUser): boolean =>
  user.businessRoles?.some((role) => !FRONTLINE_ROLES.has(role)) === true;

const FRONTLINE_TASK_ENTRIES = [
  { kind: "worker", label: "本人返工任务", description: "查看本人任务并登记完成数量", href: "ui/frontline/tasks?kind=worker",
    requirements: [{ requiredRole: "worker", requiredCapability: "work:report" }] },
  { kind: "tail_inspection", label: "本人整查任务", description: "进入统一任务工作台登记本人整查结果", href: "ui/frontline/tasks?kind=tail_inspection",
    requirements: ["worker", "tail_inspector"].map(requiredRole => ({ requiredRole, requiredCapability: "tail_inspection:report" })) },
] as const;

export const receivingPageRequirements = WAREHOUSE_RECEIVING_ROLES.map(requiredRole => ({ requiredRole, requiredCapability: "receiving:create" }));
export const frontlinePageRequirements = [...receivingPageRequirements, ...FRONTLINE_TASK_ENTRIES.flatMap(({ requirements }) => [...requirements])];

export function frontlineTaskKind(search: string): FrontlineTaskKind | null {
  const value = new URLSearchParams(search).get("kind");
  return value === "worker" || value === "tail_inspection" ? value : null;
}

export function frontlineTaskRequirements(kind: FrontlineTaskKind | null): readonly PageAccessRequirement[] {
  return FRONTLINE_TASK_ENTRIES.find(entry => entry.kind === kind)?.requirements ?? frontlinePageRequirements;
}

const hasDirectEntry = (user: AuthorizedUser, requirements: readonly { requiredRole: string; requiredCapability: string }[]) =>
  requirements.some(({ requiredRole, requiredCapability }) => hasRole(user, requiredRole) && has(user, requiredCapability));

export const hasWarehouseReceiptEntry = (user: AuthorizedUser): boolean => hasDirectEntry(user, receivingPageRequirements);
const hasPackingEntry = (user: AuthorizedUser): boolean =>
  hasReceivingPackingRole(user.businessRoles ?? []) && has(user, "receiving:packing_manage");

export const frontlineTaskEntries = (user: AuthorizedUser) =>
  FRONTLINE_TASK_ENTRIES.filter(entry => hasDirectEntry(user, entry.requirements));

export function mobileFrontlineTaskEntries(user: AuthorizedUser) {
  // Do not replace or displace the existing management module entries.
  return user.isRoot || hasStandardWorkspaceRole(user) ? [] : frontlineTaskEntries(user);
}

export function showMobileReceivingModule(user: AuthorizedUser): boolean {
  // Keep the management/read workspace's existing board entry. For accounts
  // limited to frontline roles, show the same module only for their existing work.
  return user.isRoot === true
    || user.businessRoles?.some(role => role !== "warehouse_supervisor" && !FRONTLINE_ROLES.has(role)) === true
    || hasWarehouseReceiptEntry(user) || hasPackingEntry(user);
}

export function frontlineLandingTarget(user: AuthorizedUser): string | null {
  const targets = [
    ...(hasWarehouseReceiptEntry(user) ? ["ui/receiving"] : []),
    ...frontlineTaskEntries(user).map(entry => entry.href),
  ];
  if (targets.length === 1) return targets[0] ?? null;
  if (targets.length > 1) return "ui/frontline";
  return null;
}

export function landingTarget(user: AuthorizedUser): string | null {
  if (user.isRoot === true) return "ui/my-tasks";
  if (hasStandardWorkspaceRole(user) && has(user, "todo:view")) return "ui/my-tasks";

  const frontlineTarget = frontlineLandingTarget(user);
  if (frontlineTarget) return frontlineTarget;

  if (has(user, "todo:view")) return "ui/my-tasks";

  if (hasRole(user, "system_admin") && has(user, "admin:read")) {
    return "ui/admin";
  }

  if (has(user, "dashboard:site:read")) return "ui/supervisor";
  if (hasRole(user, "quality_control") && has(user, "rework:initiate")) {
    return "ui/qc/new";
  }

  if (
    (hasRole(user, "tail_supervisor") && has(user, "process:configure"))
    || (hasRole(user, "ie_reviewer") && has(user, "process:review"))
  ) return "ui/process-configuration";

  if (
    (hasRole(user, "tail_supervisor") && (
      has(user, "work:assign")
      || has(user, "submission:audit")
      || has(user, "quantity:adjust")
    ))
    || (hasRole(user, "worker") && has(user, "work:report"))
    || has(user, "work:report_for_worker")
    || (hasRole(user, "order_merchandiser") && has(user, "quantity:confirm"))
  ) return "ui/work-reporting";

  if (
    has(user, "responsibility:determine")
    || has(user, "responsibility:takeover")
    || has(user, "responsibility:confirm_high_multiplier")
  ) return "ui/responsibility";

  if (has(user, "own_factory:view")) return "ui/own-factory-approvals";
  if (has(user, "external_responsibility:view")) return "ui/external-responsibilities";
  if (canAccessFinance(user)) return "ui/finance";
  if (has(user, "master_data:manage")) return "ui/master-data";
  if (has(user, "report:view")) return "ui/reports";
  if (hasPackingEntry(user)) return "ui/orders";

  return null;
}

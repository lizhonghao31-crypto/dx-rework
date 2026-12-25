import { FINANCE_WAGE_ROLES, hasFinanceWageRole } from "@dx-rework/contracts/finance-access";
import type { AuthorizedUser } from "./auth.js";

export const financePageRequirements = FINANCE_WAGE_ROLES.map(requiredRole => ({ requiredRole, requiredCapability: "wage:view" }));

export function canAccessFinance(user: AuthorizedUser): boolean {
  return user.isRoot === true || (hasFinanceWageRole(user.businessRoles ?? []) && user.capabilities.includes("wage:view"));
}

export function financeNavigationEntries(user: AuthorizedUser | null) {
  const wages = user && canAccessFinance(user)
    ? [{ name: "工资管理", description: "工资查询、导出与发放标记", href: "/ui/wages" }]
    : [];
  const review = user && (user.isRoot || (user.businessRoles?.includes("finance_director") && user.capabilities.includes("cost_sheet:review")));
  return review ? [{name:"成本核价审核",description:"审核、退回和导出内部核价单",href:"/ui/finance/cost-reviews"},...wages] : wages;
}

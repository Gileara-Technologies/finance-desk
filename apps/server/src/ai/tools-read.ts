// Stage 1 (T0) read-only tools barrel and executor map.
// Aggregates Finance (read-finance.ts), HR (read-hr.ts), and Procurement/Inventory/Projects/Org
// (read-ops.ts). Every tool has tier: "T0", stage: 1, touchesVault: false, whitelisted fields,
// hard row cap (10), totalCount/truncated, and server-formatted currency strings (GHS default).
import type { AgentRuntimeContext } from "./context";
import type { ToolExecutionResult } from "./types";
import {
  FINANCE_READ_TOOLS,
  toolGetBudgetVsActual,
  toolGetClientStatement,
  toolGetPettyCash,
  toolGetTaxSummary,
  toolGetTrialBalance,
  toolListBankLines,
  toolListPayables,
  toolSearchExpenses,
  toolListInvoiceRequests,
  toolSearchInvoices,
  toolSearchQuotes,
} from "./tools/read-finance";
import {
  capRows,
  DEFAULT_ROW_CAP,
  formatMoney,
  formatPesewas,
  MAX_ROW_CAP,
  type CappedResult,
  type ReadToolRunner,
  type Stage1ReadTool,
} from "./tools/read-helpers";
import {
  HR_READ_TOOLS,
  toolGetMyAttendance,
  toolGetMyHrRecord,
  toolGetMyLeave,
  toolGetMyReviews,
  toolGetTeamLeave,
  toolListContractDocStatus,
  toolListMyTimesheets,
  toolListMyTraining,
  toolListOpenRoles,
  toolSearchStaff,
} from "./tools/read-hr";
import {
  OPS_READ_TOOLS,
  toolGetOrgTree,
  toolGetWorkspaceOverview,
  toolListAuditLog,
  toolListFixedAssets,
  toolListFrameworks,
  toolListMyNotifications,
  toolListProjectsAndTeams,
  toolListPurchaseOrders,
  toolListRequisitions,
  toolListRfqsAndQuotes,
  toolListStockMovements,
  toolListStocktakes,
  toolListSuppliers,
  toolListTasks,
  toolSearchInventory,
} from "./tools/read-ops";

/** Complete list of Stage 1 (T0) read-only tool definitions ready to wire into registry.ts. */
export const STAGE1_READ_TOOLS: readonly Stage1ReadTool[] = [
  ...FINANCE_READ_TOOLS,
  ...HR_READ_TOOLS,
  ...OPS_READ_TOOLS,
];

/** Lookup map of every Stage 1 read tool by name. */
export const READ_TOOLS_BY_NAME: Readonly<Record<string, Stage1ReadTool>> = Object.fromEntries(
  STAGE1_READ_TOOLS.map((t) => [t.name, t]),
);

/** Executor map for all Stage 1 read tools (backwards-compatible with registry.ts). */
export const READ_RUNNERS = {
  // Org
  get_workspace_overview: (ctx: AgentRuntimeContext) => toolGetWorkspaceOverview(ctx),
  get_org_tree: toolGetOrgTree,
  list_my_notifications: toolListMyNotifications,
  list_audit_log: toolListAuditLog,
  // Finance
  list_invoice_requests: toolListInvoiceRequests,
  search_invoices: toolSearchInvoices,
  search_quotes: toolSearchQuotes,
  get_client_statement: toolGetClientStatement,
  search_expenses: toolSearchExpenses,
  list_payables: toolListPayables,
  get_petty_cash: toolGetPettyCash,
  get_budget_vs_actual: toolGetBudgetVsActual,
  list_bank_lines: toolListBankLines,
  get_tax_summary: toolGetTaxSummary,
  get_trial_balance: toolGetTrialBalance,
  // HR (strictly non-vault)
  get_my_hr_record: toolGetMyHrRecord,
  get_my_leave: toolGetMyLeave,
  list_my_timesheets: toolListMyTimesheets,
  get_my_attendance: toolGetMyAttendance,
  get_my_reviews: toolGetMyReviews,
  get_team_leave: toolGetTeamLeave,
  search_staff: toolSearchStaff,
  list_open_roles: toolListOpenRoles,
  list_contract_doc_status: toolListContractDocStatus,
  list_my_training: toolListMyTraining,
  // Procurement
  list_requisitions: toolListRequisitions,
  list_rfqs_and_quotes: toolListRfqsAndQuotes,
  list_suppliers: toolListSuppliers,
  list_frameworks: toolListFrameworks,
  list_purchase_orders: toolListPurchaseOrders,
  // Inventory
  search_inventory: toolSearchInventory,
  list_stock_movements: toolListStockMovements,
  list_stocktakes: toolListStocktakes,
  list_fixed_assets: toolListFixedAssets,
  // Projects
  list_tasks: toolListTasks,
  list_projects_and_teams: toolListProjectsAndTeams,
} as const satisfies Record<string, (ctx: AgentRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>>;

export type Stage1ReadToolName = keyof typeof READ_RUNNERS;

export {
  capRows,
  DEFAULT_ROW_CAP,
  FINANCE_READ_TOOLS,
  formatMoney,
  formatPesewas,
  HR_READ_TOOLS,
  MAX_ROW_CAP,
  OPS_READ_TOOLS,
  toolGetWorkspaceOverview,
  toolListTasks,
  toolSearchExpenses,
};
export type { CappedResult, ReadToolRunner, Stage1ReadTool };

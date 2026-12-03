import type { ModuleId } from "@finance-desk/contracts";

export type ModuleKey = "centra" | ModuleId;

/** Centra and its modules: name, colour and mark, the same as the old pages' shell.js. */
export const MODULES: Record<ModuleKey, { title: string; sub: string; accent: string; mark: string; about: string; home: string }> = {
  centra: { title: "Centra", sub: "", accent: "#2198b0", mark: "/brand/centra-mark.svg", about: "The central dashboard", home: "/next/" },
  finance: { title: "Centra Finance", sub: "Finance", accent: "#1f9d68", mark: "/brand/finance-mark.svg", about: "Invoices, expenditure, the books, payroll and tax", home: "/dashboard.html" },
  hr: { title: "Centra HR", sub: "HR", accent: "#d9693e", mark: "/brand/hr-mark.svg", about: "Staff records, leave, reviews and recruitment", home: "/hr.html" },
  procurement: { title: "Centra Procurement", sub: "Procurement", accent: "#6d5ce8", mark: "/brand/procurement-mark.svg", about: "Requisitions to payment, suppliers and contracts", home: "/procurement.html" },
};

/** Where each module stands: live, or the release it opens in. */
export const MODULE_STATE: Record<ModuleId, { live: boolean; opens?: string; now?: string }> = {
  finance: { live: true },
  hr: { live: false, opens: "0.17", now: "The organisation, offices and reporting lines are ready on the Organisation page." },
  procurement: { live: false, opens: "0.18", now: "Purchase orders and suppliers work today inside Centra Finance." },
};

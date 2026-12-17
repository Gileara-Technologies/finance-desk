import type { ModuleId } from "@finance-desk/contracts";

export type ModuleKey = "centra" | ModuleId;

/** Centra and its modules: name, colour and mark. The colour is the theme's own unless module colours are on (styles.css). */
export const MODULES: Record<ModuleKey, { title: string; sub: string; accent: string; mark: string; about: string; home: string }> = {
  centra: { title: "Centra", sub: "", accent: "var(--cx-mod-centra)", mark: "/brand/centra-mark.svg", about: "The central dashboard", home: "/next/" },
  finance: { title: "Centra Finance", sub: "Finance", accent: "var(--cx-mod-finance)", mark: "/brand/finance-mark.svg", about: "Invoices, expenditure, the books, payroll and tax", home: "/next/finance" },
  hr: { title: "Centra HR", sub: "HR", accent: "var(--cx-mod-hr)", mark: "/brand/hr-mark.svg", about: "Staff records, leave, reviews and recruitment", home: "/next/hr" },
  procurement: { title: "Centra Procurement", sub: "Procurement", accent: "var(--cx-mod-procurement)", mark: "/brand/procurement-mark.svg", about: "Requisitions to payment, suppliers and contracts", home: "/next/procurement" },
  inventory: { title: "Centra Inventory", sub: "Inventory", accent: "var(--cx-mod-inventory)", mark: "/brand/inventory-mark.svg", about: "Consumable stock, warehouses, custody and fixed assets", home: "/next/inventory" },
  projects: { title: "Centra Projects", sub: "Projects", accent: "var(--cx-mod-projects)", mark: "/brand/projects-mark.svg", about: "Projects, departments, tasks, roadmaps and team boards", home: "/next/projects" },
};

/** Where each module stands: live, or the release it opens in. */
export const MODULE_STATE: Record<ModuleId, { live: boolean; opens?: string; now?: string }> = {
  finance: { live: true },
  hr: { live: true },
  procurement: { live: true },
  inventory: { live: true },
  projects: { live: true },
};

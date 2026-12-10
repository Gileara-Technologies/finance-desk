// Centra Procurement's routes, on Hono (docs/PROCUREMENT-0.18-PLAN.md). Each request body is
// checked against @finance-desk/contracts.
import { BidInput, DeclareInput, EventInput, FrameworkInput, NewProcSupplier, ProcDecide, ProcPolicy, ProcReceiptInput, ProcScoreInput, RecommendInput, RequisitionInput, SupplierRatingInput, SupplierStatusInput, VettingInput, type ProcHome } from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { Hono, type MiddlewareHandler } from "hono";
import type { Env } from "../env";
import { json } from "../http";
import type { AppEnv } from "../hono";
import { valid } from "../hono";
import { moduleAccessFor, modulesOf } from "../modules";
import type { Tree } from "../units";
import { anyTeam, cedis, policyView, procAccess, procOptions, savePolicy } from "./common";
import { addBid, cancelEvent, closeEvent, createEvent, declare, editEvent, getEvent, listEvents, openEvent, recommend, score } from "./events";
import { decideProcFlow, procApprovals, withdrawProcFlow } from "./flow";
import { addFramework, listFrameworks } from "./frameworks";
import { portalAdminRoutes } from "./portal";
import { createOrderRating, createReceipt, getThreeWayMatch, listOrderRatings, listReceipts, listSupplierRatings, voidReceipt } from "./receipts";
import { getProcurementReminders, quarterlyReport, quarterlyReportCsv } from "./reports";
import { addRequisition, cancelRequisition, editRequisition, getRequisition, listRequisitions, submitRequisition } from "./requisitions";
import { addProcSupplier, confirmBank, listProcSuppliers, saveVetting, setSupplierStatus } from "./suppliers";

function requireProcurementModule(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { env, tree, email, request, access: financeAccess } = c.get("ctx");
    const explicitUnit =
      c.req.query("entityId") ||
      c.req.query("unitId") ||
      c.req.query("entity") ||
      c.req.query("unit") ||
      request.headers.get("X-Unit") ||
      "";
    if (explicitUnit && tree.byId.has(explicitUnit)) {
      const mods = await modulesOf(env, tree, explicitUnit);
      if (!mods.procurement) {
        throw new InvoiceError("Centra Procurement is switched off for this company", 403);
      }
      await next();
      return;
    }
    const modAccess = await moduleAccessFor(env, tree, email, "procurement");
    const unitIds = modAccess.size ? [...modAccess.keys()] : [...financeAccess.keys()];
    if (unitIds.length > 0) {
      const legalIds = [...new Set(unitIds.filter((id) => tree.byId.has(id)).map((id) => tree.legalUnit(id).id))];
      let anyEnabled = false;
      for (const id of legalIds) {
        const mods = await modulesOf(env, tree, id);
        if (mods.procurement) {
          anyEnabled = true;
          break;
        }
      }
      if (!anyEnabled) {
        throw new InvoiceError("Centra Procurement is switched off for your companies", 403);
      }
    }
    await next();
  };
}

export const procurement = new Hono<AppEnv>();

procurement.use("*", requireProcurementModule());

async function home(env: Env, tree: Tree, email: string): Promise<ProcHome> {
  const access = await procAccess(env, tree, email);
  const team = anyTeam(access);
  const [reqs, events, approvals, frameworks] = await Promise.all([listRequisitions(env, tree, email), listEvents(env, tree, email), procApprovals(env, tree, email), listFrameworks(env, tree, email)]);
  const mine = reqs.requisitions.filter((r) => r.requestedBy.toLowerCase() === email.toLowerCase());
  let suppliersToVet = 0;
  let expiring = 0;
  const alerts: ProcHome["alerts"] = [];
  if (team) {
    const legal = [...new Set([...access.entries()].filter(([, r]) => r === "admin").map(([id]) => tree.legalUnit(id).id))];
    for (const id of legal) {
      const list = await listProcSuppliers(env, tree, email, id);
      suppliersToVet += list.suppliers.filter((s) => s.status === "prospective").length;
      for (const s of list.suppliers.filter((x) => x.status === "approved" && x.expiring.length)) {
        expiring += 1;
        if (alerts.length < 8) alerts.push({ text: `${s.name}: ${s.expiring.map((e) => `${e.check.replace("_", " ")} ${e.lapsed ? "expired" : "expires"} ${e.expiresOn}`).join(", ")}`, link: "/procurement/suppliers" });
      }
    }
    for (const f of frameworks.frameworks.filter((x) => x.warnings.length && x.status === "active")) if (alerts.length < 12) alerts.push({ text: `${f.number} ${f.title}: ${f.warnings.join("; ")}`, link: "/procurement/frameworks" });
  }
  const year = isoToday().slice(0, 4);
  const awarded = events.events.filter((e) => e.status === "awarded" && e.updatedAt.startsWith(year));
  const sum = (list: typeof awarded, f: (e: (typeof awarded)[number]) => string | null) => list.reduce((s, e) => s + Math.round(Number(f(e) || 0) * 100), 0);
  const total = sum(awarded, (e) => e.recommendation?.amount ?? e.estimate);
  // Award amounts: from the recommendation, or for a call-off its value (kept as the estimate).
  const direct = sum(awarded.filter((e) => e.method === "direct" || e.recommendation?.direct), (e) => e.recommendation?.amount ?? e.estimate);
  const competed = awarded.filter((e) => e.recommendation && e.estimate && !e.recommendation.direct);
  const savings = competed.reduce((s, e) => s + Math.round(Number(e.estimate) * 100) - Math.round(Number(e.recommendation!.amount) * 100), 0);
  return {
    team,
    counts: {
      myOpen: mine.filter((r) => ["draft", "pending", "approved", "sourcing"].includes(r.status)).length,
      toApprove: approvals.waiting.length,
      withProcurement: team ? reqs.requisitions.filter((r) => r.status === "approved" && r.method !== "petty").length : 0,
      openEvents: events.events.filter((e) => e.status === "open").length,
      evaluating: events.events.filter((e) => e.status === "evaluation" || e.status === "pending").length,
      suppliersToVet,
      expiring,
    },
    spend: { year, awarded: cedis(total), direct: cedis(direct), directShare: total ? Math.round((direct / total) * 100) : 0, savings: cedis(Math.max(0, savings)) },
    alerts,
  };
}

procurement.get("/options", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await procOptions(env, tree, email));
});
procurement.get("/home", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await home(env, tree, email));
});

// ---- policy ----
procurement.get("/policy", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await policyView(env, tree, email, c.req.query("entityId") || ""));
});
procurement.put("/policy/:entityId", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await savePolicy(env, tree, email, c.req.param("entityId"), await valid(request, ProcPolicy)));
});

// ---- requisitions ----
procurement.get("/requisitions", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listRequisitions(env, tree, email));
});
procurement.post("/requisitions", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await addRequisition(env, tree, email, await valid(request, RequisitionInput)), 201);
});
procurement.get("/requisitions/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await getRequisition(env, tree, email, c.req.param("id")));
});
procurement.put("/requisitions/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await editRequisition(env, tree, email, c.req.param("id"), await valid(request, RequisitionInput)));
});
procurement.post("/requisitions/:id/submit", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await submitRequisition(env, tree, email, c.req.param("id")));
});
procurement.post("/requisitions/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await cancelRequisition(env, tree, email, c.req.param("id")));
});

// ---- approvals ----
procurement.get("/approvals", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await procApprovals(env, tree, email));
});
procurement.post("/approvals/:id/decide", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const input = await valid(request, ProcDecide);
  return json(await decideProcFlow(env, tree, email, c.req.param("id"), { decision: input.decision, note: input.note ?? "" }));
});
procurement.post("/approvals/:id/withdraw", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await withdrawProcFlow(env, tree, email, c.req.param("id")));
});

// ---- suppliers ----
procurement.get("/suppliers", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listProcSuppliers(env, tree, email, c.req.query("entityId") || ""));
});
procurement.post("/suppliers", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await addProcSupplier(env, tree, email, await valid(request, NewProcSupplier)), 201);
});
procurement.put("/suppliers/:id/vetting", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await saveVetting(env, tree, email, c.req.param("id"), await valid(request, VettingInput)));
});
procurement.post("/suppliers/:id/status", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await setSupplierStatus(env, tree, email, c.req.param("id"), await valid(request, SupplierStatusInput)));
});
procurement.post("/suppliers/:id/confirm-bank", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await confirmBank(env, tree, email, c.req.param("id")));
});

// ---- sourcing events ----
procurement.get("/events", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listEvents(env, tree, email));
});
procurement.post("/events", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await createEvent(env, tree, email, await valid(request, EventInput)), 201);
});
procurement.get("/events/:id", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await getEvent(env, tree, email, c.req.param("id")));
});
procurement.put("/events/:id", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await editEvent(env, tree, email, c.req.param("id"), await valid(request, EventInput)));
});
procurement.post("/events/:id/open", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await openEvent(env, tree, email, c.req.param("id")));
});
procurement.post("/events/:id/bids", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await addBid(env, tree, email, c.req.param("id"), await valid(request, BidInput)));
});
procurement.post("/events/:id/close", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await closeEvent(env, tree, email, c.req.param("id")));
});
procurement.post("/events/:id/declare", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await declare(env, tree, email, c.req.param("id"), await valid(request, DeclareInput)));
});
procurement.post("/events/:id/score", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await score(env, tree, email, c.req.param("id"), await valid(request, ProcScoreInput)));
});
procurement.post("/events/:id/recommend", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await recommend(env, tree, email, c.req.param("id"), await valid(request, RecommendInput)));
});
procurement.post("/events/:id/cancel", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await cancelEvent(env, tree, email, c.req.param("id")));
});

// ---- frameworks ----
procurement.get("/frameworks", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listFrameworks(env, tree, email));
});
procurement.post("/frameworks", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await addFramework(env, tree, email, await valid(request, FrameworkInput)), 201);
});

// ---- Step 2: PO receipts, service completion certificates, three-way match, supplier ratings ----
procurement.get("/orders/:id/receipts", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listReceipts(env, tree, email, c.req.param("id")));
});
procurement.post("/orders/:id/receipts", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await createReceipt(env, tree, email, c.req.param("id"), await valid(request, ProcReceiptInput)), 201);
});
procurement.post("/receipts/:id/void", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await voidReceipt(env, tree, email, c.req.param("id")));
});
procurement.get("/orders/:id/three-way-match", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await getThreeWayMatch(env, tree, email, c.req.param("id"), c.req.query("invoiceAmount") || undefined));
});
procurement.get("/orders/:id/ratings", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listOrderRatings(env, tree, email, c.req.param("id")));
});
procurement.post("/orders/:id/ratings", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  return json(await createOrderRating(env, tree, email, c.req.param("id"), await valid(request, SupplierRatingInput)), 201);
});
procurement.get("/suppliers/:id/ratings", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await listSupplierRatings(env, tree, email, c.req.param("id")));
});

// ---- Step 3: quarterly report, CSV export, reminders ----
procurement.get("/reports/quarterly", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(
    await quarterlyReport(env, tree, email, {
      entityId: c.req.query("entityId") || undefined,
      quarter: c.req.query("quarter") || undefined,
      from: c.req.query("from") || undefined,
      to: c.req.query("to") || undefined,
    }),
  );
});
procurement.get("/reports/quarterly.csv", async (c) => {
  const { env, tree, email } = c.get("ctx");
  const report = await quarterlyReport(env, tree, email, {
    entityId: c.req.query("entityId") || undefined,
    quarter: c.req.query("quarter") || undefined,
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined,
  });
  const csv = quarterlyReportCsv(report);
  const safeName = report.quarter.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="procurement-report-${safeName}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});
procurement.get("/reminders", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await getProcurementReminders(env, tree, email, c.req.query("entityId") || undefined, { dryRun: true }));
});
procurement.post("/reminders/run", async (c) => {
  const { env, tree, email } = c.get("ctx");
  return json(await getProcurementReminders(env, tree, email, c.req.query("entityId") || undefined, { dryRun: false }));
});

// ---- Step 4: supplier portal admin routes ----
procurement.route("/", portalAdminRoutes);

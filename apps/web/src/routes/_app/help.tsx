import { createFileRoute } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Card, CardBody } from "@/components/ui/card";
import { atLeast, canSee, type FinancePage } from "@/lib/access";
import { HELP_DOCS, type HelpDoc } from "@/lib/help-docs";
import { pageLink } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/help")({
  component: Help,
  validateSearch: (s: Record<string, unknown>) => ({ topic: typeof s.topic === "string" ? s.topic : undefined }),
});

/** Where each guide's "Go to" button leads inside the new React app. */
const PAGE_HREF: Partial<Record<FinancePage, string>> = {
  home: "/next/finance",
  tracker: "/next/finance/tracker",
  insights: "/next/finance/insights",
  group: "/next/finance/group",
  request: "/next/finance/request",
  quotes: "/next/finance/quotes",
  invoices: "/next/finance/invoices",
  orders: "/next/procurement/orders",
  expenditure: "/next/finance/expenditure",
  budget: "/next/finance/budget",
  statements: "/next/finance/statements",
  suppliers: "/next/finance/payables",
  bank: "/next/finance/bank",
  online: "/next/finance/online",
  petty: "/next/finance/petty",
  payroll: "/next/finance/payroll",
  tax: "/next/finance/tax",
  books: "/next/finance/books",
  settings: "/next/finance/settings",
  people: "/next/people",
  profile: "/next/profile",
  org: "/next/hr/organogram",
  changes: "/next/changes",
  help: "/next/help",
};
const hrefFor = (page: FinancePage) => pageLink(PAGE_HREF[page] ?? `/next/finance/${page}`);

type ExtendedHelpDoc = HelpDoc & { customHref?: string; customLabel?: string };

const PROJECTS_HELP_DOC: ExtendedHelpDoc = {
  id: "projects",
  page: null,
  title: "Centra Projects (tasks, boards & roadmaps)",
  who: "Everyone with Centra Projects access",
  customHref: "/next/projects",
  customLabel: "Centra Projects",
  body: [
    [
      "p",
      "Centra Projects coordinates individual, department, and cross-department work across the group. Start at My Tasks to review your queue, upcoming due dates, and workspace KPIs.",
    ],
    [
      "steps",
      [
        "Tasks & visibility: create individual, department, or cross-department tasks with priorities (P0–P3), dates, labels, and Public, Department, or Private visibility.",
        "Line-management assignment: assign work to yourself, your operational direct/indirect reports, or functional supervisees configured on your organisation's reporting lines.",
        "Custom department workflows: each team on Teams can configure its own ordered workflow stages while keeping Completed as the final stage.",
        "Kanban board & Roadmap: use Board to move tasks across workflow stages by team, and Roadmap to track project timelines, sequencing, and due-date conflicts.",
        "Attachments & activity: attach supporting files directly on any task detail page; comments, status changes, and assignment updates are recorded in an immutable activity timeline.",
        "Notifications, Archive & Feedback: follow task assignments in Projects Notifications, review completed (archived after 36 hours) and cancelled tasks in Archive, and share bugs or ideas via Feedback.",
      ],
    ],
  ],
};

const scrollTo = (id: string, behavior: ScrollBehavior = "smooth") => document.getElementById(`help-${id}`)?.scrollIntoView({ behavior, block: "start" });

/** How to use Centra: only the guides for the pages this person's role includes where they are working. */
function Help() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const { topic } = Route.useSearch();
  const [q, setQ] = useState("");
  const finance = atLeast(unit, "finance");
  const mine = useMemo<ExtendedHelpDoc[]>(
    () => [...HELP_DOCS.filter((d) => !d.page || canSee(d.page, me, unit)), PROJECTS_HELP_DOC],
    [me, unit],
  );
  const needle = q.trim().toLowerCase();
  const shown = needle ? mine.filter((d) => JSON.stringify([d.title, d.body]).toLowerCase().includes(needle)) : mine;

  // A link to one guide (?topic=petty) opens at it.
  useEffect(() => {
    if (topic && me) setTimeout(() => scrollTo(topic, "instant"), 100);
  }, [topic, me]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium text-muted">Help</p>
      <h1 className="text-2xl font-semibold">How to use Centra</h1>
      <p className="mt-1 text-sm text-muted">
        Guides for what you do in Centra as {unit?.role ?? "a user"} on {unit?.name ?? "this unit"}: {mine.length} topics.
      </p>
      <label className="relative mt-4 block max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <span className="sr-only">Search the guides</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the guides"
          className="h-10 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm outline-none focus:border-accent"
        />
      </label>

      <div className="mt-6 grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Topics" className="md:sticky md:top-6 md:max-h-[calc(100vh-7rem)] md:self-start md:overflow-y-auto">
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface md:gap-0.5 md:divide-y-0 md:overflow-visible md:rounded-none md:border-0 md:bg-transparent">
            {shown.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => scrollTo(d.id)} className="w-full px-3 py-2.5 text-left text-sm text-muted hover:bg-surface-2 hover:text-text md:rounded-md md:px-2 md:py-1">
                  {d.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <Card className="divide-y divide-border self-start">
          {shown.length === 0 && <p className="px-5 py-4 text-sm text-muted md:px-6">Nothing matches. Try another word.</p>}
          {shown.map((d) => (
            <Guide key={d.id} doc={d} finance={finance} />
          ))}
        </Card>
      </div>
    </div>
  );
}

function Guide({ doc, finance }: { doc: ExtendedHelpDoc; finance: boolean }) {
  return (
    <section id={`help-${doc.id}`} className="scroll-mt-6">
      <CardBody className="grid gap-3">
        <div>
          <h2 className="text-lg font-semibold">{doc.title}</h2>
          <p className="text-xs text-muted">For: {doc.who}</p>
        </div>
        {doc.body.map((block, n) => {
          if (block[0] === "p") return <p key={n} className="text-sm">{block[1]}</p>;
          if (block[0] === "finance")
            return finance ? (
              <p key={n} className="rounded-md border border-accent/30 bg-surface-2 px-3 py-2 text-sm">
                {block[1]}
              </p>
            ) : null;
          return (
            <ol key={n} className="list-decimal space-y-1 pl-5 text-sm">
              {block[1].map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          );
        })}
        {(doc.customHref || (doc.page && doc.page !== "home")) && (
          <div>
            <a
              href={doc.customHref ? pageLink(doc.customHref) : hrefFor(doc.page!)}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm hover:bg-surface-2"
            >
              Go to {doc.customLabel ?? doc.title.split(" (")[0]}
            </a>
          </div>
        )}
      </CardBody>
    </section>
  );
}

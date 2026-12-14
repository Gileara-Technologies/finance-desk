import type { PettyAccount, PettyBox, PettyEntryKind } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Coins, Download, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, InspectorRail, InspectorRow, InspectorSection, MetricTile, PageBody, PageHeader, PageShell, SplitCanvas, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { api } from "@/lib/api";
import { exportCsv } from "@/lib/export";
import { cedis, day } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/petty")({ component: PettyCashPage });

const gh = (v: string | number | null | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayAccra = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

type PettyEntry = PettyBox["entries"][number];

/** Petty cash on the imprest system: fixed-float boxes, small payments with receipts, top-ups and cash counts. */
function PettyCashPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [boxModal, setBoxModal] = useState<{ open: boolean; editing: PettyBox | null }>({ open: false, editing: null });
  const [entryModal, setEntryModal] = useState<PettyEntryKind | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["petty", unit?.id],
    queryFn: () => api("GET /api/petty", { unit: unit?.id }),
    enabled: Boolean(unit),
  });

  const boxes = data?.boxes ?? [];
  const current = useMemo(() => boxes.find((b) => b.id === selectedId) ?? boxes[0] ?? null, [boxes, selectedId]);

  useEffect(() => {
    if (current && current.id !== selectedId) setSelectedId(current.id);
  }, [current, selectedId]);

  const accountNames = useMemo(() => new Map((data?.accounts ?? []).map((a) => [a.code, a.name])), [data?.accounts]);

  const entryColumns = useMemo<DataGridColumn<PettyEntry>[]>(
    () => [
      {
        key: "date",
        header: "Date",
        minWidth: 105,
        sortable: true,
        sortValue: (e) => e.date,
        render: (e) => <span className="whitespace-nowrap tabular-nums">{e.date}</span>,
      },
      {
        key: "what",
        header: "What",
        minWidth: 230,
        render: (e) => {
          const varianceNum = e.variance ? Number(e.variance) : 0;
          const hasVariance = e.kind === "count" && varianceNum !== 0;
          const what =
            e.kind === "count"
              ? `${e.description}: counted ${gh(e.amount)}${hasVariance ? `, ${varianceNum < 0 ? "short" : "over"} by ${gh(Math.abs(varianceNum))}` : ", agrees"}`
              : e.description;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <span>{what}</span>
              {e.kind === "count" &&
                (hasVariance ? (
                  <Badge tone="warn">
                    {varianceNum < 0 ? "Short" : "Over"} GHS {gh(Math.abs(varianceNum))}
                  </Badge>
                ) : (
                  <Badge tone="ok">Agrees</Badge>
                ))}
            </div>
          );
        },
      },
      {
        key: "account",
        header: "Account",
        minWidth: 150,
        render: (e) => <span className="text-xs text-muted">{e.account ? `${e.account} ${accountNames.get(e.account) || ""}` : ""}</span>,
      },
      {
        key: "reference",
        header: "Receipt",
        minWidth: 110,
        render: (e) => <span className="whitespace-nowrap font-mono text-xs">{e.reference}</span>,
      },
      {
        key: "in",
        header: "In",
        align: "right",
        minWidth: 95,
        render: (e) => <span className="whitespace-nowrap tabular-nums text-success">{e.kind === "topup" ? gh(e.amount) : ""}</span>,
      },
      {
        key: "out",
        header: "Out",
        align: "right",
        minWidth: 95,
        render: (e) => <span className="whitespace-nowrap tabular-nums">{e.kind === "spend" ? gh(e.amount) : ""}</span>,
      },
      {
        key: "by",
        header: "By",
        minWidth: 120,
        render: (e) => <span className="text-xs text-muted">{e.recordedBy}</span>,
      },
    ],
    [accountNames],
  );

  const handleExport = async () => {
    if (!current) {
      toast("Choose a box first.", "warn");
      return;
    }
    try {
      const msg = await exportCsv(
        `Petty-cash-${current.name}`,
        ["Date", "Kind", "What", "Account", "Receipt", "Amount (GHS)", "Difference (GHS)", "Recorded by"],
        current.entries.map((e) => [e.date, e.kind, e.description, e.account, e.reference, Number(e.amount), e.variance ? Number(e.variance) : "", e.recordedBy]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  return (
    <PageShell>
      <PageHeader
        icon={<Coins />}
        title="Petty cash"
        badge={data?.company ? <Badge tone="neutral">{data.company}</Badge> : undefined}
        subtitle="Fixed-float imprest boxes kept by custodians. Record small payments with receipts; finance tops up and counts cash."
        actions={
          <>
            {current && (
              <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
                <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
              </Button>
            )}
            {data?.finance && (
              <Button size="sm" onClick={() => setBoxModal({ open: true, editing: null })}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> New box
              </Button>
            )}
          </>
        }
        tabs={
          boxes.length > 0 ? (
            <SectionTabs label="Petty cash boxes" items={boxes.map((b) => ({ id: b.id, label: `${b.name}${b.active ? "" : " (closed)"}` }))} value={current?.id ?? ""} onChange={setSelectedId} />
          ) : undefined
        }
      />

      <PageBody flush>
        {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(error as Error).message}</p>}
        {isLoading && <p className="px-5 py-6 text-sm text-muted md:px-6">Loading…</p>}

        {data && !boxes.length && (
          <div className="px-5 py-12 md:px-6">
            <EmptyState
              icon={<Coins />}
              title="No petty cash boxes yet"
              description={data.finance ? "Create a fixed-float box for a custodian to start tracking small cash payments." : "You do not keep a petty cash box."}
              action={
                data.finance ? (
                  <Button size="sm" onClick={() => setBoxModal({ open: true, editing: null })}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> New box
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}

        {data && current && (
          <SplitCanvas
            rail={
              <InspectorRail>
                <InspectorSection
                  title="Custodian & float"
                  action={
                    data.finance ? (
                      <Button size="sm" variant="ghost" onClick={() => setBoxModal({ open: true, editing: current })}>
                        Edit
                      </Button>
                    ) : undefined
                  }
                >
                  <div className="divide-y divide-border/60">
                    <InspectorRow label="Box" value={current.name} />
                    <InspectorRow label="Custodian" value={current.custodianName} />
                    <InspectorRow
                      label="Status"
                      value={<Badge tone={current.active ? "ok" : "neutral"}>{current.active ? "Active" : "Closed"}</Badge>}
                    />
                    <InspectorRow label="Fixed float" value={<span className="tabular-nums">{cedis(current.float)}</span>} />
                    <InspectorRow label="Book balance" value={<span className="font-semibold tabular-nums">{cedis(current.balance)}</span>} />
                    <InspectorRow label="Top-up due" value={<span className="tabular-nums">{cedis(current.topUpDue)}</span>} />
                    <InspectorRow label="Last counted" value={current.lastCountOn ? day(current.lastCountOn) : "Not counted yet"} />
                  </div>
                </InspectorSection>

                <InspectorSection title="Box actions">
                  <div className="grid gap-2">
                    {current.active && current.canSpend && (
                      <Button size="sm" className="w-full justify-center" onClick={() => setEntryModal("spend")}>
                        Record a payment
                      </Button>
                    )}
                    {current.active && data.finance && (
                      <>
                        <Button size="sm" variant="secondary" className="w-full justify-center" onClick={() => setEntryModal("topup")}>
                          Top up to float
                        </Button>
                        <Button size="sm" variant="secondary" className="w-full justify-center" onClick={() => setEntryModal("count")}>
                          Count the cash
                        </Button>
                      </>
                    )}
                  </div>
                </InspectorSection>
              </InspectorRail>
            }
          >
            <StatStrip aria-label="Box figures" cols={3}>
              <MetricTile label="In the box (books)" value={cedis(current.balance)} hint={current.lastCountOn ? `Last counted ${day(current.lastCountOn)}` : "Not counted yet"} tone="accent" />
              <MetricTile
                label="Float"
                value={cedis(current.float)}
                hint={`Kept by ${current.custodianName}`}
                badge={!current.active ? <Badge tone="neutral">Closed</Badge> : undefined}
              />
              <MetricTile label="Top-up due" value={cedis(current.topUpDue)} hint="Spent since last top-up" tone={Number(current.topUpDue) > 0 ? "warn" : "ok"} />
            </StatStrip>

            <FilterBar
              actions={
                <>
                  {current.active && current.canSpend && (
                    <Button size="sm" onClick={() => setEntryModal("spend")}>
                      Record payment
                    </Button>
                  )}
                  {current.active && data.finance && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setEntryModal("topup")}>
                        Top up
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEntryModal("count")}>
                        Count cash
                      </Button>
                    </>
                  )}
                </>
              }
            >
              <span className="text-xs font-medium text-muted">
                Entries · Latest {current.entries.length} for {current.name}
              </span>
            </FilterBar>

            <DataGrid
              id="petty-entries"
              flush
              columns={entryColumns}
              rows={current.entries}
              rowKey={(e) => e.id}
              rowClassName={(e) => (e.kind === "count" && e.variance && Number(e.variance) !== 0 ? "bg-warn-bg/35" : "")}
              empty={<EmptyState compact title="No entries yet" description="Top the box up to its float first." />}
            />
          </SplitCanvas>
        )}

        {boxModal.open && (
          <BoxDialog
            editing={boxModal.editing}
            unitId={unit?.id}
            onClose={() => setBoxModal({ open: false, editing: null })}
            onSaved={(id) => {
              setSelectedId(id);
              setBoxModal({ open: false, editing: null });
              void qc.invalidateQueries({ queryKey: ["petty", unit?.id] });
            }}
          />
        )}

        {entryModal && current && (
          <EntryDialog
            kind={entryModal}
            box={current}
            accounts={data?.accounts ?? []}
            unitId={unit?.id}
            onClose={() => setEntryModal(null)}
            onSaved={() => {
              setEntryModal(null);
              void qc.invalidateQueries({ queryKey: ["petty", unit?.id] });
            }}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function BoxDialog({ editing, unitId, onClose, onSaved }: { editing: PettyBox | null; unitId: string | undefined; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(editing?.name ?? "");
  const [custodian, setCustodian] = useState(editing?.custodian ?? "");
  const [floatAmt, setFloatAmt] = useState(editing?.float ?? "");
  const [active, setActive] = useState(editing ? editing.active : true);
  const [formError, setFormError] = useState("");

  const { data: colleagues } = useQuery({
    queryKey: ["colleagues"],
    queryFn: () => api("GET /api/colleagues"),
    staleTime: 60_000,
  });

  const people = colleagues?.people ?? [];

  useEffect(() => {
    if (!custodian && people.length > 0) setCustodian(people[0]!.email);
  }, [custodian, people]);

  const mutation = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), custodian, float: floatAmt, ...(editing ? { active } : {}) };
      return editing ? api("PUT /api/petty/:id", { params: { id: editing.id }, body, unit: unitId }) : api("POST /api/petty", { body, unit: unitId });
    },
    onSuccess: (done) => {
      toast(editing ? "Box updated." : "Petty cash box created.");
      onSaved(done.id);
    },
    onError: (e: Error) => setFormError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    mutation.mutate();
  };

  const hasCurrentCustodian = !editing || people.some((p) => p.email.toLowerCase() === editing.custodian.toLowerCase());

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !mutation.isPending && onClose()}
      title={editing ? `Edit ${editing.name}` : "New petty cash box"}
      description="The custodian keeps the cash and records each payment. The float is what the box is topped back up to."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="petty-box-form" loading={mutation.isPending}>
            {editing ? "Save changes" : "Create box"}
          </Button>
        </>
      }
    >
      <form id="petty-box-form" onSubmit={submit} className="grid gap-4">
        <Field label="Name" htmlFor="pc-name">
          <Input id="pc-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="e.g. Front office" autoFocus />
        </Field>
        <Field label="Custodian" htmlFor="pc-custodian">
          <Select id="pc-custodian" value={custodian} onChange={(e) => setCustodian(e.target.value)} required>
            {!hasCurrentCustodian && editing && (
              <option value={editing.custodian}>
                {editing.custodianName} ({editing.custodian})
              </option>
            )}
            {people.map((p) => (
              <option key={p.email} value={p.email}>
                {p.name ? `${p.name} (${p.email})` : p.email}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Float (GHS)" htmlFor="pc-float">
          <Input id="pc-float" value={floatAmt} onChange={(e) => setFloatAmt(e.target.value)} required inputMode="decimal" />
        </Field>
        {editing && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-border-strong" />
            Box in use
          </label>
        )}
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function EntryDialog({
  kind,
  box,
  accounts,
  unitId,
  onClose,
  onSaved,
}: {
  kind: PettyEntryKind;
  box: PettyBox;
  accounts: PettyAccount[];
  unitId: string | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState(kind === "topup" ? box.topUpDue : "");
  const [account, setAccount] = useState(() => (accounts.some((a) => a.code === "5400") ? "5400" : accounts[0]?.code ?? "5400"));
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(todayAccra);
  const [formError, setFormError] = useState("");

  const meta =
    kind === "spend"
      ? { title: "Record a petty cash payment", lead: `The box holds ${cedis(box.balance)}. Keep the receipt with the box.`, accept: "Record payment" }
      : kind === "topup"
        ? { title: "Top up from the bank", lead: `Bringing it back to the float takes ${cedis(box.topUpDue)}.`, accept: "Top up" }
        : { title: "Count the cash in the box", lead: `The books say ${cedis(box.balance)}. Count the notes and coins and enter what is there.`, accept: "Save the count" };

  const countDiff = useMemo(() => {
    if (kind !== "count" || amount.trim() === "") return null;
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return parsed - Number(box.balance);
  }, [kind, amount, box.balance]);

  const mutation = useMutation({
    mutationFn: () =>
      api("POST /api/petty/:id/entries", {
        params: { id: box.id },
        body: {
          kind,
          amount,
          date,
          ...(kind !== "topup" && description.trim() ? { description: description.trim() } : {}),
          ...(kind !== "count" && reference.trim() ? { reference: reference.trim() } : {}),
          ...(kind === "spend" ? { account } : {}),
        },
        unit: unitId,
      }),
    onSuccess: (done) => {
      const v = done.variance ? Number(done.variance) : 0;
      toast(
        kind === "count" && v !== 0
          ? `Counted. The box was ${v < 0 ? "short" : "over"} by ${cedis(Math.abs(v))}; that is now in the books.`
          : `Saved. The box holds ${cedis(done.balance)}.`,
      );
      onSaved();
    },
    onError: (e: Error) => setFormError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    mutation.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !mutation.isPending && onClose()}
      title={meta.title}
      description={meta.lead}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="petty-entry-form" loading={mutation.isPending}>
            {meta.accept}
          </Button>
        </>
      }
    >
      <form id="petty-entry-form" onSubmit={submit} className="grid gap-4">
        {kind === "spend" && (
          <Field label="What for" htmlFor="pe-desc">
            <Input id="pe-desc" value={description} onChange={(e) => setDescription(e.target.value)} required maxLength={200} placeholder="e.g. Drinking water for the office" autoFocus />
          </Field>
        )}
        <Field
          label={kind === "count" ? "Cash counted (GHS)" : "Amount (GHS)"}
          htmlFor="pe-amount"
          hint={
            countDiff !== null
              ? Math.abs(countDiff) < 0.005
                ? "Agrees with the books."
                : `${countDiff < 0 ? "Short" : "Over"} by ${cedis(Math.abs(countDiff))} — this difference will be posted straight away.`
              : undefined
          }
        >
          <Input id="pe-amount" value={amount} onChange={(e) => setAmount(e.target.value)} required inputMode="decimal" autoFocus={kind !== "spend"} />
        </Field>
        {kind === "spend" && (
          <Field label="Expense account" htmlFor="pe-account">
            <Select id="pe-account" value={account} onChange={(e) => setAccount(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} {a.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {kind !== "count" && (
          <Field label={kind === "spend" ? "Receipt number" : "Cheque or transfer reference"} htmlFor="pe-ref">
            <Input id="pe-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />
          </Field>
        )}
        {kind === "count" && (
          <Field label="Note (optional)" htmlFor="pe-note">
            <Input id="pe-note" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="e.g. counted with the custodian" />
          </Field>
        )}
        <Field label="Date" htmlFor="pe-date">
          <Input id="pe-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}
      </form>
    </Dialog>
  );
}

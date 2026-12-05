import type { PettyAccount, PettyBox, PettyEntryKind } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { cedis, day } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/petty")({ component: PettyCashPage });

const gh = (v: string | number | null | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayAccra = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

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
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{data ? `Petty cash · ${data.company}` : "Petty cash"}</p>
      <h1 className="text-2xl font-semibold">Petty cash</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Each box is kept at a fixed float by its custodian. Record every small payment with its receipt number; finance tops the box back up to the float and counts it. A count that does not match is posted straight away, so the books match the box.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {boxes.length > 0 && (
          <div role="tablist" aria-label="Petty cash boxes" className="inline-flex flex-wrap gap-1 rounded-md border border-border bg-surface p-0.5">
            {boxes.map((b) => (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={current?.id === b.id}
                onClick={() => setSelectedId(b.id)}
                className={cn("rounded px-3 py-1.5 text-sm transition-colors", current?.id === b.id ? "bg-primary text-white" : "text-muted hover:text-text")}
              >
                {b.name}
                {!b.active && " (closed)"}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1" />
        {current && (
          <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
        )}
        {data?.finance && (
          <Button size="sm" onClick={() => setBoxModal({ open: true, editing: null })}>
            <Plus className="h-4 w-4" aria-hidden /> New box
          </Button>
        )}
      </div>

      {error && <p className="mt-6 text-sm text-danger">{(error as Error).message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {data && !boxes.length && (
        <Card className="mt-6">
          <CardBody>
            <p className="text-sm text-muted">{data.finance ? "No petty cash boxes yet. Press New box." : "You do not keep a petty cash box."}</p>
          </CardBody>
        </Card>
      )}

      {data && current && (
        <>
          <section aria-label="Box figures" className="mt-6 grid gap-4 sm:grid-cols-3">
            <Kpi label="In the box (books)" value={cedis(current.balance)} detail={current.lastCountOn ? `Last counted ${day(current.lastCountOn)}` : "Not counted yet"} />
            <Kpi
              label="Float"
              value={cedis(current.float)}
              detail={`Kept by ${current.custodianName}`}
              badge={!current.active ? <Badge tone="neutral">Closed</Badge> : undefined}
            />
            <Kpi label="Top-up due" value={cedis(current.topUpDue)} detail="What was spent since the last top-up" />
          </section>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {current.active && current.canSpend && <Button onClick={() => setEntryModal("spend")}>Record a payment</Button>}
            {current.active && data.finance && (
              <>
                <Button variant="secondary" onClick={() => setEntryModal("topup")}>
                  Top up
                </Button>
                <Button variant="secondary" onClick={() => setEntryModal("count")}>
                  Count the cash
                </Button>
              </>
            )}
            {data.finance && (
              <Button variant="secondary" onClick={() => setBoxModal({ open: true, editing: current })}>
                Change
              </Button>
            )}
          </div>

          <Card className="mt-6">
            <CardHeader>
              <h2 className="font-semibold">Entries</h2>
              <span className="text-xs text-muted">Latest {current.entries.length}</span>
            </CardHeader>
            <CardBody className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium">What</th>
                      <th className="px-4 py-2.5 font-medium">Account</th>
                      <th className="px-4 py-2.5 font-medium">Receipt</th>
                      <th className="px-4 py-2.5 text-right font-medium">In</th>
                      <th className="px-4 py-2.5 text-right font-medium">Out</th>
                      <th className="px-4 py-2.5 font-medium">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.entries.map((e) => {
                      const varianceNum = e.variance ? Number(e.variance) : 0;
                      const hasVariance = e.kind === "count" && varianceNum !== 0;
                      const what =
                        e.kind === "count"
                          ? `${e.description}: counted ${gh(e.amount)}${hasVariance ? `, ${varianceNum < 0 ? "short" : "over"} by ${gh(Math.abs(varianceNum))}` : ", agrees"}`
                          : e.description;
                      return (
                        <tr key={e.id} className={cn("border-b border-border last:border-0", hasVariance && "bg-warn-bg/40")}>
                          <td className="whitespace-nowrap px-4 py-2.5">{e.date}</td>
                          <td className="px-4 py-2.5">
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
                          </td>
                          <td className="px-4 py-2.5 text-muted">{e.account ? `${e.account} ${accountNames.get(e.account) || ""}` : ""}</td>
                          <td className="whitespace-nowrap px-4 py-2.5">{e.reference}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{e.kind === "topup" ? gh(e.amount) : ""}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{e.kind === "spend" ? gh(e.amount) : ""}</td>
                          <td className="px-4 py-2.5 text-muted">{e.recordedBy}</td>
                        </tr>
                      );
                    })}
                    {!current.entries.length && (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-muted">
                          Nothing yet. Top the box up to its float first.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
        </>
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
    </div>
  );
}

function Kpi({ label, value, detail, badge }: { label: string; value: string; detail: string; badge?: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
        {badge}
      </div>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className="text-sm text-muted">{detail}</span>
    </div>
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
      onOpenChange={(o) => !o && onClose()}
      title={editing ? `Change ${editing.name}` : "New petty cash box"}
      description="The custodian keeps the cash and records each payment. The float is what the box is topped back up to."
    >
      <form onSubmit={submit} className="grid gap-4">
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
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title={meta.title} description={meta.lead}>
      <form onSubmit={submit} className="grid gap-4">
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
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Saving…" : meta.accept}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

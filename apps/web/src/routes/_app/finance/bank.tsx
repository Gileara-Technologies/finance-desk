import type {
  BankAccount,
  BankAccountInput,
  BankAccountKind,
  BankCandidate,
  BankDateFormat,
  BankImportPreview,
  BankLine,
  BankStatementMappingInput,
} from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building, Download, Plus, Sparkles, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/bank")({ component: BankPage });

const KIND_LABEL: Record<BankAccountKind, string> = { bank: "Bank", momo: "MoMo", cash: "Cash" };
const KIND_ORDER: BankAccountKind[] = ["bank", "momo", "cash"];
const MAX_CSV_BYTES = 3_000_000;

const money = (v: string | number | undefined) =>
  Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthStart = () => `${new Date().toISOString().slice(0, 8)}01`;

function isFinanceRole(role: string | null | undefined): boolean {
  return role === "finance" || role === "admin";
}

/** Bank, MoMo and cash accounts of the legal company; statement import; matching lines to receipts and paid requests. */
function BankPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const linesSectionRef = useRef<HTMLDivElement>(null);

  const allowed = isFinanceRole(unit?.role);

  const [selectedId, setSelectedId] = useState<string>("");
  const [show, setShow] = useState<"unmatched" | "">("unmatched");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [accountDialog, setAccountDialog] = useState<{ open: boolean; existing: BankAccount | null }>({
    open: false,
    existing: null,
  });
  const [importDraft, setImportDraft] = useState<{ fileName: string; csv: string; preview: BankImportPreview } | null>(
    null,
  );
  const [matchDialog, setMatchDialog] = useState<{ line: BankLine; mode: "find" | "other" } | null>(null);

  const accountsQuery = useQuery({
    queryKey: ["bank-accounts", unit?.id],
    queryFn: () => api("GET /api/bank/accounts", { unit: unit!.id }),
    enabled: Boolean(unit && allowed),
    placeholderData: keepPreviousData,
  });

  const accounts = accountsQuery.data?.accounts ?? [];

  useEffect(() => {
    if (!accounts.length) {
      setSelectedId("");
      return;
    }
    if (!selectedId || !accounts.some((a) => a.id === selectedId)) {
      const first = accounts.find((a) => a.active) ?? accounts[0];
      if (first) setSelectedId(first.id);
    }
  }, [accounts, selectedId]);

  const selectedAccount = useMemo(() => accounts.find((a) => a.id === selectedId) ?? null, [accounts, selectedId]);

  const linesQuery = useQuery({
    queryKey: ["bank-lines", unit?.id, selectedId, show, from, to],
    queryFn: () =>
      api("GET /api/bank/accounts/:id/lines", {
        params: { id: selectedId },
        query: { show: show || undefined, from: from || undefined, to: to || undefined },
        unit: unit!.id,
      }),
    enabled: Boolean(unit && allowed && selectedId),
    placeholderData: keepPreviousData,
  });

  const invalidateBank = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["bank-accounts", unit?.id] }),
      qc.invalidateQueries({ queryKey: ["bank-lines", unit?.id] }),
    ]);
  };

  const autoMatchMutation = useMutation({
    mutationFn: () => api("POST /api/bank/accounts/:id/auto-match", { params: { id: selectedId }, unit: unit!.id }),
    onSuccess: async (done) => {
      await invalidateBank();
      toast(
        done.matched
          ? `Matched ${done.matched} line${done.matched === 1 ? "" : "s"}.`
          : "Nothing had exactly one match. Match the rest by hand.",
      );
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const matchMutation = useMutation({
    mutationFn: ({
      lineId,
      body,
    }: {
      lineId: string;
      body: { kind: "receipt" | "expense" | "other"; id?: string; note?: string };
      label?: string;
    }) => api("POST /api/bank/lines/:id/match", { params: { id: lineId }, body, unit: unit!.id }),
    onSuccess: async (_done, vars) => {
      await invalidateBank();
      setMatchDialog(null);
      toast(vars.label || "Matched.");
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const unmatchMutation = useMutation({
    mutationFn: (lineId: string) => api("POST /api/bank/lines/:id/unmatch", { params: { id: lineId }, unit: unit!.id }),
    onSuccess: async () => {
      await invalidateBank();
      toast("Undone. The line is open again.");
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const previewImportMutation = useMutation({
    mutationFn: async ({ fileName, csv }: { fileName: string; csv: string }) => {
      const res = await api("POST /api/bank/accounts/:id/import", {
        params: { id: selectedId },
        body: { csv },
        unit: unit!.id,
      });
      if (!("preview" in res) || !Array.isArray(res.preview)) {
        throw new Error("Unexpected response from statement preview.");
      }
      return { fileName, csv, preview: res as BankImportPreview };
    },
    onSuccess: (draft) => setImportDraft(draft),
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !selectedId) return;
    if (file.size > MAX_CSV_BYTES) {
      toast("That file is over 3 MB. Export a shorter period.", "warn");
      return;
    }
    const csv = await file.text();
    previewImportMutation.mutate({ fileName: file.name, csv });
  };

  const handleExportLines = async () => {
    if (!selectedAccount || !linesQuery.data) return;
    try {
      const msg = await exportCsv(
        `Bank-${selectedAccount.name}`,
        ["Date", "Description", "Reference", "Amount (GHS)", "Matched to", "Note"],
        linesQuery.data.lines.map((l) => [
          l.date,
          l.description,
          l.reference,
          Number(l.amount),
          l.match ? l.match.label : "",
          l.match ? l.match.note : "",
        ]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  const openAccount = (id: string) => {
    setSelectedId(id);
    requestAnimationFrame(() => linesSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const busyMatching = matchMutation.isPending || unmatchMutation.isPending;

  const lineColumns = useMemo<DataGridColumn<BankLine>[]>(
    () => [
      {
        key: "date",
        header: "Date",
        minWidth: 105,
        sortable: true,
        sortValue: (l) => l.date,
        render: (l) => <span className="whitespace-nowrap tabular-nums text-text">{l.date}</span>,
      },
      {
        key: "description",
        header: "Description",
        minWidth: 220,
        sortable: true,
        sortValue: (l) => l.description || "",
        render: (l) => (
          <div className="min-w-0">
            <div className="text-text">{l.description || "-"}</div>
            {l.reference ? <div className="text-xs text-muted">{l.reference}</div> : null}
          </div>
        ),
      },
      {
        key: "amount",
        header: "Amount (GHS)",
        align: "right",
        minWidth: 120,
        sortable: true,
        sortValue: (l) => Number(l.amount),
        render: (l) => {
          const amt = Number(l.amount);
          return (
            <span className={cn("font-medium tabular-nums", amt > 0 ? "text-success" : "text-text")}>
              {amt > 0 ? `+${money(l.amount)}` : money(l.amount)}
            </span>
          );
        },
      },
      {
        key: "match",
        header: "Matched to",
        minWidth: 250,
        hideable: false,
        render: (l) =>
          l.match ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="ok">{l.match.label || l.match.note || "Matched"}</Badge>
              <Button
                size="sm"
                variant="ghost"
                disabled={busyMatching}
                onClick={() => unmatchMutation.mutate(l.id)}
              >
                Undo
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {l.suggestions.map((s) => (
                <Button
                  key={`${s.kind}:${s.id}`}
                  size="sm"
                  variant="secondary"
                  disabled={busyMatching}
                  onClick={() =>
                    matchMutation.mutate({
                      lineId: l.id,
                      body: { kind: s.kind, id: s.id },
                      label: `Matched the ${l.date} line.`,
                    })
                  }
                >
                  {s.label}
                </Button>
              ))}
              <Button
                size="sm"
                variant="ghost"
                disabled={busyMatching}
                onClick={() => setMatchDialog({ line: l, mode: "other" })}
              >
                Other…
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busyMatching}
                onClick={() => setMatchDialog({ line: l, mode: "find" })}
              >
                Find…
              </Button>
            </div>
          ),
      },
    ],
    [busyMatching, matchMutation, unmatchMutation],
  );

  if (unit && !allowed) {
    return (
      <PageShell>
        <PageHeader icon={<Building />} title="Bank and MoMo" />
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState
            icon={<Building />}
            title="Finance access required"
            description="This needs the finance role on this unit."
          />
        </PageBody>
      </PageShell>
    );
  }

  const activeAccounts = accounts.filter((a) => a.active);
  const totalLines = activeAccounts.reduce((s, a) => s + a.lines, 0);
  const totalUnmatched = activeAccounts.reduce((s, a) => s + a.unmatched, 0);
  const totalMatched = Math.max(0, totalLines - totalUnmatched);
  const lines = linesQuery.data?.lines ?? [];
  const openCandidates = linesQuery.data?.open ?? [];

  return (
    <PageShell>
      <PageHeader
        icon={<Building />}
        title="Bank and MoMo"
        badge={accountsQuery.data?.company ? <Badge tone="neutral">{accountsQuery.data.company}</Badge> : undefined}
        subtitle="Import statements from the bank or MoMo as CSV and match each line to a payment received or a request paid."
        actions={
          <Button size="sm" onClick={() => setAccountDialog({ open: true, existing: null })}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add account
          </Button>
        }
      />

      <PageBody flush>
        {accountsQuery.error && (
          <div className="border-b border-border bg-danger/5 px-5 py-2.5 text-sm text-danger md:px-6">
            {(accountsQuery.error as Error).message}
          </div>
        )}

        {accountsQuery.data && (
          <StatStrip aria-label="Reconciliation summary" cols={4}>
            <MetricTile
              label="Cash across accounts"
              value={cedis(accountsQuery.data.total)}
              hint={`${activeAccounts.length} active account${activeAccounts.length === 1 ? "" : "s"}, from imported statements`}
              tone="accent"
            />
            {KIND_ORDER.map((k) => {
              const ofKind = activeAccounts.filter((a) => a.kind === k);
              if (!ofKind.length) return null;
              const sum = ofKind.reduce((s, a) => s + Number(a.balance), 0);
              return (
                <MetricTile
                  key={k}
                  label={KIND_LABEL[k]}
                  value={cedis(sum)}
                  hint={`${ofKind.length} account${ofKind.length === 1 ? "" : "s"}`}
                />
              );
            })}
            <MetricTile
              label="Lines to match"
              value={String(totalUnmatched)}
              hint={
                totalUnmatched
                  ? `${totalMatched} matched · Match the rest to close the month`
                  : totalLines
                    ? `All ${totalLines} imported lines matched`
                    : "Everything imported is matched"
              }
              tone={totalUnmatched ? "warn" : "ok"}
            />
          </StatStrip>
        )}

        <FlatSection
          title="Accounts"
          badge={accounts.length > 0 ? <Badge tone="neutral">{accounts.length}</Badge> : undefined}
        >
          {accountsQuery.isLoading ? (
            <div className="px-5 py-6 text-sm text-muted md:px-6">Loading accounts…</div>
          ) : accounts.length === 0 ? (
            <div className="px-5 py-10 md:px-6">
              <EmptyState
                icon={<Building />}
                title="No accounts yet"
                description="Add the company's bank and MoMo accounts with their opening balances."
                action={
                  <Button size="sm" onClick={() => setAccountDialog({ open: true, existing: null })}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> Add account
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-2/60 text-left text-[11.5px] font-semibold uppercase tracking-[0.04em] text-muted">
                    <th className="py-2 pl-5 pr-3 md:pl-6">Account</th>
                    <th className="px-3 py-2">Kind</th>
                    <th className="px-3 py-2 text-right">Balance (GHS)</th>
                    <th className="px-3 py-2">Statement to</th>
                    <th className="px-3 py-2">To match</th>
                    <th className="py-2 pl-3 pr-5 text-right md:pr-6">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {accounts.map((a) => {
                    const isSelected = a.id === selectedId;
                    const sub = [a.provider, a.number, a.active ? "" : "Closed"].filter(Boolean).join(" · ");
                    return (
                      <tr
                        key={a.id}
                        onClick={() => openAccount(a.id)}
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-surface-2/60",
                          isSelected && "bg-[var(--cx-accent-tint)]/40",
                        )}
                      >
                        <td className="py-2.5 pl-5 pr-3 md:pl-6">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                "h-1.5 w-1.5 shrink-0 rounded-full",
                                isSelected ? "bg-accent" : "bg-transparent",
                              )}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-text">{a.name}</div>
                              {sub ? <div className="text-xs text-muted">{sub}</div> : null}
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{KIND_LABEL[a.kind]}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-text">
                          {money(a.balance)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                          {a.lastOn || "No statement yet"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {a.lines ? (
                            <Badge tone={a.unmatched ? "warn" : "ok"}>
                              {a.unmatched ? `${a.unmatched} to match` : "All matched"}
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                        <td
                          className="whitespace-nowrap py-2.5 pl-3 pr-5 text-right md:pr-6"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant={isSelected ? "primary" : "secondary"}
                              onClick={() => openAccount(a.id)}
                            >
                              {isSelected ? "Viewing" : "Open"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setAccountDialog({ open: true, existing: a })}
                            >
                              Edit
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </FlatSection>

        {selectedAccount && (
          <div ref={linesSectionRef} className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-5 py-2.5 md:px-6">
              <div className="min-w-0">
                <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-text">
                  {selectedAccount.name} — Statement lines
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Balance GHS {money(selectedAccount.balance)} from opening GHS {money(selectedAccount.opening)} on{" "}
                  {selectedAccount.openingOn} · {selectedAccount.unmatched} line
                  {selectedAccount.unmatched === 1 ? "" : "s"} to match
                  {selectedAccount.lines
                    ? ` (${selectedAccount.lines - selectedAccount.unmatched} of ${selectedAccount.lines} matched)`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={autoMatchMutation.isPending || !selectedAccount.unmatched}
                  onClick={() => autoMatchMutation.mutate()}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
                  {autoMatchMutation.isPending ? "Matching…" : "Match obvious"}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <Button size="sm" disabled={previewImportMutation.isPending} onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" aria-hidden />
                  {previewImportMutation.isPending ? "Reading…" : "Import statement"}
                </Button>
                <Button size="sm" variant="secondary" disabled={!lines.length} onClick={() => void handleExportLines()}>
                  <Download className="h-3.5 w-3.5" aria-hidden /> Export
                </Button>
              </div>
            </div>

            <FilterBar>
              <div className="flex items-center gap-2">
                <label htmlFor="bank-lines-show" className="text-xs font-medium text-muted">
                  Show
                </label>
                <Select
                  id="bank-lines-show"
                  value={show}
                  onChange={(e) => setShow(e.target.value as "unmatched" | "")}
                  className="h-8 w-36 text-xs"
                >
                  <option value="unmatched">To match</option>
                  <option value="">All lines</option>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="bank-lines-from" className="text-xs font-medium text-muted">
                  From
                </label>
                <Input
                  id="bank-lines-from"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="bank-lines-to" className="text-xs font-medium text-muted">
                  To
                </label>
                <Input
                  id="bank-lines-to"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
              </div>
              {(from || to) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setFrom("");
                    setTo("");
                  }}
                >
                  Clear dates
                </Button>
              )}
            </FilterBar>

            {linesQuery.error && (
              <div className="border-b border-border bg-danger/5 px-5 py-2 text-sm text-danger md:px-6">
                {(linesQuery.error as Error).message}
              </div>
            )}

            {linesQuery.isLoading ? (
              <div className="px-5 py-8 text-sm text-muted md:px-6">Loading statement lines…</div>
            ) : (
              <DataGrid
                id="finance-bank-lines"
                flush
                columns={lineColumns}
                rows={lines}
                rowKey={(l) => l.id}
                toolbarLeft={
                  <span className="text-xs text-muted tabular-nums">
                    {lines.length} line{lines.length === 1 ? "" : "s"}
                  </span>
                }
                empty={
                  <EmptyState
                    icon={<Building />}
                    title={show === "unmatched" ? "All caught up" : "No statement lines yet"}
                    description={
                      show === "unmatched"
                        ? "Every imported line for this account is matched."
                        : "Import a CSV statement from your bank or MoMo wallet to start matching."
                    }
                    action={
                      show !== "unmatched" ? (
                        <Button size="sm" onClick={() => fileInputRef.current?.click()}>
                          <Upload className="h-3.5 w-3.5" aria-hidden /> Import statement
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            )}
          </div>
        )}

        {unit && (
          <AccountDialog
            open={accountDialog.open}
            existing={accountDialog.existing}
            unitId={unit.id}
            onOpenChange={(open) => setAccountDialog((prev) => ({ ...prev, open }))}
            onSaved={async (saved, isNew) => {
              await invalidateBank();
              toast(isNew ? `Added ${saved.name}. Import its first statement next.` : `Saved ${saved.name}.`);
              if (isNew) setSelectedId(saved.id);
            }}
          />
        )}

        {unit && selectedAccount && importDraft && (
          <ImportDialog
            open={Boolean(importDraft)}
            draft={importDraft}
            accountId={selectedAccount.id}
            unitId={unit.id}
            onOpenChange={(open) => {
              if (!open) setImportDraft(null);
            }}
            onImported={async (result) => {
              setImportDraft(null);
              await invalidateBank();
              toast(
                `Imported ${result.added} new line${result.added === 1 ? "" : "s"} (${result.from} to ${result.to})${result.duplicates ? `, ${result.duplicates} already here` : ""}. Matched ${result.matched} automatically.`,
              );
            }}
          />
        )}

        {matchDialog && (
          <MatchLineDialog
            open={Boolean(matchDialog)}
            line={matchDialog.line}
            initialMode={matchDialog.mode}
            openCandidates={openCandidates}
            pending={matchMutation.isPending}
            onOpenChange={(open) => {
              if (!open) setMatchDialog(null);
            }}
            onMatch={(body, label) => matchMutation.mutate({ lineId: matchDialog.line.id, body, label })}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function AccountDialog({
  open,
  existing,
  unitId,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  existing: BankAccount | null;
  unitId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (saved: BankAccount, isNew: boolean) => Promise<void>;
}) {
  const [kind, setKind] = useState<BankAccountKind>("bank");
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("");
  const [number, setNumber] = useState("");
  const [openingOn, setOpeningOn] = useState(monthStart);
  const [opening, setOpening] = useState("0.00");
  const [active, setActive] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (existing) {
      setKind(existing.kind);
      setName(existing.name);
      setProvider(existing.provider);
      setNumber(existing.number);
      setOpeningOn(existing.openingOn);
      setOpening(existing.opening);
      setActive(existing.active);
    } else {
      setKind("bank");
      setName("");
      setProvider("");
      setNumber("");
      setOpeningOn(monthStart());
      setOpening("0.00");
      setActive(true);
    }
  }, [open, existing]);

  const mutation = useMutation({
    mutationFn: (payload: BankAccountInput) =>
      existing
        ? api("PUT /api/bank/accounts/:id", { params: { id: existing.id }, body: payload, unit: unitId })
        : api("POST /api/bank/accounts", { body: payload, unit: unitId }),
    onSuccess: async (saved) => {
      onOpenChange(false);
      await onSaved(saved, !existing);
    },
    onError: (e: Error) => setError(e.message),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    mutation.mutate({
      kind,
      name: name.trim(),
      provider: provider.trim(),
      number: number.trim(),
      openingOn,
      opening: opening.trim(),
      ...(existing ? { active } : {}),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={existing ? `Edit ${existing.name}` : "Add an account"}
      description="Accounts belong to the legal company and are shared by its units."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="bank-account-form" loading={mutation.isPending}>
            {existing ? "Save changes" : "Add account"}
          </Button>
        </>
      }
    >
      <form id="bank-account-form" onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind" htmlFor="acct-kind">
            <Select id="acct-kind" value={kind} onChange={(e) => setKind(e.target.value as BankAccountKind)}>
              <option value="bank">Bank account</option>
              <option value="momo">Mobile money wallet</option>
              <option value="cash">Cash (petty cash box)</option>
            </Select>
          </Field>
          <Field label="Name" htmlFor="acct-name">
            <Input
              id="acct-name"
              required
              maxLength={80}
              placeholder="Current account"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Bank or network" htmlFor="acct-provider">
            <Input
              id="acct-provider"
              maxLength={80}
              placeholder="Sample Bank, MTN"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            />
          </Field>
          <Field label="Account or wallet number" htmlFor="acct-number">
            <Input id="acct-number" maxLength={40} value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Opening balance date"
            htmlFor="acct-opening-on"
            hint="The day before the first statement you will import."
          >
            <Input
              id="acct-opening-on"
              type="date"
              required
              value={openingOn}
              onChange={(e) => setOpeningOn(e.target.value)}
            />
          </Field>
          <Field label="Opening balance (GHS)" htmlFor="acct-opening">
            <Input
              id="acct-opening"
              required
              inputMode="decimal"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </Field>
        </div>

        {existing && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 rounded border-border-strong"
            />
            Still in use
          </label>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function ImportDialog({
  open,
  draft,
  accountId,
  unitId,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  draft: { fileName: string; csv: string; preview: BankImportPreview };
  accountId: string;
  unitId: string;
  onOpenChange: (open: boolean) => void;
  onImported: (result: {
    added: number;
    duplicates: number;
    skipped: number;
    from: string;
    to: string;
    matched: number;
  }) => Promise<void>;
}) {
  const { fileName, csv, preview } = draft;
  const m = preview.mapping;
  const headerRow = preview.preview[Math.max(0, m.skip - 1)] ?? [];
  const columnOptions = useMemo(
    () =>
      Array.from({ length: preview.columns }, (_, i) => ({
        value: String(i),
        label: `Column ${i + 1}${headerRow[i] ? `: ${headerRow[i]}` : ""}`,
      })),
    [preview.columns, headerRow],
  );

  const [dateCol, setDateCol] = useState(String(m.date));
  const [dateFormat, setDateFormat] = useState<BankDateFormat>(m.dateFormat);
  const [descriptionCol, setDescriptionCol] = useState(String(m.description));
  const [referenceCol, setReferenceCol] = useState(m.reference === undefined ? "" : String(m.reference));
  const [amountCol, setAmountCol] = useState(m.amount === undefined ? "" : String(m.amount));
  const [debitCol, setDebitCol] = useState(m.debit === undefined ? "" : String(m.debit));
  const [creditCol, setCreditCol] = useState(m.credit === undefined ? "" : String(m.credit));
  const [skipRows, setSkipRows] = useState(String(m.skip));
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: async (mapping: BankStatementMappingInput) => {
      const res = await api("POST /api/bank/accounts/:id/import", {
        params: { id: accountId },
        body: { csv, mapping, fileName },
        unit: unitId,
      });
      if (!("added" in res) || typeof res.added !== "number") throw new Error("Import did not complete.");
      return res as {
        added: number;
        duplicates: number;
        skipped: number;
        from: string;
        to: string;
        matched: number;
      };
    },
    onSuccess: async (res) => {
      await onImported(res);
    },
    onError: (e: Error) => setError(e.message),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const mapping: BankStatementMappingInput = {
      date: Number(dateCol),
      dateFormat,
      description: Number(descriptionCol),
      skip: Number(skipRows) || 0,
    };
    if (referenceCol !== "") mapping.reference = Number(referenceCol);
    if (amountCol !== "") {
      mapping.amount = Number(amountCol);
    } else {
      if (debitCol !== "") mapping.debit = Number(debitCol);
      if (creditCol !== "") mapping.credit = Number(creditCol);
    }
    mutation.mutate(mapping);
  };

  const description = `${fileName}: Centra found ${preview.count} transaction${preview.count === 1 ? "" : "s"}${preview.skipped ? ` and left out ${preview.skipped} other row${preview.skipped === 1 ? "" : "s"}` : ""}. Check the columns, then import.`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Import statement"
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="bank-import-form" loading={mutation.isPending}>
            Import statement
          </Button>
        </>
      }
    >
      <form id="bank-import-form" onSubmit={handleSubmit} className="grid gap-4">
        {preview.sample.length > 0 && (
          <div className="rounded-lg border border-border bg-surface-2/50 p-3">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">First lines detected</p>
            <div className="max-h-36 overflow-auto">
              <table className="w-full text-xs">
                <tbody>
                  {preview.sample.map((s, i) => (
                    <tr key={i} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap py-1 pr-3 tabular-nums text-muted">{s.date}</td>
                      <td
                        className={cn(
                          "whitespace-nowrap py-1 pr-3 text-right font-medium tabular-nums",
                          Number(s.amount) > 0 ? "text-success" : "text-text",
                        )}
                      >
                        {Number(s.amount) > 0 ? `+${money(s.amount)}` : money(s.amount)}
                      </td>
                      <td className="truncate py-1">{s.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date column" htmlFor="imp-date">
            <Select id="imp-date" value={dateCol} onChange={(e) => setDateCol(e.target.value)}>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Dates are written" htmlFor="imp-date-fmt">
            <Select id="imp-date-fmt" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as BankDateFormat)}>
              <option value="dmy">Day/month/year (31/12/2026)</option>
              <option value="mdy">Month/day/year (12/31/2026)</option>
              <option value="ymd">Year-month-day (2026-12-31)</option>
            </Select>
          </Field>
          <Field label="Description column" htmlFor="imp-desc">
            <Select id="imp-desc" value={descriptionCol} onChange={(e) => setDescriptionCol(e.target.value)}>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reference column" htmlFor="imp-ref">
            <Select id="imp-ref" value={referenceCol} onChange={(e) => setReferenceCol(e.target.value)}>
              <option value="">Not in this file</option>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="One amount column (money in positive)" htmlFor="imp-amount">
            <Select id="imp-amount" value={amountCol} onChange={(e) => setAmountCol(e.target.value)}>
              <option value="">Not in this file</option>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Rows before the first transaction" htmlFor="imp-skip">
            <Input
              id="imp-skip"
              inputMode="numeric"
              value={skipRows}
              onChange={(e) => setSkipRows(e.target.value)}
            />
          </Field>
          <Field label="Or: money out column" htmlFor="imp-debit">
            <Select id="imp-debit" value={debitCol} onChange={(e) => setDebitCol(e.target.value)}>
              <option value="">Not in this file</option>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="And: money in column" htmlFor="imp-credit">
            <Select id="imp-credit" value={creditCol} onChange={(e) => setCreditCol(e.target.value)}>
              <option value="">Not in this file</option>
              {columnOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function MatchLineDialog({
  open,
  line,
  initialMode,
  openCandidates,
  pending,
  onOpenChange,
  onMatch,
}: {
  open: boolean;
  line: BankLine;
  initialMode: "find" | "other";
  openCandidates: BankCandidate[];
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onMatch: (body: { kind: "receipt" | "expense" | "other"; id?: string; note?: string }, label?: string) => void;
}) {
  const [mode, setMode] = useState<"find" | "other">(initialMode);
  const [selectedItem, setSelectedItem] = useState("");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");

  const sameSign = useMemo(() => {
    const sign = Math.sign(Number(line.amount));
    const q = search.trim().toLowerCase();
    return openCandidates
      .filter((c) => Math.sign(Number(c.amount)) === sign)
      .filter((c) => !q || `${c.date} ${c.amount} ${c.label}`.toLowerCase().includes(q));
  }, [openCandidates, line.amount, search]);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setSearch("");
    setNote(Number(line.amount) < 0 ? "Bank charges" : "");
    const first = openCandidates.find((c) => Math.sign(Number(c.amount)) === Math.sign(Number(line.amount)));
    setSelectedItem(first ? `${first.kind}:${first.id}` : "");
  }, [open, initialMode, line, openCandidates]);

  useEffect(() => {
    if (!sameSign.length) {
      setSelectedItem("");
      return;
    }
    if (!sameSign.some((c) => `${c.kind}:${c.id}` === selectedItem)) {
      const first = sameSign[0]!;
      setSelectedItem(`${first.kind}:${first.id}`);
    }
  }, [sameSign, selectedItem]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "other") {
      if (!note.trim()) return;
      onMatch({ kind: "other", note: note.trim() }, "Saved.");
      return;
    }
    if (!selectedItem) return;
    const [kind, id] = selectedItem.split(":") as ["receipt" | "expense", string];
    onMatch({ kind, id }, `Matched the ${line.date} line.`);
  };

  const canSubmit = mode === "find" ? Boolean(selectedItem && sameSign.length) : Boolean(note.trim());

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={mode === "other" ? "What is this line?" : "Match to a payment"}
      description={`${line.date} · ${line.description || "-"} · ${cedis(line.amount)}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="bank-match-form" loading={pending} disabled={!canSubmit}>
            {mode === "other" ? "Save" : "Match"}
          </Button>
        </>
      }
    >
      <div className="mb-4 inline-flex rounded-md border border-border bg-surface-2 p-0.5">
        <button
          type="button"
          onClick={() => setMode("find")}
          className={cn(
            "rounded px-3 py-1 text-xs font-medium",
            mode === "find" ? "bg-primary text-white" : "text-muted hover:text-text",
          )}
        >
          {Number(line.amount) >= 0 ? "Invoice receipt" : "Paid request"}
        </button>
        <button
          type="button"
          onClick={() => setMode("other")}
          className={cn(
            "rounded px-3 py-1 text-xs font-medium",
            mode === "other" ? "bg-primary text-white" : "text-muted hover:text-text",
          )}
        >
          Other (charges, transfer…)
        </button>
      </div>

      <form id="bank-match-form" onSubmit={handleSubmit} className="grid gap-4">
        {mode === "find" ? (
          <>
            {sameSign.length > 0 || search ? (
              <>
                <Field label="Filter payments" htmlFor="match-search">
                  <Input
                    id="match-search"
                    placeholder="Search by invoice, payee, date or amount…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </Field>
                <Field
                  label="Payment in Centra"
                  htmlFor="match-item"
                  hint="Only items for exactly this amount can be matched."
                >
                  <Select
                    id="match-item"
                    value={selectedItem}
                    onChange={(e) => setSelectedItem(e.target.value)}
                    required
                  >
                    {sameSign.length ? (
                      sameSign.map((c) => (
                        <option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`}>
                          {c.date} · GHS {money(c.amount)} · {c.label}
                        </option>
                      ))
                    ) : (
                      <option value="">No matching payments</option>
                    )}
                  </Select>
                </Field>
              </>
            ) : (
              <p className="text-sm text-muted">
                There is nothing open within 10 days of this line to match it to. Record the payment first, or switch to{" "}
                <button type="button" onClick={() => setMode("other")} className="text-accent underline">
                  Other
                </button>{" "}
                to mark it as bank charges or a transfer.
              </p>
            )}
          </>
        ) : (
          <Field
            label="Note"
            htmlFor="match-other-note"
            hint="For example bank charges, interest, a transfer between the company's accounts, or a loan."
          >
            <Input
              id="match-other-note"
              required
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              autoFocus
            />
          </Field>
        )}
      </form>
    </Dialog>
  );
}

import {
  PROC_CATEGORY_LABEL,
  PROC_METHOD_LABEL,
  PublicPortalSubmitInput,
  type PublicPortalView,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { address } from "@/lib/platform";

export const Route = createFileRoute("/portal/$token")({
  component: SupplierPortalPage,
});

function formatDay(iso: string | null | undefined): string {
  if (!iso) return "Not specified";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function formatMoney(v: string | number | null | undefined, currency = "GHS"): string {
  const n = Number(String(v ?? "0").replace(/,/g, ""));
  if (!Number.isFinite(n)) return `${currency} ${v ?? "0.00"}`;
  return `${currency} ${n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function fetchPortal(token: string): Promise<PublicPortalView> {
  let res: Response;
  try {
    res = await fetch(address(`/api/supplier-portal/${encodeURIComponent(token)}`), {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your internet connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || `Could not load invitation (${res.status})`), res.status, d);
  }
  return data as PublicPortalView;
}

async function submitPortalQuote(
  token: string,
  body: PublicPortalSubmitInput,
): Promise<PublicPortalView | Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(address(`/api/supplier-portal/${encodeURIComponent(token)}`), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your internet connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || `Could not submit quotation (${res.status})`), res.status, d);
  }
  return data as PublicPortalView | Record<string, unknown>;
}

/** Standalone public supplier quotation portal (no Centra sign-in required). */
function SupplierPortalPage() {
  const { token } = Route.useParams();
  const qc = useQueryClient();
  const queryKey = ["supplier-portal", token];

  const { data, error, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPortal(token),
    retry: false,
  });

  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [justSubmitted, setJustSubmitted] = useState<{
    amount: string;
    reference: string;
    notes: string;
  } | null>(null);

  useEffect(() => {
    if (data) {
      document.title = `${data.eventNumber} · ${data.companyName}`;
    } else {
      document.title = "Supplier Quotation Portal · Centra";
    }
  }, [data]);

  const submit = useMutation({
    mutationFn: (payload: PublicPortalSubmitInput) => submitPortalQuote(token, payload),
    onSuccess: (res, payload) => {
      setJustSubmitted({
        amount: payload.amount,
        reference: payload.reference ?? "",
        notes: payload.notes ?? "",
      });
      if (res && typeof res === "object" && "status" in res && "eventNumber" in res) {
        qc.setQueryData(queryKey, res);
      } else {
        void qc.invalidateQueries({ queryKey });
      }
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFieldError("");
    const parsed = PublicPortalSubmitInput.safeParse({
      amount: amount.trim(),
      reference: reference.trim(),
      notes: notes.trim(),
      contactName: contactName.trim(),
      contactEmail: contactEmail.trim(),
    });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message || "Check your quote details and try again.");
      return;
    }
    const numeric = Number(parsed.data.amount.replace(/,/g, ""));
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setFieldError("Enter a valid positive amount in GHS (for example, 12500.00).");
      return;
    }
    if (!submit.isPending) {
      submit.mutate(parsed.data);
    }
  };

  const currency = "GHS";
  const isSubmitted = Boolean(justSubmitted) || data?.status === "submitted" || data?.submitted;
  const isRevoked = !isSubmitted && (data?.status === "revoked" || data?.revoked);
  const isExpired = !isSubmitted && !isRevoked && (data?.status === "expired" || data?.expired);
  const isPending = Boolean(data) && !isSubmitted && !isRevoked && !isExpired;

  const submittedSummary = data?.submittedQuote ?? (justSubmitted ? { ...justSubmitted, receivedOn: new Date().toISOString().slice(0, 10) } : null);

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-4 px-1">
          <img src="/brand/centra-logo.svg" alt="Centra" className="h-9 dark:hidden" />
          <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-9 dark:block" />
        </div>

        <section className="rounded-xl border border-border border-t-4 border-t-accent bg-surface p-6 shadow-lg sm:p-8">
          {isLoading && <p className="text-sm text-muted">Loading invitation details…</p>}

          {error && (
            <div className="flex items-start gap-3 rounded-lg bg-danger-bg px-4 py-4 text-sm text-danger">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">This invitation link cannot be used</p>
                <p className="mt-1">
                  {error instanceof Error ? error.message : "The link may be invalid or no longer available."}
                </p>
              </div>
            </div>
          )}

          {data && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                  {data.companyName}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{data.eventNumber}</Badge>
                  <Badge>{PROC_CATEGORY_LABEL[data.category]}</Badge>
                </div>
              </div>

              <h1 className="mt-2 text-2xl font-semibold text-text">{data.title}</h1>
              <p className="mt-1 text-sm text-muted">
                {data.methodLabel || PROC_METHOD_LABEL[data.method]} · Invited supplier:{" "}
                <span className="font-medium text-text">{data.supplierName}</span>
              </p>

              <dl className="mt-5 grid grid-cols-2 gap-4 rounded-lg border border-border bg-surface-2/40 p-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted">Event reference</dt>
                  <dd className="mt-0.5 font-mono font-medium">{data.eventNumber}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Closing date</dt>
                  <dd className="mt-0.5 font-medium tabular-nums">{formatDay(data.closesOn)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Currency</dt>
                  <dd className="mt-0.5 font-medium">{currency}</dd>
                </div>
              </dl>

              {data.scope && (
                <div className="mt-5 rounded-lg border border-border bg-surface-2/30 p-4">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Scope & specifications
                  </h2>
                  <p className="mt-2 whitespace-pre-line text-sm text-text">{data.scope}</p>
                </div>
              )}

              {isSubmitted && (
                <div className="mt-6 rounded-lg border border-border bg-success-bg p-5 text-sm text-success">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">Quotation submitted</p>
                      <p className="mt-1">
                        Thank you. Your quotation has been recorded directly with{" "}
                        {data.companyName}&apos;s procurement team.
                      </p>
                      {submittedSummary && (
                        <dl className="mt-4 grid grid-cols-1 gap-2 rounded-md bg-surface/80 p-3 text-text sm:grid-cols-2">
                          <div>
                            <dt className="text-xs text-muted">Quoted amount</dt>
                            <dd className="font-semibold tabular-nums">
                              {formatMoney(submittedSummary.amount, currency)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted">Submitted on</dt>
                            <dd className="tabular-nums">
                              {formatDay(data.submittedAt || submittedSummary.receivedOn)}
                            </dd>
                          </div>
                          {submittedSummary.reference && (
                            <div className="sm:col-span-2">
                              <dt className="text-xs text-muted">Quote reference / document</dt>
                              <dd className="break-all">{submittedSummary.reference}</dd>
                            </div>
                          )}
                          {submittedSummary.notes && (
                            <div className="sm:col-span-2">
                              <dt className="text-xs text-muted">Delivery & notes</dt>
                              <dd className="whitespace-pre-line">{submittedSummary.notes}</dd>
                            </div>
                          )}
                        </dl>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {isRevoked && (
                <div className="mt-6 flex items-start gap-3 rounded-lg border border-border bg-danger-bg p-5 text-sm text-danger">
                  <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-semibold">Invitation revoked</p>
                    <p className="mt-1">
                      This quotation link has been cancelled by {data.companyName}. Contact their
                      procurement team if you need a replacement link.
                    </p>
                  </div>
                </div>
              )}

              {isExpired && (
                <div className="mt-6 flex items-start gap-3 rounded-lg border border-border bg-warn-bg p-5 text-sm text-warn">
                  <Clock className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-semibold">Invitation expired</p>
                    <p className="mt-1">
                      The submission window for this quotation closed on{" "}
                      {formatDay(data.closesOn || data.expiresAt)}. Contact {data.companyName}&apos;s
                      procurement team if you believe this is an error.
                    </p>
                  </div>
                </div>
              )}

              {isPending && (
                <form onSubmit={onSubmit} className="mt-6 grid gap-4">
                  <div className="grid gap-4 rounded-lg border border-border bg-surface-2/30 p-4 sm:grid-cols-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted sm:col-span-2">
                      Submit your quotation
                    </h2>

                    <Field
                      label={`Total quote amount (${currency}) *`}
                      htmlFor="portal-amount"
                      hint="Include VAT and all applicable charges."
                    >
                      <Input
                        id="portal-amount"
                        required
                        inputMode="decimal"
                        placeholder="e.g. 12500.00"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </Field>

                    <Field
                      label="Quote reference or document URL"
                      htmlFor="portal-ref"
                      hint="Optional quote number or link to your proposal PDF."
                    >
                      <Input
                        id="portal-ref"
                        maxLength={120}
                        placeholder="e.g. QT-2026-042 or https://..."
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                      />
                    </Field>

                    <Field label="Contact name" htmlFor="portal-name">
                      <Input
                        id="portal-name"
                        maxLength={120}
                        placeholder="Your full name"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                      />
                    </Field>

                    <Field label="Contact email" htmlFor="portal-email">
                      <Input
                        id="portal-email"
                        type="email"
                        maxLength={120}
                        placeholder="you@supplier.com"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                      />
                    </Field>

                    <Field
                      label="Delivery lead time & notes"
                      htmlFor="portal-notes"
                      className="sm:col-span-2"
                    >
                      <Textarea
                        id="portal-notes"
                        rows={4}
                        maxLength={2000}
                        placeholder="State your delivery timeline, payment terms, warranty, or any clarifications…"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </Field>
                  </div>

                  {(fieldError || submit.error) && (
                    <p role="alert" className="rounded-lg bg-danger-bg px-4 py-3 text-sm text-danger">
                      {fieldError || (submit.error instanceof Error ? submit.error.message : "Could not submit quotation.")}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-muted">
                      Link valid until {formatDay(data.expiresAt)}. Quotes remain confidential until
                      award.
                    </p>
                    <Button type="submit" disabled={submit.isPending}>
                      {submit.isPending ? "Submitting…" : "Submit quotation"}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </section>

        <p className="mt-4 text-center text-xs text-muted">
          Questions about this request? Contact the procurement team that sent this link.
        </p>
      </div>
    </div>
  );
}

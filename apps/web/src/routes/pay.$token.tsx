import type { PublicPayView } from "@finance-desk/contracts";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

export const Route = createFileRoute("/pay/$token")({ component: PayInvoicePage });

const ghs = (v: string | number | null | undefined) =>
  `GHS ${Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const day = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "-";

function callbackRefFromUrl(): string {
  const raw = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?")) : window.location.search;
  const params = new URLSearchParams(raw);
  return params.get("ref") || params.get("reference") || params.get("trxref") || "";
}

/** Public page for a client paying an invoice via Paystack, with no Centra sign-in. */
function PayInvoicePage() {
  const { token } = Route.useParams();
  const [view, setView] = useState<PublicPayView | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [banner, setBanner] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [email, setEmail] = useState("");
  const verifyPromiseRef = useRef<{ ref: string; promise: ReturnType<typeof api<"GET /pay/api/:token/verify">> } | null>(null);

  useEffect(() => {
    let active = true;
    const ref = callbackRefFromUrl();

    async function load() {
      setLoading(true);
      setLoadError("");
      try {
        if (ref) {
          setChecking(true);
          if (!verifyPromiseRef.current || verifyPromiseRef.current.ref !== ref) {
            verifyPromiseRef.current = {
              ref,
              promise: api("GET /pay/api/:token/verify", { params: { token }, query: { ref } }),
            };
          }
          const done = await verifyPromiseRef.current.promise;
          if (!active) return;
          setView(done.view);
          if (done.status === "paid") setBanner({ text: "Your payment was received and recorded. A receipt is on its way from Paystack.", tone: "ok" });
          else if (done.status === "pending") setBanner({ text: "Your payment is still being confirmed. This page will show it once it arrives; you can close it.", tone: "warn" });
          else if (done.status === "failed") setBanner({ text: "The payment did not go through. You can try again.", tone: "warn" });
          else if (done.status === "refused") setBanner({ text: "This payment could not be applied to the invoice, so it will be refunded. The company has been told.", tone: "warn" });
          const hash = window.location.hash.includes("?") ? window.location.hash.slice(0, window.location.hash.indexOf("?")) : window.location.hash;
          window.history.replaceState(null, "", `${window.location.pathname}${hash}`);
        } else {
          const v = await api("GET /pay/api/:token", { params: { token } });
          if (!active) return;
          setView(v);
          if (v.status === "due" && !v.online) {
            setBanner({ text: "Online payment is not available for this invoice. Pay by bank transfer or mobile money as shown on the invoice.", tone: "warn" });
          }
        }
      } catch (err) {
        if (!active) return;
        setLoadError((err as Error).message || "Something went wrong. Try again.");
      } finally {
        if (active) {
          setLoading(false);
          setChecking(false);
        }
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (view) {
      document.title = `Pay ${view.number || "an invoice"} · ${view.company}`;
    } else {
      document.title = "Pay an invoice";
    }
  }, [view]);

  const startPay = useMutation({
    mutationFn: () => api("POST /pay/api/:token/start", { params: { token }, body: { email: email.trim() } }),
    onSuccess: (go) => {
      if (!/^https:\/\//.test(go.url)) {
        setBanner({ text: "The payment page could not be opened.", tone: "warn" });
        return;
      }
      window.location.href = go.url;
    },
    onError: (err: Error) => {
      setBanner({ text: err.message, tone: "warn" });
    },
  });

  const heading = loading
    ? checking
      ? "Checking your payment…"
      : "Loading the invoice…"
    : loadError
      ? "This payment link cannot be used"
      : view?.status === "paid"
        ? "Paid. Thank you."
        : view?.status === "void"
          ? "This invoice was cancelled"
          : `Pay invoice ${view?.number || ""}`;

  const companyLine = view ? (view.brand && view.brand !== view.company ? `${view.brand}, ${view.company}` : view.company) : "";

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-4 px-1">
          <img src="/brand/centra-logo.svg" alt="Centra" className="h-9 dark:hidden" />
          <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-9 dark:block" />
        </div>

        <section className="rounded-xl border border-border border-t-4 border-t-accent bg-surface p-6 shadow-lg">
          <h1 className="text-xl font-semibold">{heading}</h1>
          {companyLine && <p className="mt-1 text-sm text-muted">{companyLine}</p>}

          {loadError && (
            <p className="mt-4 rounded-lg bg-warn-bg px-3.5 py-3 text-sm text-warn">{loadError}</p>
          )}

          {banner && (
            <p
              className={cn(
                "mt-4 rounded-lg px-3.5 py-3 text-sm",
                banner.tone === "ok" ? "bg-success-bg text-success" : "bg-warn-bg text-warn",
              )}
            >
              {banner.text}
            </p>
          )}

          {view && (
            <div className="mt-5">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted">Invoice</dt>
                <dd className="text-right font-mono tabular-nums">{view.number || "-"}</dd>
                <dt className="text-muted">For</dt>
                <dd className="text-right">{view.client}</dd>
                <dt className="text-muted">Issued</dt>
                <dd className="text-right tabular-nums">{day(view.issuedOn)}</dd>
                <dt className="text-muted">Due</dt>
                <dd className="text-right tabular-nums">{day(view.dueDate)}</dd>
                <dt className="text-muted">Invoice total</dt>
                <dd className="text-right tabular-nums">{ghs(view.total)}</dd>
              </dl>

              <div className="my-5 flex items-baseline justify-between border-y border-border py-3.5">
                <span className="text-sm text-muted">{view.status === "paid" ? "Still to pay" : "Amount due"}</span>
                <strong className="text-2xl font-semibold tabular-nums">{ghs(view.balance)}</strong>
              </div>

              {view.status === "due" && view.online && (
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setBanner(null);
                    startPay.mutate();
                  }}
                >
                  <Field label="Email for the receipt" htmlFor="pay-email">
                    <Input
                      id="pay-email"
                      type="email"
                      required
                      autoComplete="email"
                      maxLength={120}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" className="w-full" disabled={startPay.isPending || !email.trim()}>
                    {startPay.isPending ? "Opening Paystack…" : "Pay now"}
                  </Button>
                  <p className="text-xs text-muted">
                    You will pay securely with mobile money or a card through Paystack. Centra never sees your card or wallet details.
                  </p>
                </form>
              )}
            </div>
          )}
        </section>

        <p className="mt-4 text-center text-xs text-muted">Questions about this invoice? Contact the company that sent it.</p>
      </div>
    </div>
  );
}

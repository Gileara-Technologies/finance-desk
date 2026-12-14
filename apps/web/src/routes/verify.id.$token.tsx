import { createFileRoute } from "@tanstack/react-router";
import { Building2, CheckCircle2, ShieldAlert, ShieldX } from "lucide-react";
import { usePublicVerifyId } from "@/lib/hr-id-cards";
import { address } from "@/lib/platform";

export const Route = createFileRoute("/verify/id/$token")({ component: VerifyStaffIdPage });

function initialsOf(name: string | null): string {
  if (!name) return "ID";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ID";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Public, read-only, token-gated staff ID verification page. Strictly shows badge identity only. */
function VerifyStaffIdPage() {
  const { token } = Route.useParams();
  const { data, isLoading, error } = usePublicVerifyId(token);

  const logoSrc = data?.logoUrl ? address(data.logoUrl) : null;
  const photoSrc = data?.photoUrl ? address(data.photoUrl) : null;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-side p-4 sm:p-8">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-surface shadow-xl">
        {/* Top brand bar */}
        <div className="flex items-center justify-between border-b border-border bg-surface-2/60 px-6 py-4">
          {logoSrc ? (
            <img src={logoSrc} alt={data?.companyName ?? "Company"} className="h-8 max-w-36 object-contain" />
          ) : (
            <div className="flex items-center gap-2 text-sm font-semibold text-text">
              <Building2 className="h-4 w-4 text-accent" />
              <span>{data?.companyName || "Staff ID Verification"}</span>
            </div>
          )}
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">ID Verification</span>
        </div>

        <div className="p-6">
          {isLoading && (
            <div className="py-10 text-center">
              <p className="text-sm text-muted">Verifying staff ID…</p>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-danger/30 bg-danger-bg p-5 text-center">
              <ShieldX className="mx-auto h-10 w-10 text-danger" />
              <h1 className="mt-3 text-lg font-semibold text-text">Verification unavailable</h1>
              <p className="mt-1 text-sm text-muted">{error.message}</p>
            </div>
          )}

          {data && data.status === "not_found" && (
            <div className="rounded-xl border border-danger/30 bg-danger-bg p-6 text-center">
              <ShieldX className="mx-auto h-12 w-12 text-danger" />
              <h1 className="mt-3 text-lg font-semibold text-text">ID card not recognised</h1>
              <p className="mt-1 text-sm text-muted">
                This verification link does not match an issued staff ID card, or the card has been replaced with a newer one.
              </p>
            </div>
          )}

          {data && data.status !== "not_found" && (
            <div className="flex flex-col items-center text-center">
              {/* Status banner */}
              {data.valid ? (
                <div className="inline-flex items-center gap-2 rounded-full bg-success-bg px-4 py-1.5 text-sm font-semibold text-success">
                  <CheckCircle2 className="h-4 w-4" />
                  Verified Active Staff
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 rounded-full bg-danger-bg px-4 py-1.5 text-sm font-semibold text-danger">
                  <ShieldAlert className="h-4 w-4" />
                  ID Card Revoked
                </div>
              )}

              {/* Photo */}
              <div className="mt-5">
                {photoSrc ? (
                  <img
                    src={photoSrc}
                    alt={data.fullName ?? "Staff"}
                    className={`h-28 w-28 rounded-2xl border-2 object-cover shadow-md ${
                      data.valid ? "border-success/40" : "border-danger/40 grayscale"
                    }`}
                  />
                ) : (
                  <div
                    className={`flex h-28 w-28 items-center justify-center rounded-2xl border-2 text-2xl font-bold shadow-sm ${
                      data.valid
                        ? "border-accent/30 bg-accent/10 text-accent"
                        : "border-danger/30 bg-danger-bg text-danger"
                    }`}
                  >
                    {initialsOf(data.fullName)}
                  </div>
                )}
              </div>

              {/* Public Identity */}
              <h1 className="mt-4 text-xl font-bold text-text">{data.fullName}</h1>
              <p className="mt-0.5 text-sm font-medium text-accent">{data.jobTitle}</p>

              <dl className="mt-6 w-full divide-y divide-border rounded-xl border border-border bg-surface-2/40 text-left text-sm">
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-muted">Staff ID</dt>
                  <dd className="font-mono font-semibold text-text">{data.staffNumber}</dd>
                </div>
                {data.department && (
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <dt className="text-muted">Department</dt>
                    <dd className="font-medium text-text">{data.department}</dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-muted">Company</dt>
                  <dd className="text-right font-medium text-text">{data.legalEntityName || data.companyName}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-muted">Status</dt>
                  <dd className={`font-semibold ${data.valid ? "text-success" : "text-danger"}`}>
                    {data.valid ? "Active" : `Revoked${data.revokedAt ? ` (${formatDate(data.revokedAt)})` : ""}`}
                  </dd>
                </div>
              </dl>

              {!data.valid && (
                <p className="mt-4 rounded-lg bg-danger-bg px-3.5 py-2.5 text-xs text-danger">
                  This ID card is no longer valid and should not be accepted for identification or facility access.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-border bg-surface-2/40 px-6 py-3 text-center text-[11px] text-muted">
          Verified live via Centra HR · Only public badge identity is displayed.
        </div>
      </div>
    </div>
  );
}

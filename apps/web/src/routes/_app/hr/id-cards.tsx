import { BLOOD_GROUPS, type BloodGroup, type IdCard } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import {
  CheckSquare,
  ExternalLink,
  IdCard as IdCardIcon,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { VirtualIdCard, printBatchIdCardsA4, printSingleIdCard, verifyUrlFor } from "@/components/VirtualIdCard";
import { EmptyState, FilterBar, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useHrIdCards, useRevokeIdCard, useUpsertIdCard } from "@/lib/hr-id-cards";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/id-cards")({ component: HrIdCardsStudio });

type CardFilter = "all" | "active" | "unissued" | "revoked";

function statusBadge(item: IdCard) {
  if (!item.card) return <Badge tone="warn">Not yet issued</Badge>;
  if (item.card.status === "revoked" || item.employeeStatus === "left") return <Badge tone="danger">Revoked</Badge>;
  return <Badge tone="ok">Issued</Badge>;
}

function HrIdCardsStudio() {
  const unit = useCurrentUnit();
  const [search, setSearch] = useState("");
  const [cardFilter, setCardFilter] = useState<CardFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [revoking, setRevoking] = useState(false);
  const [revokeReason, setRevokeReason] = useState("");

  // Form state for the currently selected employee
  const [bloodGroup, setBloodGroup] = useState<string>("");
  const [emergencyPhone, setEmergencyPhone] = useState<string>("");

  const { data, isLoading, error } = useHrIdCards({
    q: search.trim() || undefined,
    cardStatus: cardFilter,
  });
  const upsert = useUpsertIdCard();
  const revoke = useRevokeIdCard();

  const items = data?.items ?? [];

  const activeItem = useMemo(() => {
    if (!items.length) return null;
    return items.find((i) => i.employeeId === selectedId) ?? items[0];
  }, [items, selectedId]);

  useEffect(() => {
    if (!activeItem) return;
    setSelectedId(activeItem.employeeId);
    setBloodGroup(activeItem.card?.bloodGroup ?? "");
    setEmergencyPhone(activeItem.card?.emergencyPhone ?? "");
  }, [activeItem?.employeeId, activeItem?.card?.bloodGroup, activeItem?.card?.emergencyPhone]);

  const issuedInView = useMemo(() => items.filter((i) => i.card?.status === "active"), [items]);

  const selectedForBatch = useMemo(
    () => items.filter((i) => checkedIds.has(i.employeeId) && i.card),
    [items, checkedIds],
  );

  const toggleCheck = (employeeId: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  const toggleAllIssued = () => {
    if (selectedForBatch.length === issuedInView.length && issuedInView.length > 0) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(issuedInView.map((i) => i.employeeId)));
    }
  };

  const handleSave = async (reissue: boolean) => {
    if (!activeItem) return;
    try {
      await upsert.mutateAsync({
        employeeId: activeItem.employeeId,
        body: {
          bloodGroup: (bloodGroup || null) as BloodGroup | null,
          emergencyPhone: emergencyPhone.trim() || null,
          reissue,
        },
      });
      toast(
        !activeItem.card
          ? `Issued ID card for ${activeItem.fullName}`
          : reissue
            ? `Reissued ID card and rotated verification QR for ${activeItem.fullName}`
            : `Saved ID card details for ${activeItem.fullName}`,
      );
    } catch (e) {
      toast((e as Error).message || "Could not save ID card");
    }
  };

  const handleRevoke = async () => {
    if (!activeItem) return;
    try {
      await revoke.mutateAsync({
        employeeId: activeItem.employeeId,
        body: { reason: revokeReason.trim() },
      });
      toast(`Revoked ID card for ${activeItem.fullName}`);
      setRevoking(false);
      setRevokeReason("");
    } catch (e) {
      toast((e as Error).message || "Could not revoke ID card");
    }
  };

  if (data && !data.canManage) {
    return (
      <PageShell>
        <PageHeader icon={<IdCardIcon />} title="Staff ID Cards" subtitle="Issue, manage, revoke, and print CR80 virtual staff ID cards." />
        <PageBody flush maxWidth="xl">
          <EmptyState
            icon={<IdCardIcon className="h-8 w-8 text-muted" />}
            title="HR ID Card Studio"
            description="Managing and printing staff ID cards requires the HR officer or HR admin role. You can view your own virtual ID card under HR → My record."
          />
        </PageBody>
      </PageShell>
    );
  }

  // Live preview item reflecting unsaved blood group / emergency phone edits
  const previewItem: IdCard | null = activeItem
    ? {
        ...activeItem,
        card: activeItem.card
          ? {
              ...activeItem.card,
              bloodGroup: (bloodGroup || null) as BloodGroup | null,
              emergencyPhone: emergencyPhone.trim() || null,
            }
          : null,
      }
    : null;

  const verifyUrl = activeItem ? verifyUrlFor(activeItem) : null;

  return (
    <PageShell>
      <PageHeader
        icon={<IdCardIcon />}
        title="Staff ID Cards"
        subtitle={`Issue, manage, revoke, and print CR80 virtual staff ID cards${unit ? ` for ${unit.name}` : ""}.`}
        badge={<Badge>{items.length} staff</Badge>}
        actions={
          <Button
            variant="primary"
            size="sm"
            disabled={selectedForBatch.length === 0}
            onClick={() => printBatchIdCardsA4(selectedForBatch)}
          >
            <Printer className="h-3.5 w-3.5" />
            Print A4 batch ({selectedForBatch.length})
          </Button>
        }
      />

      <PageBody flush>
        {/* Filters Bar */}
        <FilterBar
          actions={
            <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5 text-xs">
              {(
                [
                  ["all", "All"],
                  ["active", "Issued"],
                  ["unissued", "Not yet issued"],
                  ["revoked", "Revoked"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCardFilter(key)}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    cardFilter === key ? "bg-surface text-text shadow-xs" : "text-muted hover:text-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, staff ID, title or department…"
              className="pl-9"
            />
          </div>
        </FilterBar>

        {isLoading && (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]" role="status" aria-label="Loading staff ID cards">
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
            <Skeleton className="h-72 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}

        {!isLoading && !error && (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
            {/* Left: Staff Roster (hairline divided, zero card soup) */}
            <section className="flex min-w-0 flex-col border-b border-border pb-6 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-8">
              <div className="flex items-center justify-between gap-2 border-b border-border/70 py-3">
                <button
                  type="button"
                  onClick={toggleAllIssued}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-text"
                  title="Select all issued cards for A4 batch printing"
                >
                  {selectedForBatch.length > 0 && selectedForBatch.length === issuedInView.length ? (
                    <CheckSquare className="h-4 w-4 text-accent" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                  Select issued
                </button>
                <span className="text-xs text-muted tabular-nums">{items.length} staff</span>
              </div>

              <div className="max-h-[640px] divide-y divide-border overflow-y-auto">
                {items.length === 0 ? (
                  <div className="py-8">
                    <EmptyState compact title="No staff match this filter." />
                  </div>
                ) : (
                  items.map((item) => {
                    const isSelected = activeItem?.employeeId === item.employeeId;
                    const isChecked = checkedIds.has(item.employeeId);
                    return (
                      <div
                        key={item.employeeId}
                        className={`flex items-center gap-3 px-2 py-3 transition-colors ${
                          isSelected ? "bg-accent/8" : "hover:bg-surface-2/50"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={!item.card}
                          onClick={() => toggleCheck(item.employeeId)}
                          className="shrink-0 text-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-30"
                          aria-label={`Select ${item.fullName} for batch print`}
                        >
                          {isChecked ? <CheckSquare className="h-4 w-4 text-accent" /> : <Square className="h-4 w-4" />}
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedId(item.employeeId)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-text">{item.fullName}</p>
                            <p className="truncate text-xs text-muted">
                              <span className="font-mono">{item.staffNumber}</span> · {item.jobTitle}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {item.entityName}
                              {item.departmentName ? ` · ${item.departmentName}` : ""}
                            </p>
                          </div>
                          <div className="shrink-0">{statusBadge(item)}</div>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Right: CR80 Studio & Controls */}
            <div className="min-w-0 space-y-6">
              {previewItem ? (
                <>
                  <FlatSection
                    title={previewItem.fullName}
                    badge={<span className="font-mono text-xs text-muted">{previewItem.staffNumber}</span>}
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        {previewItem.card && (
                          <Button variant="secondary" size="sm" onClick={() => printSingleIdCard(previewItem)}>
                            <Printer className="h-3.5 w-3.5" /> Print CR80
                          </Button>
                        )}
                        {verifyUrl && (
                          <a
                            href={verifyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-text hover:bg-surface-2"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Verify page
                          </a>
                        )}
                      </div>
                    }
                    padded
                  >
                    <p className="mb-4 text-xs text-muted">
                      {previewItem.jobTitle} · {previewItem.legalEntityName}
                    </p>
                    <VirtualIdCard item={previewItem} layout="both" />
                  </FlatSection>

                  <FlatSection
                    title="Card details & actions"
                    badge={statusBadge(previewItem)}
                    padded
                  >
                    <div className="space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Blood group" htmlFor="id-blood-group">
                          <Select
                            id="id-blood-group"
                            value={bloodGroup}
                            onChange={(e) => setBloodGroup(e.target.value)}
                          >
                            <option value="">Not recorded</option>
                            {BLOOD_GROUPS.map((bg) => (
                              <option key={bg} value={bg}>
                                {bg}
                              </option>
                            ))}
                          </Select>
                        </Field>

                        <Field label="Emergency phone number" htmlFor="id-emergency-phone" hint="Printed on the back of the card only">
                          <Input
                            id="id-emergency-phone"
                            value={emergencyPhone}
                            onChange={(e) => setEmergencyPhone(e.target.value)}
                            placeholder="e.g. +233 XX XXX XXXX"
                          />
                        </Field>
                      </div>

                      <p className="text-xs text-muted">
                        Blood group and emergency phone appear on the physical/virtual card back for emergencies and are{" "}
                        <strong>never exposed</strong> on the public QR verification page.
                      </p>

                      {previewItem.card?.status === "revoked" && (
                        <div className="rounded-lg border border-danger/30 bg-danger-bg px-3.5 py-2.5 text-xs text-danger">
                          <strong>Revoked</strong> on {previewItem.card.revokedAt?.slice(0, 10)}
                          {previewItem.card.revokeReason ? ` — ${previewItem.card.revokeReason}` : ""}. Reissue to generate a fresh active QR token.
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                        <div className="flex flex-wrap items-center gap-2">
                          {!previewItem.card ? (
                            <Button onClick={() => handleSave(false)} loading={upsert.isPending}>
                              <ShieldCheck className="h-4 w-4" /> Issue ID Card
                            </Button>
                          ) : (
                            <>
                              <Button onClick={() => handleSave(false)} loading={upsert.isPending}>
                                Save details
                              </Button>
                              <Button variant="secondary" onClick={() => handleSave(true)} disabled={upsert.isPending}>
                                <RefreshCw className="h-4 w-4" /> Reissue &amp; rotate QR
                              </Button>
                            </>
                          )}
                        </div>

                        {previewItem.card && previewItem.card.status === "active" && (
                          <Button variant="danger" size="sm" onClick={() => setRevoking(true)} disabled={revoke.isPending}>
                            <ShieldAlert className="h-3.5 w-3.5" /> Revoke card
                          </Button>
                        )}
                      </div>
                    </div>
                  </FlatSection>
                </>
              ) : (
                <EmptyState
                  icon={<IdCardIcon className="h-6 w-6" />}
                  title="No staff member selected"
                  description="Select a staff member on the left to preview, issue, edit, or print their virtual ID card."
                />
              )}
            </div>
          </div>
        )}

        {/* Revoke confirmation dialog */}
        <Dialog
          open={revoking}
          onOpenChange={setRevoking}
          size="sm"
          title="Revoke staff ID card"
          description={
            activeItem
              ? `Revoking ${activeItem.fullName}'s card immediately marks their verification QR code as Revoked.`
              : ""
          }
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setRevoking(false)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" onClick={handleRevoke} loading={revoke.isPending}>
                Confirm revoke
              </Button>
            </>
          }
        >
          <Field label="Reason (optional)" htmlFor="revoke-reason" hint="e.g. Lost card, damaged badge, or staff exit">
            <Input
              id="revoke-reason"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Lost badge"
            />
          </Field>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

import type { StandIn } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, UserCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/stand-ins")({ component: StandInsPage });

/** Who covers for whom while someone is away. */
function StandInsPage() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const standIns = useQuery({ queryKey: ["stand-ins"], queryFn: () => api("GET /api/stand-ins") });
  const colleagues = useQuery({ queryKey: ["colleagues"], queryFn: () => api("GET /api/colleagues") });
  return (
    <PageShell>
      <PageHeader icon={<UserCheck />} title="Stand-ins" />
      <PageBody>
        <StandInsPanel
          standIns={standIns.data?.standIns ?? []}
          isLoading={standIns.isLoading}
          error={standIns.error as Error | null}
          onAdd={() => setOpen(true)}
          onCancel={async (id) => {
            try {
              await api("POST /api/stand-ins/:id/cancel", { params: { id } });
              toast("Stand-in cancelled.");
              await qc.invalidateQueries({ queryKey: ["stand-ins"] });
            } catch (e) {
              toast((e as Error).message, "warn");
            }
          }}
        />
        <AddStandInDialog
          open={open}
          onOpenChange={setOpen}
          colleagues={colleagues.data?.people ?? []}
          myEmail={me?.email ?? ""}
          onSaved={async () => {
            toast("Stand-in added.");
            await qc.invalidateQueries({ queryKey: ["stand-ins"] });
          }}
        />
      </PageBody>
    </PageShell>
  );
}

function StandInsPanel({
  standIns,
  isLoading,
  error,
  onAdd,
  onCancel,
}: {
  standIns: StandIn[];
  isLoading: boolean;
  error: Error | null;
  onAdd: () => void;
  onCancel: (id: string) => Promise<void>;
}) {
  const stateTone = (s: StandIn["state"]): "ok" | "warn" | "neutral" | "danger" => {
    if (s === "active") return "ok";
    if (s === "planned") return "warn";
    return "neutral";
  };

  return (
    <Card>
      <CardHeader className="flex-wrap gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-[-0.01em]">Stand-ins</h2>
        </div>
        <Button size="sm" onClick={onAdd}>
          <Plus className="h-4 w-4" aria-hidden /> Add a stand-in
        </Button>
      </CardHeader>
      <CardBody className="p-0">
        {error && <p className="p-5 text-sm text-danger">{error.message}</p>}
        {isLoading && <p className="p-5 text-sm text-muted">Loading…</p>}
        {!isLoading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-5 py-3 font-medium">Away person</th>
                  <th className="px-3 py-3 font-medium">Stand-in</th>
                  <th className="px-3 py-3 font-medium">Dates</th>
                  <th className="px-3 py-3 font-medium">Note</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {standIns.map((s) => (
                  <tr key={s.id} className={cn("border-b border-border last:border-0", s.cancelled && "opacity-60")}>
                    <td className="px-5 py-3">
                      <div className="font-medium">{s.personName || s.person}</div>
                      {s.personName && <div className="text-xs text-muted">{s.person}</div>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium">{s.standInName || s.standIn}</div>
                      {s.standInName && <div className="text-xs text-muted">{s.standIn}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-muted">
                      {s.startsOn} → {s.endsOn}
                    </td>
                    <td className="px-3 py-3 text-muted">{s.note || "–"}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <Badge tone={stateTone(s.state)} className="capitalize">
                        {s.state}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      {!s.cancelled && s.state !== "ended" && (
                        <Button variant="secondary" size="sm" onClick={() => void onCancel(s.id)}>
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {!standIns.length && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">
                      No current or upcoming stand-ins.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function AddStandInDialog({
  open,
  onOpenChange,
  colleagues,
  myEmail,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  colleagues: { email: string; name: string; title: string }[];
  myEmail: string;
  onSaved: () => Promise<void>;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [person, setPerson] = useState(myEmail);
  const [standIn, setStandIn] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setPerson(myEmail || colleagues[0]?.email || "");
      setStandIn("");
      setStartsOn(today);
      setEndsOn(today);
      setNote("");
      setError("");
    }
  }, [open, myEmail, colleagues, today]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("POST /api/stand-ins", { body: { person, standIn, startsOn, endsOn, note } });
      onOpenChange(false);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a stand-in" description="Set someone to cover notices and approvals while a colleague is away (up to 3 months).">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Person who is away" htmlFor="si-person">
          <Select id="si-person" value={person} onChange={(e) => setPerson(e.target.value)}>
            {colleagues.map((c) => (
              <option key={c.email} value={c.email}>
                {c.name ? `${c.name} (${c.email})` : c.email}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Who stands in" htmlFor="si-standin">
          <Select id="si-standin" required value={standIn} onChange={(e) => setStandIn(e.target.value)}>
            <option value="">Choose a colleague…</option>
            {colleagues
              .filter((c) => c.email !== person)
              .map((c) => (
                <option key={c.email} value={c.email}>
                  {c.name ? `${c.name} (${c.email})` : c.email}
                </option>
              ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First day away" htmlFor="si-start">
            <Input id="si-start" type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Last day away" htmlFor="si-end">
            <Input id="si-end" type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)" htmlFor="si-note">
          <Input id="si-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Annual leave" />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Set stand-in"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

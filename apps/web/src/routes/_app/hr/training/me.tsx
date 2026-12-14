import type { Session } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { GraduationCap, Plus } from "lucide-react";
import { useState } from "react";
import { BookingList, CertificateList, ComplianceList, Empty, NeedList, RaiseNeed, when } from "@/components/hr/TrainingParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useMyTraining } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/training/me")({ component: MyTrainingPage });

/** My training: what I need and what I am booked on, my certificates, and what my team waits on me for. */
function MyTrainingPage() {
  const { data, isLoading, error } = useMyTraining();
  const [raising, setRaising] = useState(false);
  const [joining, setJoining] = useState<Session | null>(null);
  const waiting = (data?.toAgree.needs.length ?? 0) + (data?.toAgree.nominations.length ?? 0);
  const people = data ? [...(data.employeeId ? [{ id: data.employeeId, name: "Me" }] : []), ...data.team] : [];
  return (
    <PageShell>
      <PageHeader
        title="My training"
        subtitle="Ask for training, put yourself forward for sessions, and keep your certificates in date."
        badge={waiting > 0 ? <Badge tone="warn">{waiting} to decide</Badge> : undefined}
        actions={
          people.length > 0 ? (
            <Button size="sm" onClick={() => setRaising(true)}>
              <Plus className="h-4 w-4" /> Raise need
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<GraduationCap />} title="Loading your training…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="To decide" value={waiting} tone={waiting ? "warn" : "default"} />
              <MetricTile label="Training needs" value={data.needs.length} tone="accent" />
              <MetricTile label="Booked sessions" value={data.bookings.length} tone="default" />
              <MetricTile label="Certificates" value={data.certificates.length} tone="ok" />
            </StatStrip>

            {(data.team.length > 0 || waiting > 0) && (
              <FlatSection title="Waiting for you" badge={<Badge tone={waiting ? "warn" : "ok"}>{waiting} to decide</Badge>}>
                {waiting === 0 && <Empty>Nothing from your team right now.</Empty>}
                {data.toAgree.needs.length > 0 && <NeedList needs={data.toAgree.needs} showPerson empty="" />}
                {data.toAgree.nominations.length > 0 && <BookingList bookings={data.toAgree.nominations} showPerson empty="" />}
              </FlatSection>
            )}

            {data.mandatory.length > 0 && (
              <FlatSection title="Training you must hold" badge={<Badge>{data.mandatory.length}</Badge>}>
                <ComplianceList rows={data.mandatory} empty="" />
              </FlatSection>
            )}

            <FlatSection title="Your training needs" badge={<Badge>{data.needs.length}</Badge>}>
              <NeedList needs={data.needs} empty={data.employeeId ? "None yet. Raise one when there is training you need." : "Your sign-in is not linked to a staff record yet."} />
            </FlatSection>

            <FlatSection title="Your sessions" badge={<Badge>{data.bookings.length}</Badge>}>
              <BookingList bookings={data.bookings} empty="You are not booked on any sessions." />
            </FlatSection>

            <FlatSection title="Sessions coming up" badge={<Badge>{data.sessions.length}</Badge>}>
              {data.sessions.length === 0 ? (
                <Empty>No sessions are open to you at the moment.</Empty>
              ) : (
                <ul className="divide-y divide-border">
                  {data.sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                      <div>
                        <p className="font-medium text-text">{s.courseTitle}</p>
                        <p className="mt-0.5 text-muted">{[when(s), s.place, s.facilitator, s.seatsLeft !== null && `${s.seatsLeft} seat${s.seatsLeft === 1 ? "" : "s"} left`].filter(Boolean).join(" · ")}</p>
                      </div>
                      <Button size="sm" variant="secondary" disabled={s.seatsLeft === 0} onClick={() => setJoining(s)}>
                        Put me forward
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </FlatSection>

            <FlatSection title="Your certificates" badge={<Badge>{data.certificates.length}</Badge>}>
              <CertificateList certificates={data.certificates} empty="No certificates on file yet." />
            </FlatSection>

            {raising && <RaiseNeed people={people} courses={data.courses} onClose={() => setRaising(false)} />}
            {joining && <Nominate session={joining} onClose={() => setJoining(null)} />}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function Nominate({ session: s, onClose }: { session: Session; onClose: () => void }) {
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: () => api("POST /api/hr/training/sessions/:id/nominate", { params: { id: s.id }, body: { note } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr"] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Put yourself forward for ${s.courseTitle}`}
      description={`${when(s)}. Your line manager agrees it, and you are told when you have a place.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button loading={send.isPending} onClick={() => send.mutate()}>
            Send to line manager
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Why you would like to attend (optional)" htmlFor="nom-note">
          <Textarea id="nom-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
      </div>
    </Dialog>
  );
}

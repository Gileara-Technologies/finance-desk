import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { BookingList, CertificateList, ComplianceList, Empty, NeedList, RaiseNeed, when } from "@/components/hr/TrainingParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import type { Session } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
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
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My training</h1>
          <p className="mt-1 text-sm text-muted">Ask for training, put yourself forward for sessions, and keep your certificates in date.</p>
        </div>
        <div className="cx-actions">
          {people.length > 0 && (
            <Button onClick={() => setRaising(true)}>
              <Plus className="h-4 w-4" /> Raise a training need
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          {(data.team.length > 0 || waiting > 0) && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Waiting for you</CardTitle>
                <Badge tone={waiting ? "warn" : "ok"}>{waiting} to decide</Badge>
              </CardHeader>
              {waiting === 0 && <Empty>Nothing from your team right now.</Empty>}
              {data.toAgree.needs.length > 0 && <NeedList needs={data.toAgree.needs} showPerson empty="" />}
              {data.toAgree.nominations.length > 0 && <BookingList bookings={data.toAgree.nominations} showPerson empty="" />}
            </Card>
          )}
          {data.mandatory.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Training you must hold</CardTitle>
              </CardHeader>
              <ComplianceList rows={data.mandatory} empty="" />
            </Card>
          )}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Your training needs</CardTitle>
            </CardHeader>
            <NeedList needs={data.needs} empty={data.employeeId ? "None yet. Raise one when there is training you need." : "Your sign-in is not linked to a staff record yet."} />
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Your sessions</CardTitle>
            </CardHeader>
            <BookingList bookings={data.bookings} empty="You are not booked on any sessions." />
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Sessions coming up</CardTitle>
            </CardHeader>
            {data.sessions.length === 0 ? (
              <Empty>No sessions are open to you at the moment.</Empty>
            ) : (
              <ul>
                {data.sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
                    <div>
                      <p className="font-medium">{s.courseTitle}</p>
                      <p className="mt-0.5 text-sm text-muted">{[when(s), s.place, s.facilitator, s.seatsLeft !== null && `${s.seatsLeft} seat${s.seatsLeft === 1 ? "" : "s"} left`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <Button size="sm" variant="secondary" disabled={s.seatsLeft === 0} onClick={() => setJoining(s)}>
                      Put me forward
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Your certificates</CardTitle>
            </CardHeader>
            <CertificateList certificates={data.certificates} empty="No certificates on file yet." />
          </Card>
          {raising && <RaiseNeed people={people} courses={data.courses} onClose={() => setRaising(false)} />}
          {joining && <Nominate session={joining} onClose={() => setJoining(null)} />}
        </>
      )}
    </div>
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Put yourself forward for ${s.courseTitle}`} description={`${when(s)}. Your line manager agrees it, and you are told when you have a place.`}>
      <div className="grid gap-4">
        <Field label="Why you would like to attend (optional)" htmlFor="nom-note">
          <Textarea id="nom-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={send.isPending} onClick={() => send.mutate()}>
            Send to my line manager
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

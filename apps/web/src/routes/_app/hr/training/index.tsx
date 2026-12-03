import type { Course, Need, Session } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import { BookingList, BookPeople, ComplianceList, CourseForm, Empty, NeedList, RaiseNeed, SessionForm, when } from "@/components/hr/TrainingParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { useTrainingBoard } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/training/")({ component: TrainingBoardPage });

type Tab = "needs" | "sessions" | "courses" | "compliance";

/** HR's training: needs to plan, sessions and who is on them, courses, and mandatory-training compliance. */
function TrainingBoardPage() {
  const { data, isLoading, error } = useTrainingBoard();
  const [tab, setTab] = useState<Tab>("needs");
  const [course, setCourse] = useState<Course | "new" | null>(null);
  const [session, setSession] = useState<Session | "new" | null>(null);
  const [booking, setBooking] = useState<{ need: Need | null; session?: Session } | null>(null);
  const [raising, setRaising] = useState(false);
  const [gapsOnly, setGapsOnly] = useState(true);
  const toPlan = data?.needs.filter((n) => n.status === "agreed" || n.status === "raised").length ?? 0;
  const gaps = data?.compliance.filter((r) => r.status !== "ok").length ?? 0;
  const upcoming = data?.sessions.filter((s) => s.status === "scheduled").length ?? 0;
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "needs", label: "Needs to plan", count: toPlan },
    { key: "sessions", label: "Sessions", count: upcoming },
    { key: "courses", label: "Courses", count: data?.courses.length },
    { key: "compliance", label: "Mandatory training", count: gaps },
  ];
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Training</h1>
      <p className="mt-1 text-sm text-muted">Plan agreed training needs, schedule sessions, record attendance and certificates, and see who is missing mandatory training.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <div role="tablist" className="mt-6 flex flex-wrap gap-1 border-b border-border">
            {tabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === t.key ? "border-accent font-medium text-text" : "border-transparent text-muted hover:text-text")}>
                {t.label}
                {t.count ? <span className="ml-1.5 text-xs text-muted">{t.count}</span> : null}
              </button>
            ))}
          </div>

          {tab === "needs" && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Training needs</CardTitle>
                <Button size="sm" variant="secondary" onClick={() => setRaising(true)}>
                  <Plus className="h-4 w-4" /> Raise one
                </Button>
              </CardHeader>
              <NeedList needs={data.needs} showPerson empty="No training needs waiting. Needs come from people, their managers and reviews." onPlan={(n) => setBooking({ need: n })} />
            </Card>
          )}

          {tab === "sessions" && (
            <>
              <div className="mt-6 flex justify-end gap-2">
                <Button variant="secondary" disabled={!upcoming} onClick={() => setBooking({ need: null })}>
                  <UserPlus className="h-4 w-4" /> Book people
                </Button>
                <Button disabled={!data.courses.some((c) => c.can.edit && c.active)} onClick={() => setSession("new")}>
                  <Plus className="h-4 w-4" /> Schedule a session
                </Button>
              </div>
              {data.sessions.length === 0 && <p className="mt-4 text-sm text-muted">No sessions in the last three months or coming up.</p>}
              {data.sessions.map((s) => (
                <Card key={s.id} className="mt-4">
                  <CardHeader>
                    <div>
                      <CardTitle>{s.courseTitle}</CardTitle>
                      <p className="mt-0.5 text-sm text-muted">{[when(s), s.place, s.facilitator, s.entityName].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={s.status === "scheduled" ? "ok" : "neutral"}>{s.status === "scheduled" ? (s.capacity ? `${s.booked} of ${s.capacity} booked` : `${s.booked} booked`) : s.status === "done" ? "Held" : "Cancelled"}</Badge>
                      {s.can.book && (
                        <Button size="sm" variant="secondary" onClick={() => setBooking({ need: null, session: s })}>
                          <UserPlus className="h-4 w-4" /> Book
                        </Button>
                      )}
                      {s.can.edit && s.status !== "cancelled" && (
                        <Button size="sm" variant="secondary" aria-label="Change the session" onClick={() => setSession(s)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                  <BookingList bookings={s.bookings} showPerson empty="Nobody is booked yet." />
                </Card>
              ))}
            </>
          )}

          {tab === "courses" && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Courses</CardTitle>
                <Button size="sm" onClick={() => setCourse("new")}>
                  <Plus className="h-4 w-4" /> Add a course
                </Button>
              </CardHeader>
              {data.courses.length === 0 ? (
                <Empty>No courses yet. Add the training your companies run or buy in, and say which is mandatory.</Empty>
              ) : (
                <ul>
                  {data.courses.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
                      <div>
                        <p className="font-medium">{c.title}</p>
                        <p className="mt-0.5 text-sm text-muted">{[c.entityName, c.provider === "internal" ? "Run by our own people" : "Outside provider", c.providerName, c.validMonths ? `certificate lasts ${c.validMonths} month${c.validMonths === 1 ? "" : "s"}` : "does not lapse"].filter(Boolean).join(" · ")}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {c.mandatoryFor !== "none" && <Badge tone="warn">Mandatory: {c.mandatoryLabel}</Badge>}
                        {!c.active && <Badge>No longer offered</Badge>}
                        {c.can.edit && (
                          <Button size="sm" variant="secondary" aria-label={`Change ${c.title}`} onClick={() => setCourse(c)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {tab === "compliance" && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Mandatory training</CardTitle>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} /> Only gaps and lapsing certificates
                </label>
              </CardHeader>
              <ComplianceList rows={gapsOnly ? data.compliance.filter((r) => r.status !== "ok") : data.compliance} showPerson empty={data.compliance.length ? "Everyone holds the training they must hold." : data.courses.some((c) => c.active && c.mandatoryFor !== "none") ? "No one you keep records for falls under a mandatory course." : "No mandatory courses yet. Mark a course mandatory for a company, department or position."} />
            </Card>
          )}

          {course && <CourseForm course={course === "new" ? null : course} units={data.units} group={data.can.group} onClose={() => setCourse(null)} />}
          {session && <SessionForm session={session === "new" ? null : session} courses={data.courses} onClose={() => setSession(null)} />}
          {booking && <BookPeople sessions={booking.session ? [booking.session] : data.sessions} people={data.people} need={booking.need} onClose={() => setBooking(null)} />}
          {raising && <RaiseNeed people={data.people} courses={data.courses.filter((c) => c.active)} onClose={() => setRaising(false)} />}
        </>
      )}
    </div>
  );
}

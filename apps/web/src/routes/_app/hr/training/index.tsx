import { SectionTabs } from "@/components/ui/section-tabs";
import type { Course, Need, Session } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { GraduationCap, Pencil, Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import { BookingList, BookPeople, ComplianceList, CourseForm, Empty, NeedList, RaiseNeed, SessionForm, when } from "@/components/hr/TrainingParts";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
    <PageShell>
      <PageHeader
        title="Training"
        subtitle="Plan agreed training needs, schedule sessions, record attendance and certificates, and see who is missing mandatory training."
        tabs={
          data ? (
            <SectionTabs
              label="Training"
              items={tabs.map((t) => ({
                id: t.key,
                label: (
                  <>
                    {t.label}
                    {t.count ? <span className="ml-1.5 text-xs text-muted tabular-nums">{t.count}</span> : null}
                  </>
                ),
              }))}
              value={tab}
              onChange={setTab}
            />
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<GraduationCap />} title="Loading training board…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="Needs to plan" value={toPlan} tone={toPlan ? "warn" : "default"} onClick={() => setTab("needs")} />
              <MetricTile label="Upcoming sessions" value={upcoming} tone="accent" onClick={() => setTab("sessions")} />
              <MetricTile label="Courses" value={data.courses.length} tone="default" onClick={() => setTab("courses")} />
              <MetricTile label="Compliance gaps" value={gaps} tone={gaps ? "danger" : "ok"} onClick={() => setTab("compliance")} />
            </StatStrip>

            {tab === "needs" && (
              <FlatSection
                title="Training needs"
                badge={<Badge>{data.needs.length}</Badge>}
                action={
                  <Button size="sm" variant="secondary" onClick={() => setRaising(true)}>
                    <Plus className="h-4 w-4" /> Raise one
                  </Button>
                }
              >
                <NeedList needs={data.needs} showPerson empty="No training needs waiting. Needs come from people, their managers and reviews." onPlan={(n) => setBooking({ need: n })} />
              </FlatSection>
            )}

            {tab === "sessions" && (
              <>
                <FilterBar
                  actions={
                    <>
                      <Button size="sm" variant="secondary" disabled={!upcoming} onClick={() => setBooking({ need: null })}>
                        <UserPlus className="h-4 w-4" /> Book people
                      </Button>
                      <Button size="sm" disabled={!data.courses.some((c) => c.can.edit && c.active)} onClick={() => setSession("new")}>
                        <Plus className="h-4 w-4" /> Schedule session
                      </Button>
                    </>
                  }
                >
                  <span className="text-xs text-muted">
                    {data.sessions.length} session{data.sessions.length === 1 ? "" : "s"} in the last three months or coming up
                  </span>
                </FilterBar>
                {data.sessions.length === 0 ? (
                  <EmptyState compact icon={<GraduationCap />} title="No sessions in the last three months or coming up." />
                ) : (
                  data.sessions.map((s) => (
                    <FlatSection
                      key={s.id}
                      title={s.courseTitle}
                      badge={
                        <Badge tone={s.status === "scheduled" ? "ok" : "neutral"}>
                          {s.status === "scheduled" ? (s.capacity ? `${s.booked} of ${s.capacity} booked` : `${s.booked} booked`) : s.status === "done" ? "Held" : "Cancelled"}
                        </Badge>
                      }
                      action={
                        <>
                          {s.can.book && (
                            <Button size="sm" variant="secondary" onClick={() => setBooking({ need: null, session: s })}>
                              <UserPlus className="h-4 w-4" /> Book
                            </Button>
                          )}
                          {s.can.edit && s.status !== "cancelled" && (
                            <Button size="sm" variant="secondary" aria-label="Change the session" onClick={() => setSession(s)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </>
                      }
                    >
                      <p className="border-b border-border/60 py-2 text-xs text-muted">{[when(s), s.place, s.facilitator, s.entityName].filter(Boolean).join(" · ")}</p>
                      <BookingList bookings={s.bookings} showPerson empty="Nobody is booked yet." />
                    </FlatSection>
                  ))
                )}
              </>
            )}

            {tab === "courses" && (
              <FlatSection
                title="Courses"
                badge={<Badge>{data.courses.length}</Badge>}
                action={
                  <Button size="sm" onClick={() => setCourse("new")}>
                    <Plus className="h-4 w-4" /> Add course
                  </Button>
                }
              >
                {data.courses.length === 0 ? (
                  <Empty>No courses yet. Add the training your companies run or buy in, and say which is mandatory.</Empty>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.courses.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                        <div>
                          <p className="font-medium text-text">{c.title}</p>
                          <p className="mt-0.5 text-muted">
                            {[c.entityName, c.provider === "internal" ? "Run by our own people" : "Outside provider", c.providerName, c.validMonths ? `certificate lasts ${c.validMonths} month${c.validMonths === 1 ? "" : "s"}` : "does not lapse"]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {c.mandatoryFor !== "none" && <Badge tone="warn">Mandatory: {c.mandatoryLabel}</Badge>}
                          {!c.active && <Badge>No longer offered</Badge>}
                          {c.can.edit && (
                            <Button size="sm" variant="secondary" aria-label={`Change ${c.title}`} onClick={() => setCourse(c)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </FlatSection>
            )}

            {tab === "compliance" && (
              <>
                <FilterBar>
                  <label className="flex items-center gap-2 text-sm text-text">
                    <input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} /> Only gaps and lapsing certificates
                  </label>
                </FilterBar>
                <FlatSection title="Mandatory training" badge={<Badge tone={gaps ? "danger" : "ok"}>{gaps} gaps</Badge>}>
                  <ComplianceList
                    rows={gapsOnly ? data.compliance.filter((r) => r.status !== "ok") : data.compliance}
                    showPerson
                    empty={
                      data.compliance.length
                        ? "Everyone holds the training they must hold."
                        : data.courses.some((c) => c.active && c.mandatoryFor !== "none")
                          ? "No one you keep records for falls under a mandatory course."
                          : "No mandatory courses yet. Mark a course mandatory for a company, department or position."
                    }
                  />
                </FlatSection>
              </>
            )}

            {course && <CourseForm course={course === "new" ? null : course} units={data.units} group={data.can.group} onClose={() => setCourse(null)} />}
            {session && <SessionForm session={session === "new" ? null : session} courses={data.courses} onClose={() => setSession(null)} />}
            {booking && <BookPeople sessions={booking.session ? [booking.session] : data.sessions} people={data.people} need={booking.need} onClose={() => setBooking(null)} />}
            {raising && <RaiseNeed people={data.people} courses={data.courses.filter((c) => c.active)} onClose={() => setRaising(false)} />}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

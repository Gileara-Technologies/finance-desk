import { GOAL_STATUS_LABEL, GoalInput, GoalStatus, RATING_LABEL, RECOMMENDATION_LABEL, Recommendation, REVIEW_KIND_LABEL, REVIEW_STATUS_LABEL, type Goal, type Review } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { FlatSection } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day } from "@/lib/hr";

const STATUS_TONE = { self: "warn", manager: "warn", acknowledge: "warn", done: "ok", cancelled: "neutral" } as const;

export function ReviewStatus({ review }: { review: Review }) {
  return <Badge tone={STATUS_TONE[review.status]}>{REVIEW_STATUS_LABEL[review.status]}</Badge>;
}

const rating = (n: number | null) => (n ? `${n} of 5 · ${RATING_LABEL[n]}` : "");

/** One review, with the part this person is to write, if any. */
export function ReviewItem({ review: r, showPerson, actions }: { review: Review; showPerson?: boolean; actions?: ReactNode }) {
  const [writing, setWriting] = useState<"self" | "manager" | "acknowledge" | null>(null);
  const overdue = r.status !== "done" && r.status !== "cancelled" && r.dueOn < new Date().toISOString().slice(0, 10);
  return (
    <li className="border-b border-border px-5 py-4 text-sm last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2">
            {showPerson && (
              <Link to="/hr/people/$id" params={{ id: r.employeeId }} className="font-medium hover:underline">
                {r.employeeName}
              </Link>
            )}
            <span className={showPerson ? "" : "font-medium"}>{r.cycleTitle ?? REVIEW_KIND_LABEL[r.kind]}</span>
            <ReviewStatus review={r} />
            {overdue && <Badge tone="danger">Overdue</Badge>}
            {r.flowStatus && <Badge tone={r.flowStatus === "approved" ? "ok" : r.flowStatus === "declined" ? "danger" : "warn"}>Outcome {r.flowStatus === "pending" ? "waiting for approval" : r.flowStatus}</Badge>}
          </p>
          <p className="mt-1 text-muted">
            {showPerson && `${r.entityName} · `}Reviewer {r.reviewerName} · due {day(r.dueOn)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {r.can.self && (
            <Button size="sm" onClick={() => setWriting("self")}>
              Write your part
            </Button>
          )}
          {r.can.manager && (
            <Button size="sm" onClick={() => setWriting("manager")}>
              Write the review
            </Button>
          )}
          {r.can.acknowledge && (
            <Button size="sm" onClick={() => setWriting("acknowledge")}>
              Acknowledge
            </Button>
          )}
          {actions}
        </div>
      </div>
      {(r.selfComments || r.managerComments || r.employeeComment) && (
        <dl className="mt-3 grid gap-2 rounded-lg bg-surface-2 p-3">
          {r.selfComments && <Part label="Their own view" text={r.selfComments} extra={rating(r.selfRating)} />}
          {r.managerComments && <Part label="Reviewer" text={r.managerComments} extra={[rating(r.rating), r.recommendation && RECOMMENDATION_LABEL[r.recommendation]].filter(Boolean).join(" · ")} />}
          {r.trainingNeed && <Part label="Training they need" text={r.trainingNeed} />}
          {r.employeeComment && <Part label="Their comment" text={r.employeeComment} />}
        </dl>
      )}
      {writing && <Write review={r} part={writing} onClose={() => setWriting(null)} />}
    </li>
  );
}

function Part({ label, text, extra }: { label: string; text: string; extra?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">
        {label}
        {extra && ` · ${extra}`}
      </dt>
      <dd className="whitespace-pre-line">{text}</dd>
    </div>
  );
}

function Write({ review: r, part, onClose }: { review: Review; part: "self" | "manager" | "acknowledge"; onClose: () => void }) {
  const [comments, setComments] = useState("");
  const [score, setScore] = useState("");
  const [rec, setRec] = useState("");
  const [need, setNeed] = useState("");
  const qc = useQueryClient();
  const probation = r.kind.startsWith("probation");
  const save = useMutation({
    mutationFn: () => {
      const params = { id: r.id };
      if (part === "self") return api("POST /api/hr/reviews/:id/self", { params, body: { comments, rating: score ? Number(score) : null } });
      if (part === "manager") return api("POST /api/hr/reviews/:id/manager", { params, body: { comments, rating: Number(score), recommendation: (rec || null) as never, trainingNeed: need } });
      return api("POST /api/hr/reviews/:id/acknowledge", { params, body: { comment: comments } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr"] });
      onClose();
    },
  });
  const title = part === "self" ? "Your view of the period" : part === "manager" ? `Review of ${r.employeeName}` : "Acknowledge your review";
  const description =
    part === "self"
      ? `${r.cycleTitle ?? REVIEW_KIND_LABEL[r.kind]}. ${r.reviewerName} reviews it after you hand it in.`
      : part === "manager"
        ? `${REVIEW_KIND_LABEL[r.kind]}. ${r.employeeName} sees your review and acknowledges it.${r.kind === "probation_90" ? " Your recommendation goes through the probation approval chain." : ""}`
        : "Acknowledging says you have read it, not that you agree. Add a comment if you wish; it stays with the review.";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} description={description}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        {part === "manager" && r.selfComments && <p className="rounded-lg bg-surface-2 p-3 text-sm whitespace-pre-line">{r.selfComments}</p>}
        <Field label={part === "acknowledge" ? "Comment" : part === "self" ? "Your view" : "Your review"} htmlFor="w-text">
          <Textarea id="w-text" rows={6} value={comments} onChange={(e) => setComments(e.target.value)} />
        </Field>
        {part !== "acknowledge" && (
          <Field label={part === "self" ? "How you rate the period (optional)" : "Rating"} htmlFor="w-rating">
            <Select id="w-rating" value={score} onChange={(e) => setScore(e.target.value)}>
              <option value="">{part === "self" ? "None" : "Choose…"}</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} · {RATING_LABEL[n]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {part === "manager" && probation && (
          <Field label="Recommendation" htmlFor="w-rec">
            <Select id="w-rec" value={rec} onChange={(e) => setRec(e.target.value)}>
              <option value="">Choose…</option>
              {Recommendation.options.map((x) => (
                <option key={x} value={x}>
                  {RECOMMENDATION_LABEL[x]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {part === "manager" && (
          <Field label="Training they need (optional)" htmlFor="w-need" hint="It goes to HR as an agreed training need to plan.">
            <Input id="w-need" maxLength={500} value={need} onChange={(e) => setNeed(e.target.value)} />
          </Field>
        )}
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || (part !== "acknowledge" && !comments.trim()) || (part === "manager" && (!score || (probation && !rec)))}>
            {part === "acknowledge" ? "Acknowledge" : "Hand it in"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const GOAL_TONE = { open: "neutral", met: "ok", partly_met: "warn", missed: "danger", dropped: "neutral" } as const;

/** Goals, with adding for the people this person may set goals for. The add button sits in the header, beside the title. */
export function GoalList({ goals, people, showPerson, frame = "section" }: { goals: Goal[]; people: { id: string; name: string }[]; showPerson?: boolean; frame?: "section" | "inline" }) {
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  const add =
    people.length > 0 ? (
      <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
        <Plus className="h-4 w-4" /> Add a goal
      </Button>
    ) : null;
  const body = (
    <>
      {goals.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No goals yet.</p>}
      <ul>
        {goals.map((g) => (
          <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-border px-5 py-3 text-sm">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{g.title}</span>
                <Badge tone={GOAL_TONE[g.status]}>{GOAL_STATUS_LABEL[g.status]}</Badge>
                {g.weight > 0 && <span className="text-xs text-muted">{g.weight}%</span>}
              </p>
              <p className="mt-1 text-muted">
                {showPerson && `${g.employeeName} · `}
                {g.dueOn ? `Due ${day(g.dueOn)}` : "No date"}
                {g.progress && ` · ${g.progress}`}
              </p>
              {g.detail && <p className="mt-1 text-xs text-muted">{g.detail}</p>}
            </div>
            {g.can.edit && (
              <Button variant="ghost" size="icon" aria-label={`Change ${g.title}`} onClick={() => setEditing(g)}>
                <Pencil className="h-4 w-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editing && <GoalDialog goal={editing === "new" ? null : editing} people={people} onClose={() => setEditing(null)} />}
    </>
  );
  if (frame === "inline") {
    return (
      <>
        <div className="flex items-center justify-between gap-3 border-t border-border px-5 pt-3 pb-2">
          <p className="text-sm font-medium">Goals</p>
          {add}
        </div>
        {body}
      </>
    );
  }
  return (
    <FlatSection title="Goals" badge={<Badge>{goals.length}</Badge>} action={add}>
      {body}
    </FlatSection>
  );
}

function GoalDialog({ goal, people, onClose }: { goal: Goal | null; people: { id: string; name: string }[]; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(GoalInput),
    defaultValues: { employeeId: goal?.employeeId ?? people[0]?.id ?? "", cycleId: goal?.cycleId ?? "", title: goal?.title ?? "", detail: goal?.detail ?? "", weight: goal?.weight ?? 0, dueOn: goal?.dueOn ?? "", status: goal?.status ?? ("open" as const), progress: goal?.progress ?? "" },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: GoalInput) => (goal ? api("PUT /api/hr/goals/:id", { params: { id: goal.id }, body }) : api("POST /api/hr/goals", { body })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "perf"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={goal ? "Change the goal" : "Add a goal"} description="Goals are shared between the person and their manager; either can update them.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        {!goal && people.length > 1 && (
          <Field label="For" htmlFor="g-who">
            <Select id="g-who" {...form.register("employeeId")}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field label="Goal" htmlFor="g-title" error={e.title?.message}>
            <Input id="g-title" {...form.register("title")} />
          </Field>
        </div>
        <Field label="Due" htmlFor="g-due">
          <Input id="g-due" type="date" {...form.register("dueOn")} />
        </Field>
        <Field label="Weight (%)" htmlFor="g-weight" error={e.weight?.message}>
          <Input id="g-weight" type="number" min={0} max={100} {...form.register("weight")} />
        </Field>
        <Field label="Status" htmlFor="g-status">
          <Select id="g-status" {...form.register("status")}>
            {GoalStatus.options.map((s) => (
              <option key={s} value={s}>
                {GOAL_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Progress" htmlFor="g-progress">
          <Input id="g-progress" {...form.register("progress")} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Detail" htmlFor="g-detail">
            <Textarea id="g-detail" rows={3} {...form.register("detail")} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

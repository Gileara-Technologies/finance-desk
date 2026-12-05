import { PANEL_RECOMMENDATION_LABEL, PanelRecommendation, RATING_LABEL, ScoreInput, type Interview } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { api, pathFor, saveFile } from "@/lib/api";
import { day, hrKeys, useInterviews } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/interviews")({ component: Interviews });

/** The interviews this person sits on the panel for, and their scores. */
function Interviews() {
  const { data, isLoading, error } = useInterviews();
  const [scoring, setScoring] = useState<Interview | null>(null);
  const toDo = data?.interviews.filter((i) => !i.submittedAt) ?? [];
  const done = data?.interviews.filter((i) => i.submittedAt) ?? [];
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">My interviews</h1>
      <p className="mt-1 text-sm text-muted">Interviews HR has put you on the panel for. After each one, record a score and your notes; HR sees the panel's scores together.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <List title="To score" rows={toDo} empty="No interviews waiting for your score." onScore={setScoring} />
          {done.length > 0 && <List title="Scored" rows={done} empty="" onScore={setScoring} />}
        </>
      )}
      {scoring && <ScoreDialog interview={scoring} onClose={() => setScoring(null)} />}
    </div>
  );
}

function List({ title, rows, empty, onScore }: { title: string; rows: Interview[]; empty: string; onScore: (i: Interview) => void }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <span className="text-sm text-muted">{rows.length}</span>
      </CardHeader>
      {rows.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty}</p>}
      <ul>
        {rows.map((i) => (
          <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
            <div>
              <p className="font-medium">{i.candidate}</p>
              <p className="text-muted">
                {i.jobTitle}, {i.entityName}
                {i.interviewOn && ` · ${day(i.interviewOn)}`}
              </p>
              {i.submittedAt && (
                <p className="mt-1">
                  <Badge>
                    {i.score} of 5 · {i.recommendation && PANEL_RECOMMENDATION_LABEL[i.recommendation]}
                  </Badge>
                </p>
              )}
              {i.hasCv && <Cv interview={i} />}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant={i.submittedAt ? "secondary" : "primary"} onClick={() => onScore(i)}>
                {i.submittedAt ? "Change" : "Score"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Cv({ interview }: { interview: Interview }) {
  const open = useMutation({ mutationFn: () => saveFile(pathFor("/api/hr/applications/:id/cv", { id: interview.applicationId }), {}, `CV ${interview.candidate}`) });
  return (
    <p className="mt-1 text-xs">
      <button type="button" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => open.mutate()} disabled={open.isPending}>
        <FileText className="h-3.5 w-3.5" /> Their CV
      </button>
      {open.error && <span className="ml-2 text-danger">{open.error.message}</span>}
    </p>
  );
}

function ScoreDialog({ interview, onClose }: { interview: Interview; onClose: () => void }) {
  const [score, setScore] = useState(interview.score ? String(interview.score) : "");
  const [rec, setRec] = useState<PanelRecommendation>(interview.recommendation ?? "maybe");
  const [notes, setNotes] = useState(interview.notes);
  const [problem, setProblem] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: ScoreInput) => api("POST /api/hr/interviews/:id", { params: { id: interview.id }, body }),
    onSuccess: (d) => {
      qc.setQueryData(hrKeys.interviews, d);
      qc.invalidateQueries({ queryKey: ["hr", "recruit", "vacancy"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Your score for ${interview.candidate}`} description={`${interview.jobTitle}, ${interview.entityName}`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const body = { score, recommendation: rec, notes };
          const checked = ScoreInput.safeParse(body);
          if (!checked.success) return setProblem(checked.error.issues[0].message);
          setProblem("");
          save.mutate(body);
        }}
      >
        {interview.requirements && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">What the role needs</summary>
            <p className="mt-2 whitespace-pre-line">{interview.requirements}</p>
          </details>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Score" htmlFor="s-score">
            <Select id="s-score" value={score} onChange={(e) => setScore(e.target.value)}>
              <option value="">Choose</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}: {RATING_LABEL[n]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Your recommendation" htmlFor="s-rec">
            <Select id="s-rec" value={rec} onChange={(e) => setRec(e.target.value as PanelRecommendation)}>
              {PanelRecommendation.options.map((r) => (
                <option key={r} value={r}>
                  {PANEL_RECOMMENDATION_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="s-notes" hint="Strengths, concerns, and anything the panel should weigh">
          <Textarea id="s-notes" rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {(problem || save.error) && <p className="text-sm text-danger">{problem || save.error?.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save my score
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { appVersion, compareVersions, groupItems, lastSeen, longDate, markSeen, useReleases } from "@/lib/news";
import { useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/changes")({ component: Changes });

const KIND_TONE = { added: "text-success", changed: "text-accent", fixed: "text-warn" } as const;

/** Every version of Centra, newest first. Opening it counts as reading them. */
function Changes() {
  const email = useMe().data?.email ?? "";
  const { data: releases, isLoading } = useReleases();
  // What was new is judged from before this visit, then the visit marks everything read.
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    if (!email || !releases || seen !== null) return;
    setSeen(lastSeen(email));
    markSeen(email);
  }, [email, releases, seen]);
  const current = appVersion();

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">Changelog</p>
      <h1 className="text-2xl font-semibold">What's new</h1>
      <p className="mt-1 text-sm text-muted">Every version of Centra, newest first: what is new, what works better, and what was fixed.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {releases && releases.length === 0 && <p className="mt-6 text-sm text-muted">No release notes yet.</p>}
      <ol className="mt-6 grid gap-4 border-l border-border pl-5">
        {(releases ?? []).map((r) => (
          <li key={r.version} className="relative">
            <span className="absolute -left-[27px] top-5 h-3 w-3 rounded-full border-2 border-accent bg-surface" aria-hidden />
            <Card>
              <CardHeader className="items-start">
                <div>
                  <p className="text-xs text-muted">
                    {longDate(r.date)} · Version {r.version}
                  </p>
                  <h2 className="mt-1 text-lg font-semibold">{r.title || `Centra ${r.version}`}</h2>
                </div>
                <div className="flex gap-2">
                  {r.version === current && <Badge tone="ok">You have this</Badge>}
                  {seen !== null && (!seen || compareVersions(r.version, seen) > 0) && <Badge tone="warn">New</Badge>}
                </div>
              </CardHeader>
              <CardBody className="grid gap-4">
                {groupItems(r).map((g) => (
                  <section key={g.kind}>
                    <h3 className={cn("text-sm font-semibold", KIND_TONE[g.kind])}>{g.label}</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                      {g.items.map((i) => (
                        <li key={i.text}>{i.text}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </CardBody>
            </Card>
          </li>
        ))}
      </ol>
    </div>
  );
}

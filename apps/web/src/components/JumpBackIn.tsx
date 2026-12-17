// Home: what this person opened lately and what they use most.
import { Link } from "@tanstack/react-router";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { MODULES } from "@/lib/modules";
import { rank, useVisits, type Visit } from "@/lib/recent";
import { useMe } from "@/lib/session";

function List({ title, items }: { title: string; items: Visit[] }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-[11px] font-semibold text-muted">{title}</h3>
      <ul className="flex flex-col">
        {items.map((v) => (
          <li key={v.to}>
            <Link to={v.to} className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-surface-2">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: MODULES[v.module]?.accent }} aria-hidden="true" />
              <span className="truncate font-medium">{v.label}</span>
              <span className="ml-auto shrink-0 text-xs text-muted">{MODULES[v.module]?.sub || "Centra"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function JumpBackIn() {
  const me = useMe().data;
  const { recent, most } = rank(useVisits(me?.email ?? ""), 5);
  if (!recent.length) return null;
  return (
    <Card className="shrink-0">
      <CardHeader>
        <CardTitle>Jump back in</CardTitle>
        <span className="text-xs text-muted">On this device</span>
      </CardHeader>
      <CardBody className="grid gap-5 sm:grid-cols-2">
        <List title="Recently used" items={recent} />
        {most.length > 0 && <List title="Used most this month" items={most} />}
      </CardBody>
    </Card>
  );
}

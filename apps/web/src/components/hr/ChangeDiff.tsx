import { SELF_FIELD_LABEL, type DetailChange, type SelfField } from "@finance-desk/contracts";

/** What a detail change asks for: each field, from its old value to the new one. */
export function ChangeDiff({ change }: { change: DetailChange }) {
  return (
    <dl className="grid gap-1 text-sm">
      {(Object.keys(change.proposed) as SelfField[]).map((f) => (
        <div key={f} className="grid grid-cols-[8rem_1fr] gap-3">
          <dt className="text-muted">{SELF_FIELD_LABEL[f]}</dt>
          <dd>
            <span className="text-muted line-through">{change.before[f] || "empty"}</span> <span aria-hidden>→</span> <strong>{change.proposed[f] || "empty"}</strong>
          </dd>
        </div>
      ))}
    </dl>
  );
}

import type { IntakeUnitChoice } from "@finance-desk/contracts";
import { Field, Select } from "@/components/ui/field";

/** A new hire says which service unit or component unit they are joining. HR can change it when approving. */
export function IntakeUnitField({ units, value, onChange, id }: { units: IntakeUnitChoice[] | undefined; value: string; onChange: (id: string) => void; id: string }) {
  if (!units?.length) return null;
  const service = units.filter((u) => u.type === "service");
  const component = units.filter((u) => u.type === "component");
  return (
    <Field label="Unit you are joining" htmlFor={id} hint="Pick the service unit or component unit you will work in. HR confirms it.">
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not sure yet</option>
        {service.length > 0 && (
          <optgroup label="Service units">
            {service.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </optgroup>
        )}
        {component.length > 0 && (
          <optgroup label="Component units">
            {component.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </optgroup>
        )}
      </Select>
    </Field>
  );
}

import { CATEGORY_LABEL, type EmploymentCategory, type HrOptions } from "@finance-desk/contracts";
import type { FieldErrors, UseFormRegister, UseFormSetValue, UseFormWatch } from "react-hook-form";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type JobForm = { entityId: string; orgUnitId?: string | null; departmentCode?: string | null; positionId?: string | null; jobTitle: string; category: EmploymentCategory; workLocation?: string };

/** Where someone works and what they do: shared by "Add an employee" and "Record a job change". */
export function JobFields({ options, register, watch, setValue, errors }: { options: HrOptions; register: UseFormRegister<any>; watch: UseFormWatch<any>; setValue: UseFormSetValue<any>; errors: FieldErrors<JobForm> }) {
  const entityId = watch("entityId") as string;
  const orgUnits = options.orgUnits.filter((o) => o.entityId === entityId);
  const positions = options.positions.filter((p) => p.entityId === entityId);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Employing company or unit" htmlFor="entityId" error={errors.entityId?.message} className="sm:col-span-2">
        <Select id="entityId" aria-invalid={!!errors.entityId} {...register("entityId")}>
          <option value="">Choose…</option>
          {options.units
            .filter((u) => u.canAdd)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
        </Select>
      </Field>
      <Field label="Position" htmlFor="positionId" error={errors.positionId?.message} className="sm:col-span-2" hint={positions.length ? "Choosing a position fills in the job title" : "No positions in this company yet. HR adds them under Reporting lines."}>
        <Select
          id="positionId"
          disabled={!positions.length}
          {...register("positionId", {
            onChange: (e) => {
              const p = positions.find((x) => x.id === e.target.value);
              if (p) setValue("jobTitle", p.title, { shouldValidate: true });
            },
          })}
        >
          <option value="">None</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
              {p.grade ? ` (${p.grade})` : ""}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Job title" htmlFor="jobTitle" error={errors.jobTitle?.message}>
        <Input id="jobTitle" aria-invalid={!!errors.jobTitle} {...register("jobTitle")} />
      </Field>
      <Field label="Category" htmlFor="category" error={errors.category?.message}>
        <Select id="category" {...register("category")}>
          {(Object.keys(CATEGORY_LABEL) as EmploymentCategory[]).map((k) => (
            <option key={k} value={k}>
              {CATEGORY_LABEL[k]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Department" htmlFor="departmentCode" error={errors.departmentCode?.message}>
        <Select id="departmentCode" {...register("departmentCode")}>
          <option value="">None</option>
          {options.departments.map((d) => (
            <option key={d.code} value={d.code}>
              {d.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Org unit" htmlFor="orgUnitId" hint={orgUnits.length ? undefined : "No org units in this company yet"} error={errors.orgUnitId?.message}>
        <Select id="orgUnitId" disabled={!orgUnits.length} {...register("orgUnitId")}>
          <option value="">None</option>
          {orgUnits.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Work location" htmlFor="workLocation" className="sm:col-span-2" hint="For example: Accra head office">
        <Input id="workLocation" {...register("workLocation")} />
      </Field>
    </div>
  );
}

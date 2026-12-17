// Centra Organisation contracts: org chart, org units, leadership offices, reporting lines,
// approval chains and the restricted vault. Spread into endpoints in packages/contracts/src/index.ts.
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable();

// ---- Organisation structure (GET /api/org, units, offices, reporting lines) ----

export const OrgEntity = z
  .object({
    id: text,
    parentId: maybe,
    kind: z.enum(["holding", "subsidiary", "component"]),
    name: text,
    legalName: maybe.optional(),
    prefix: text,
    active: z.boolean(),
    sort: z.number(),
  })
  .passthrough();
export type OrgEntity = z.infer<typeof OrgEntity>;

export const OrgUnit = z
  .object({
    id: text,
    code: text,
    name: text,
    unitId: text,
    parentId: maybe,
    classification: text,
    reportsTo: text,
    active: z.boolean(),
  })
  .passthrough();
export type OrgUnit = z.infer<typeof OrgUnit>;

export const OrgDepartment = z
  .object({
    code: text,
    name: text,
    active: z.boolean(),
  })
  .passthrough();
export type OrgDepartment = z.infer<typeof OrgDepartment>;

export const OfficeHolder = z
  .object({
    email: text,
    name: text,
    title: text.optional(),
    since: text,
  })
  .passthrough();
export type OfficeHolder = z.infer<typeof OfficeHolder>;

export const OfficeNextHolder = z
  .object({
    email: text,
    name: text,
    from: text,
  })
  .passthrough();
export type OfficeNextHolder = z.infer<typeof OfficeNextHolder>;

export const OrgOffice = z
  .object({
    id: text,
    kind: text,
    title: text,
    unitId: text,
    orgUnitId: maybe,
    independent: z.boolean(),
    holder: OfficeHolder.nullable(),
    next: OfficeNextHolder.nullable(),
  })
  .passthrough();
export type OrgOffice = z.infer<typeof OrgOffice>;

export const OrgReportingLine = z
  .object({
    id: text,
    line: z.string(),
    functionName: text,
    since: text,
    email: text,
    name: text,
    title: text,
    manager: text,
    managerName: text,
  })
  .passthrough();
export type OrgReportingLine = z.infer<typeof OrgReportingLine>;

export const OrgPerson = z
  .object({
    email: text,
    name: text,
    title: text,
  })
  .passthrough();
export type OrgPerson = z.infer<typeof OrgPerson>;

export const OrgView = z
  .object({
    entities: z.array(OrgEntity),
    orgUnits: z.array(OrgUnit),
    departments: z.array(OrgDepartment),
    offices: z.array(OrgOffice),
    lines: z.array(OrgReportingLine),
    people: z.array(OrgPerson),
    keeps: z.array(text),
    officeKinds: z.record(text, text),
  })
  .passthrough();
export type OrgView = z.infer<typeof OrgView>;

export const SaveOrgUnitInput = z.object({
  id: text.optional(),
  unitId: text.min(1),
  name: text.min(2).max(80),
  code: text.min(2).max(24),
  classification: z.enum(["independent_office", "group_function", "business_unit", "department"]),
  parentId: text.nullable().optional(),
  reportsTo: text.max(40).optional(),
  active: z.boolean().optional(),
});
export type SaveOrgUnitInput = z.input<typeof SaveOrgUnitInput>;

export const AppointOfficeInput = z.object({
  email: text.min(1),
  startsOn: text.regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type AppointOfficeInput = z.input<typeof AppointOfficeInput>;

export const AddOfficeInput = z.object({
  unitId: text.min(1),
  title: text.min(3).max(80),
  orgUnitId: text.optional(),
});
export type AddOfficeInput = z.input<typeof AddOfficeInput>;

export const OfficeRef = z
  .object({
    id: text,
    kind: text,
    title: text,
    unitId: text,
  })
  .passthrough();
export type OfficeRef = z.infer<typeof OfficeRef>;

export const AssignOfficeResult = z
  .object({
    office: OfficeRef,
    holder: z.object({ email: text, name: text }).passthrough(),
    startsOn: text,
  })
  .passthrough();
export type AssignOfficeResult = z.infer<typeof AssignOfficeResult>;

export const VacateOfficeResult = z
  .object({
    office: OfficeRef,
  })
  .passthrough();
export type VacateOfficeResult = z.infer<typeof VacateOfficeResult>;

export const SetOrgLineInput = z.object({
  email: text.min(1),
  manager: text.min(1),
  line: z.enum(["operational", "functional"]),
  functionName: text.max(60).optional(),
  startsOn: text.regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type SetOrgLineInput = z.input<typeof SetOrgLineInput>;

export const SetOrgLineResult = z
  .object({
    line: text,
    person: z.object({ email: text, name: text }).passthrough(),
    manager: z.object({ email: text, name: text }).passthrough(),
    functionName: text,
    startsOn: text,
  })
  .passthrough();
export type SetOrgLineResult = z.infer<typeof SetOrgLineResult>;

export const EndOrgLineInput = z.object({
  email: text.min(1),
  line: z.enum(["operational", "functional"]),
});
export type EndOrgLineInput = z.input<typeof EndOrgLineInput>;

export const EndOrgLineResult = z
  .object({
    ended: z.boolean(),
    line: text,
  })
  .passthrough();
export type EndOrgLineResult = z.infer<typeof EndOrgLineResult>;

// ---- Approval chains (/api/approvals*) ----

export const ApprovalStepKind = z.enum(["initiate", "review", "recommend", "approve", "dual"]);
export type ApprovalStepKind = z.infer<typeof ApprovalStepKind>;

export const ApprovalChainStep = z
  .object({
    kind: ApprovalStepKind,
    who: z.array(text),
    label: text,
    key: text.optional(),
    note: text.optional(),
  })
  .passthrough();
export type ApprovalChainStep = z.infer<typeof ApprovalChainStep>;

export const ApprovalChainConditions = z
  .object({
    categories: z.array(text).optional(),
    budgeted: z.boolean().optional(),
    minAmount: text.optional(),
    maxAmount: text.optional(),
    minDays: z.number().optional(),
    flags: z.array(text).optional(),
    independentOffice: z.boolean().optional(),
  })
  .passthrough();
export type ApprovalChainConditions = z.infer<typeof ApprovalChainConditions>;

export const ApprovalChain = z
  .object({
    id: text,
    module: text,
    area: text,
    title: text,
    conditions: ApprovalChainConditions,
    steps: z.array(ApprovalChainStep),
    recordKeeper: text,
    sort: z.number(),
    active: z.boolean(),
  })
  .passthrough();
export type ApprovalChain = z.infer<typeof ApprovalChain>;

export const ApprovalAreaInfo = z
  .object({
    module: text,
    title: text,
  })
  .passthrough();
export type ApprovalAreaInfo = z.infer<typeof ApprovalAreaInfo>;

export const ApprovalRoleOption = z
  .object({
    id: text,
    label: text,
  })
  .passthrough();
export type ApprovalRoleOption = z.infer<typeof ApprovalRoleOption>;

export const ApprovalChainList = z
  .object({
    chains: z.array(ApprovalChain),
    areas: z.record(text, ApprovalAreaInfo),
    offices: z.record(text, text),
    roles: z.array(ApprovalRoleOption),
    editable: z.record(text, z.boolean()),
  })
  .passthrough();
export type ApprovalChainList = z.infer<typeof ApprovalChainList>;

export const SaveApprovalChainInput = z.object({
  area: text.min(1),
  title: text.min(3).max(100),
  steps: z.array(ApprovalChainStep).min(1).max(12),
  conditions: ApprovalChainConditions.optional(),
  recordKeeper: text.optional(),
  sort: z.number().optional(),
  active: z.boolean().optional(),
});
export type SaveApprovalChainInput = z.input<typeof SaveApprovalChainInput>;

export const ResolveApprovalInput = z.object({
  area: text.min(1),
  unitId: text.min(1),
  subject: text.optional(),
  facts: z
    .object({
      category: text.optional(),
      budgeted: z.boolean().optional(),
      amount: text.optional(),
      days: z.number().optional(),
      flags: z.array(text).optional(),
      independentOffice: z.boolean().optional(),
    })
    .passthrough()
    .optional(),
});
export type ResolveApprovalInput = z.input<typeof ResolveApprovalInput>;

export const ResolvedApprovalGroup = z
  .object({
    who: text,
    label: text,
    people: z.array(text),
    names: z.array(text).optional(),
  })
  .passthrough();
export type ResolvedApprovalGroup = z.infer<typeof ResolvedApprovalGroup>;

export const ResolvedApprovalStep = ApprovalChainStep.extend({
  groups: z.array(ResolvedApprovalGroup),
  unfilled: z.array(text),
}).passthrough();
export type ResolvedApprovalStep = z.infer<typeof ResolvedApprovalStep>;

export const ResolvedApprovalChain = z
  .object({
    chain: z
      .object({
        id: text,
        title: text,
        area: text,
        recordKeeper: text,
        recordKeeperLabel: text,
      })
      .passthrough(),
    steps: z.array(ResolvedApprovalStep),
  })
  .passthrough()
  .nullable();
export type ResolvedApprovalChain = z.infer<typeof ResolvedApprovalChain>;

export const ApprovalChainChange = z
  .object({
    id: text,
    before: ApprovalChain.nullable(),
    after: ApprovalChain,
    by: text,
    byName: text,
    at: text,
  })
  .passthrough();
export type ApprovalChainChange = z.infer<typeof ApprovalChainChange>;

export const ApprovalChainHistory = z
  .object({
    changes: z.array(ApprovalChainChange),
  })
  .passthrough();
export type ApprovalChainHistory = z.infer<typeof ApprovalChainHistory>;

// ---- Restricted vault (/api/vault*) ----

export const VaultField = z
  .object({
    key: text,
    label: text,
    tier: text,
    value: text,
  })
  .passthrough();
export type VaultField = z.infer<typeof VaultField>;

export const OpenVaultInput = z.object({
  email: text.min(1),
  reason: text.max(200).optional(),
});
export type OpenVaultInput = z.input<typeof OpenVaultInput>;

export const UpdateVaultInput = z.object({
  email: text.min(1),
  reason: text.max(200).optional(),
  fields: z.record(text, text),
});
export type UpdateVaultInput = z.input<typeof UpdateVaultInput>;

export const VaultRecord = z
  .object({
    person: z.object({ email: text, name: text }).passthrough().optional(),
    fields: z.array(VaultField),
    updatedAt: maybe,
    updatedBy: maybe.optional(),
    level: text.optional(),
  })
  .passthrough();
export type VaultRecord = z.infer<typeof VaultRecord>;

export const VaultGrant = z
  .object({
    email: text,
    name: text,
    title: text,
    grantedBy: text,
    grantedAt: text,
  })
  .passthrough();
export type VaultGrant = z.infer<typeof VaultGrant>;

export const VaultGrantList = z
  .object({
    grants: z.array(VaultGrant),
    canGrant: z.boolean(),
  })
  .passthrough();
export type VaultGrantList = z.infer<typeof VaultGrantList>;

export const VaultGrantInput = z.object({
  email: text.min(1),
});
export type VaultGrantInput = z.input<typeof VaultGrantInput>;

export const VaultGrantResult = z
  .object({
    granted: z.object({ email: text, name: text }).passthrough(),
  })
  .passthrough();
export type VaultGrantResult = z.infer<typeof VaultGrantResult>;

export const VaultRevokeResult = z
  .object({
    revoked: text,
  })
  .passthrough();
export type VaultRevokeResult = z.infer<typeof VaultRevokeResult>;

export const VaultAuditEntry = z
  .object({
    reader: text,
    readerName: text,
    subject: text,
    subjectName: text,
    action: text,
    fields: z.array(text),
    reason: text,
    at: text,
  })
  .passthrough();
export type VaultAuditEntry = z.infer<typeof VaultAuditEntry>;

export const VaultAudit = z
  .object({
    from: text,
    to: text,
    entries: z.array(VaultAuditEntry),
  })
  .passthrough();
export type VaultAudit = z.infer<typeof VaultAudit>;

/** Endpoints for Organisation, Approval Chains, and Restricted Vault. */
export const orgEndpoints = {
  "GET /api/org": { response: OrgView },
  "POST /api/org/units": { body: SaveOrgUnitInput, response: OrgUnit },
  "POST /api/org/offices": { body: AddOfficeInput, response: OfficeRef },
  "DELETE /api/org/offices/:id": { response: VacateOfficeResult },
  "PUT /api/org/offices/:id/holder": { body: AppointOfficeInput, response: AssignOfficeResult },
  "POST /api/org/offices/:id/vacate": { response: VacateOfficeResult },
  "PUT /api/org/lines": { body: SetOrgLineInput, response: SetOrgLineResult },
  "POST /api/org/lines/end": { body: EndOrgLineInput, response: EndOrgLineResult },
  "GET /api/approvals": { response: ApprovalChainList },
  "POST /api/approvals": { body: SaveApprovalChainInput, response: ApprovalChain },
  "POST /api/approvals/resolve": { body: ResolveApprovalInput, response: ResolvedApprovalChain },
  "PUT /api/approvals/:id": { body: SaveApprovalChainInput, response: ApprovalChain },
  "GET /api/approvals/:id/history": { response: ApprovalChainHistory },
  "POST /api/vault/open": { body: OpenVaultInput, response: VaultRecord },
  "PUT /api/vault/record": { body: UpdateVaultInput, response: VaultRecord },
  "GET /api/vault/grants": { response: VaultGrantList },
  "POST /api/vault/grants": { body: VaultGrantInput, response: VaultGrantResult },
  "POST /api/vault/grants/revoke": { body: VaultGrantInput, response: VaultRevokeResult },
  "GET /api/vault/audit": { response: VaultAudit },
} as const;

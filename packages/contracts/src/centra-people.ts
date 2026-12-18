// Contracts for People and access, Units, Colleagues, and Stand-ins (page #18).
import { z } from "zod";

// ---- People and access (/api/people*) ----

export const PeopleAccessRole = z.enum(["staff", "manager", "admin"]);
export type PeopleAccessRole = z.infer<typeof PeopleAccessRole>;

export const PeopleTeams = z.object({
  finance: z.boolean(),
  hr: z.boolean(),
  procurement: z.boolean(),
  inventory: z.boolean().optional().default(false),
  projects: z.boolean().optional().default(false),
});
export type PeopleTeams = z.infer<typeof PeopleTeams>;

export const PeopleUnitAccess = z
  .object({
    unitId: z.string(),
    role: PeopleAccessRole,
    teams: PeopleTeams,
  })
  .passthrough();
export type PeopleUnitAccess = z.infer<typeof PeopleUnitAccess>;

export const PersonLegacyRole = z
  .object({
    unitId: z.string(),
    role: z.string(),
  })
  .passthrough();

export const PersonModuleRole = z
  .object({
    unitId: z.string(),
    module: z.string(),
    role: z.string(),
  })
  .passthrough();

export const PersonEntry = z
  .object({
    email: z.string(),
    name: z.string(),
    title: z.string(),
    active: z.boolean(),
    lastSignIn: z.string().nullable(),
    roles: z.array(PersonLegacyRole),
    secondFactor: z.boolean(),
    secondFactorBoth: z.boolean().optional(),
    moduleRoles: z.array(PersonModuleRole),
    access: z.array(PeopleUnitAccess),
    developer: z.boolean(),
  })
  .passthrough();
export type PersonEntry = z.infer<typeof PersonEntry>;

export const RoleGuideItem = z
  .object({
    role: z.string(),
    label: z.string(),
    can: z.array(z.string()),
  })
  .passthrough();

export const ModuleRoleGuideItem = z
  .object({
    module: z.string(),
    role: z.string(),
    label: z.string(),
    does: z.string(),
  })
  .passthrough();

export const AccessGuideItem = z
  .object({
    key: z.string(),
    label: z.string(),
    can: z.array(z.string()),
  })
  .passthrough();
export type AccessGuideItem = z.infer<typeof AccessGuideItem>;

export const PeopleListResponse = z
  .object({
    people: z.array(PersonEntry),
    roles: z.array(RoleGuideItem),
    moduleRoles: z.array(ModuleRoleGuideItem),
    access: z.array(AccessGuideItem),
    canDeveloper: z.boolean(),
    unitModules: z
      .record(
        z.string(),
        z.object({
          finance: z.boolean(),
          hr: z.boolean(),
          procurement: z.boolean(),
          inventory: z.boolean(),
          projects: z.boolean(),
        }),
      )
      .optional(),
  })
  .passthrough();
export type PeopleListResponse = z.infer<typeof PeopleListResponse>;

export const GrantAccessInput = z.object({
  email: z.string(),
  unitId: z.string(),
  role: z.string(),
  name: z.string().optional(),
  title: z.string().optional(),
  teams: z
    .object({
      finance: z.boolean().optional(),
      hr: z.boolean().optional(),
      procurement: z.boolean().optional(),
      inventory: z.boolean().optional(),
      projects: z.boolean().optional(),
    })
    .optional(),
});
export type GrantAccessInput = z.infer<typeof GrantAccessInput>;

export const GrantAccessResponse = z
  .object({
    granted: z
      .object({
        email: z.string(),
        name: z.string(),
        title: z.string(),
        unitId: z.string(),
        role: PeopleAccessRole,
        teams: PeopleTeams,
        label: z.string(),
      })
      .passthrough(),
  })
  .passthrough();
export type GrantAccessResponse = z.infer<typeof GrantAccessResponse>;

export const RevokeAccessInput = z.object({
  email: z.string(),
  unitId: z.string(),
});
export type RevokeAccessInput = z.infer<typeof RevokeAccessInput>;

export const RevokeAccessResponse = z
  .object({
    revoked: z.object({ unitId: z.string(), email: z.string() }).passthrough(),
    removed: z.boolean(),
    remainingRoles: z.number(),
  })
  .passthrough();
export type RevokeAccessResponse = z.infer<typeof RevokeAccessResponse>;

export const GrantModuleRoleInput = z.object({
  email: z.string(),
  unitId: z.string(),
  module: z.string(),
  role: z.string(),
  name: z.string().optional(),
  title: z.string().optional(),
});
export type GrantModuleRoleInput = z.infer<typeof GrantModuleRoleInput>;

export const RevokeModuleRoleInput = z.object({
  email: z.string(),
  unitId: z.string(),
  module: z.string(),
});
export type RevokeModuleRoleInput = z.infer<typeof RevokeModuleRoleInput>;

export const RevokeModuleRoleResponse = z
  .object({
    revoked: z.object({ email: z.string(), unitId: z.string(), module: z.string() }).passthrough(),
    remainingRoles: z.number(),
  })
  .passthrough();
export type RevokeModuleRoleResponse = z.infer<typeof RevokeModuleRoleResponse>;

export const SetDeveloperInput = z.object({
  email: z.string(),
  on: z.boolean(),
  name: z.string().optional(),
  title: z.string().optional(),
});
export type SetDeveloperInput = z.infer<typeof SetDeveloperInput>;

export const SetDeveloperResponse = z
  .object({
    email: z.string(),
    developer: z.boolean(),
  })
  .passthrough();
export type SetDeveloperResponse = z.infer<typeof SetDeveloperResponse>;

export const UpdatePersonInput = z.object({
  email: z.string(),
  newEmail: z.string().optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  active: z.boolean().optional(),
});
export type UpdatePersonInput = z.infer<typeof UpdatePersonInput>;

export const UpdatePersonResponse = z
  .object({
    person: z
      .object({
        email: z.string(),
        name: z.string(),
        title: z.string(),
        active: z.boolean(),
      })
      .passthrough(),
  })
  .passthrough();
export type UpdatePersonResponse = z.infer<typeof UpdatePersonResponse>;

export const PeoplePhotosResponse = z
  .object({
    photos: z.record(z.string(), z.string()),
  })
  .passthrough();
export type PeoplePhotosResponse = z.infer<typeof PeoplePhotosResponse>;

export const PersonSession = z
  .object({
    id: z.string(),
    device: z.string(),
    kind: z.string(),
    appVersion: z.string(),
    signedInAt: z.string(),
    lastSeenAt: z.string(),
    expiresAt: z.string(),
    current: z.boolean(),
  })
  .passthrough();
export type PersonSession = z.infer<typeof PersonSession>;

export const PersonSessionsResponse = z
  .object({
    sessions: z.array(PersonSession),
  })
  .passthrough();
export type PersonSessionsResponse = z.infer<typeof PersonSessionsResponse>;

export const EndPersonSessionsInput = z.object({
  email: z.string(),
});
export type EndPersonSessionsInput = z.infer<typeof EndPersonSessionsInput>;

export const EndPersonSessionsResponse = z
  .object({
    ended: z.number(),
  })
  .passthrough();
export type EndPersonSessionsResponse = z.infer<typeof EndPersonSessionsResponse>;

export const RemoveSecondFactorInput = z.object({
  email: z.string(),
});
export type RemoveSecondFactorInput = z.infer<typeof RemoveSecondFactorInput>;

export const RemoveSecondFactorResponse = z
  .object({
    removed: z.boolean(),
  })
  .passthrough();
export type RemoveSecondFactorResponse = z.infer<typeof RemoveSecondFactorResponse>;

// ---- Units (/api/units*) ----

export const ManagedUnit = z
  .object({
    id: z.string(),
    parentId: z.string().nullable(),
    kind: z.enum(["holding", "subsidiary", "component"]),
    name: z.string(),
    legalName: z.string().nullable().optional(),
    prefix: z.string(),
    active: z.union([z.boolean(), z.number()]).optional(),
    role: z.string().nullable().optional(),
    path: z.array(z.string()).optional(),
  })
  .passthrough();
export type ManagedUnit = z.infer<typeof ManagedUnit>;

export const UnitsListResponse = z
  .object({
    units: z.array(ManagedUnit),
  })
  .passthrough();
export type UnitsListResponse = z.infer<typeof UnitsListResponse>;

export const CreateUnitInput = z.object({
  parentId: z.string(),
  name: z.string(),
  prefix: z.string(),
  legalName: z.string().nullable().optional(),
});
export type CreateUnitInput = z.infer<typeof CreateUnitInput>;

export const CreateUnitResponse = z
  .object({
    id: z.string(),
    parentId: z.string(),
    kind: z.enum(["holding", "subsidiary", "component"]),
    name: z.string(),
    legalName: z.string().nullable(),
    prefix: z.string(),
  })
  .passthrough();
export type CreateUnitResponse = z.infer<typeof CreateUnitResponse>;

export const UpdateUnitInput = z.object({
  name: z.string().optional(),
  active: z.boolean().optional(),
});
export type UpdateUnitInput = z.infer<typeof UpdateUnitInput>;

export const UpdateUnitResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    active: z.boolean(),
  })
  .passthrough();
export type UpdateUnitResponse = z.infer<typeof UpdateUnitResponse>;

export const SetUnitModuleInput = z.object({
  module: z.enum(["finance", "hr", "procurement", "inventory", "projects"]),
  enabled: z.boolean(),
});
export type SetUnitModuleInput = z.infer<typeof SetUnitModuleInput>;

export const SetUnitModuleResponse = z
  .object({
    unitId: z.string(),
    module: z.enum(["finance", "hr", "procurement", "inventory", "projects"]),
    enabled: z.boolean(),
  })
  .passthrough();
export type SetUnitModuleResponse = z.infer<typeof SetUnitModuleResponse>;

export const PutUnitAssetInput = z.object({
  contentType: z.string(),
  data: z.string(),
});
export type PutUnitAssetInput = z.infer<typeof PutUnitAssetInput>;

export const PutUnitAssetResponse = z
  .object({
    saved: z.string(),
  })
  .passthrough();
export type PutUnitAssetResponse = z.infer<typeof PutUnitAssetResponse>;

// ---- Colleagues & Stand-ins (/api/colleagues, /api/stand-ins*) ----

export const Colleague = z
  .object({
    email: z.string(),
    name: z.string(),
    title: z.string(),
    active: z.boolean(),
  })
  .passthrough();
export type Colleague = z.infer<typeof Colleague>;

export const ColleaguesResponse = z
  .object({
    people: z.array(Colleague),
  })
  .passthrough();
export type ColleaguesResponse = z.infer<typeof ColleaguesResponse>;

export const StandIn = z
  .object({
    id: z.string(),
    person: z.string(),
    personName: z.string(),
    standIn: z.string(),
    standInName: z.string(),
    startsOn: z.string(),
    endsOn: z.string(),
    note: z.string(),
    createdBy: z.string(),
    cancelled: z.boolean(),
    state: z.enum(["active", "planned", "ended", "cancelled"]),
  })
  .passthrough();
export type StandIn = z.infer<typeof StandIn>;

export const StandInsResponse = z
  .object({
    standIns: z.array(StandIn),
  })
  .passthrough();
export type StandInsResponse = z.infer<typeof StandInsResponse>;

export const CreateStandInInput = z.object({
  person: z.string().optional(),
  standIn: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  note: z.string().optional(),
});
export type CreateStandInInput = z.infer<typeof CreateStandInInput>;

export const peopleEndpoints = {
  "GET /api/people": { response: PeopleListResponse },
  "PUT /api/people": { body: GrantAccessInput, response: GrantAccessResponse },
  "POST /api/people/revoke": { body: RevokeAccessInput, response: RevokeAccessResponse },
  "PUT /api/people/modules": { body: GrantModuleRoleInput, response: GrantAccessResponse },
  "POST /api/people/modules/revoke": { body: RevokeModuleRoleInput, response: RevokeModuleRoleResponse },
  "POST /api/people/developer": { body: SetDeveloperInput, response: SetDeveloperResponse },
  "POST /api/people/update": { body: UpdatePersonInput, response: UpdatePersonResponse },
  "GET /api/people/photos": { response: PeoplePhotosResponse },
  "GET /api/people/sessions": { response: PersonSessionsResponse },
  "POST /api/people/sessions/end": { body: EndPersonSessionsInput, response: EndPersonSessionsResponse },
  "POST /api/people/second-factor/require": { body: z.object({ email: z.string(), required: z.boolean() }), response: z.object({ required: z.boolean() }) },
  "POST /api/people/second-factor/remove": { body: RemoveSecondFactorInput, response: RemoveSecondFactorResponse },
  "GET /api/units": { response: UnitsListResponse },
  "GET /api/units/removed": { response: UnitsListResponse },
  "POST /api/units": { body: CreateUnitInput, response: CreateUnitResponse },
  "PUT /api/units/:id": { body: UpdateUnitInput, response: UpdateUnitResponse },
  "PUT /api/units/:id/modules": { body: SetUnitModuleInput, response: SetUnitModuleResponse },
  "PUT /api/units/:id/assets/:name": { body: PutUnitAssetInput, response: PutUnitAssetResponse },
  "GET /api/colleagues": { response: ColleaguesResponse },
  "GET /api/stand-ins": { response: StandInsResponse },
  "POST /api/stand-ins": { body: CreateStandInInput, response: StandIn },
  "POST /api/stand-ins/:id/cancel": { response: StandIn },
} as const;

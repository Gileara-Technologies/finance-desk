// Centra Profile contracts: /api/me/* (profile, photo, onboarding, direct reports, private vault,
// passkeys, lock-screen push notices, authenticator app 2FA) and /api/sessions*. Spread into
// endpoints in packages/contracts/src/index.ts.
// Note: GET /api/me, GET/PUT /api/me/signature, and GET/POST/DELETE /api/me/templates* are
// already registered in packages/contracts/src/index.ts.
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable();

// ---- Profile, photo, onboarding, direct reports ----

export const DigestMode = z.enum(["instant", "daily"]);
export type DigestMode = z.infer<typeof DigestMode>;

export const NoticeChannel = z.enum(["email", "app"]);
export type NoticeChannel = z.infer<typeof NoticeChannel>;

/** PUT /api/me: update display name, job title, email digest mode, or per-category notice channels. */
export const UpdateProfileInput = z.object({
  name: text.max(120).optional(),
  title: text.max(80).optional(),
  digest: DigestMode.optional(),
  noticePrefs: z.record(text, NoticeChannel).optional(),
});
export type UpdateProfileInput = z.input<typeof UpdateProfileInput>;

/** Profile snapshot returned by PUT /api/me, PUT /api/me/photo, and POST /api/me/onboarded. */
export const ProfileSnapshot = z
  .object({
    email: text,
    name: text,
    title: text,
    digest: DigestMode,
    photoAt: maybe,
    hasSignature: z.boolean().optional(),
    noticePrefs: z.record(text, text).optional(),
    onboarded: z.boolean(),
    units: z.array(z.object({ id: text }).passthrough()).optional(),
  })
  .passthrough();
export type ProfileSnapshot = z.infer<typeof ProfileSnapshot>;

/** PUT /api/me/photo: a shrunk square PNG or JPEG as base64. */
export const PutPhotoInput = z.object({
  contentType: z.enum(["image/png", "image/jpeg"]),
  data: text.min(1).max(400_000),
});
export type PutPhotoInput = z.input<typeof PutPhotoInput>;

/** GET /api/me/reports: people who report directly to the signed-in person. */
export const DirectReport = z
  .object({
    email: text,
    name: text.optional().default(""),
    title: text.optional().default(""),
  })
  .passthrough();
export type DirectReport = z.infer<typeof DirectReport>;

export const MyDirectReports = z
  .object({
    reports: z.array(DirectReport),
  })
  .passthrough();
export type MyDirectReports = z.infer<typeof MyDirectReports>;

// ---- Restricted vault (GET/PUT /api/me/vault) ----

export const VaultTier = z.enum(["restricted", "hr_admin"]);
export type VaultTier = z.infer<typeof VaultTier>;

export const VaultField = z
  .object({
    key: text,
    label: text,
    tier: VaultTier,
    value: text,
  })
  .passthrough();
export type VaultField = z.infer<typeof VaultField>;

export const MyVault = z
  .object({
    fields: z.array(VaultField),
    updatedAt: maybe,
  })
  .passthrough();
export type MyVault = z.infer<typeof MyVault>;

export const SaveMyVaultInput = z.record(text, text);
export type SaveMyVaultInput = z.input<typeof SaveMyVaultInput>;

// ---- Passkeys (GET/POST /api/me/passkeys, POST /api/me/passkeys/options, DELETE /api/me/passkeys/:id) ----

export const PasskeyItem = z
  .object({
    id: text,
    name: text,
    createdAt: text,
    lastUsedAt: maybe,
  })
  .passthrough();
export type PasskeyItem = z.infer<typeof PasskeyItem>;

export const PasskeyList = z
  .object({
    passkeys: z.array(PasskeyItem),
  })
  .passthrough();
export type PasskeyList = z.infer<typeof PasskeyList>;

export const PasskeyOptions = z
  .object({
    options: z.record(text, z.unknown()),
    challengeId: text,
  })
  .passthrough();
export type PasskeyOptions = z.infer<typeof PasskeyOptions>;

export const RegisterPasskeyInput = z.object({
  challengeId: text.min(1),
  response: z.record(text, z.unknown()),
  name: text.max(60).optional(),
});
export type RegisterPasskeyInput = z.input<typeof RegisterPasskeyInput>;

// ---- Lock-screen push notices (GET/POST/DELETE /api/me/push, POST /api/me/push/test) ----

export const PushDevice = z
  .object({
    id: text,
    device: text,
    createdAt: text,
    lastOkAt: maybe,
  })
  .passthrough();
export type PushDevice = z.infer<typeof PushDevice>;

export const PushState = z
  .object({
    enabled: z.boolean(),
    key: text,
    devices: z.array(PushDevice),
  })
  .passthrough();
export type PushState = z.infer<typeof PushState>;

export const SubscribePushInput = z
  .object({
    endpoint: text.min(1),
  })
  .passthrough();
export type SubscribePushInput = z.input<typeof SubscribePushInput>;

export const UnsubscribePushInput = z.object({
  id: text.optional(),
  endpoint: text.optional(),
});
export type UnsubscribePushInput = z.input<typeof UnsubscribePushInput>;

export const PushTestResult = z
  .object({
    sent: z.boolean(),
  })
  .passthrough();
export type PushTestResult = z.infer<typeof PushTestResult>;

// ---- Authenticator app 2FA (/api/me/second-factor*) ----

export const SecondFactorState = z
  .object({
    enabled: z.boolean(),
    since: maybe,
    pending: z.boolean(),
    /** Sign-in asks for the emailed code and the app code together. */
    both: z.boolean().optional(),
    bothRequired: z.boolean().optional(),
  })
  .passthrough();
export type SecondFactorState = z.infer<typeof SecondFactorState>;

export const SecondFactorStart = z
  .object({
    secret: text,
    uri: text,
  })
  .passthrough();
export type SecondFactorStart = z.infer<typeof SecondFactorStart>;

export const ConfirmSecondFactorInput = z.object({
  code: text.min(1),
});
export type ConfirmSecondFactorInput = z.input<typeof ConfirmSecondFactorInput>;

export const RemoveSecondFactorInput = z.object({
  code: text.optional(),
});
export type RemoveSecondFactorInput = z.input<typeof RemoveSecondFactorInput>;

// ---- Active sessions (GET /api/sessions, POST /api/sessions/:id/end) ----

export const SessionItem = z
  .object({
    id: text,
    device: text,
    kind: text,
    appVersion: text,
    signedInAt: text,
    lastSeenAt: text,
    expiresAt: text,
    current: z.boolean(),
  })
  .passthrough();
export type SessionItem = z.infer<typeof SessionItem>;

export const SessionList = z
  .object({
    sessions: z.array(SessionItem),
  })
  .passthrough();
export type SessionList = z.infer<typeof SessionList>;

export const SessionEnded = z
  .object({
    ended: z.number(),
    signedOut: z.boolean().optional(),
  })
  .passthrough();
export type SessionEnded = z.infer<typeof SessionEnded>;

/** New endpoints for Profile and Sessions (not already in packages/contracts/src/index.ts). */
export const profileEndpoints = {
  "PUT /api/me": { body: UpdateProfileInput, response: ProfileSnapshot },
  "PUT /api/me/photo": { body: PutPhotoInput, response: ProfileSnapshot },
  "POST /api/me/onboarded": { response: ProfileSnapshot },
  "GET /api/me/reports": { response: MyDirectReports },
  "GET /api/me/vault": { response: MyVault },
  "PUT /api/me/vault": { body: SaveMyVaultInput, response: MyVault },
  "GET /api/me/passkeys": { response: PasskeyList },
  "POST /api/me/passkeys/options": { response: PasskeyOptions },
  "POST /api/me/passkeys": { body: RegisterPasskeyInput, response: PasskeyList },
  "DELETE /api/me/passkeys/:id": { response: PasskeyList },
  "GET /api/me/push": { response: PushState },
  "POST /api/me/push": { body: SubscribePushInput, response: PushState },
  "DELETE /api/me/push": { body: UnsubscribePushInput, response: PushState },
  "POST /api/me/push/test": { response: PushTestResult },
  "GET /api/me/second-factor": { response: SecondFactorState },
  "POST /api/me/second-factor/start": { response: SecondFactorStart },
  "POST /api/me/second-factor/confirm": { body: ConfirmSecondFactorInput, response: SecondFactorState },
  "POST /api/me/second-factor/both": { body: z.object({ on: z.boolean(), code: z.string().optional() }), response: SecondFactorState },
  "POST /api/me/second-factor/remove": { body: RemoveSecondFactorInput, response: SecondFactorState },
  "GET /api/sessions": { response: SessionList },
  "POST /api/sessions/:id/end": { response: SessionEnded },
} as const;

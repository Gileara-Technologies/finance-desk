# Centra Developer Sandbox & Clean-Reset Runbook

This guide covers how to run Centra locally with an isolated database, how to provision and deploy the Cloudflare `[env.sandbox]` environment without risking live production data, and how to safely wipe test data before cutting over to `v1.0.0`.

Moving work from the sandbox to production follows [RELEASING.md](RELEASING.md).

---

## 1. Local Development (Isolated Local D1)

Local runs use Wrangler's built-in local SQLite D1 emulator (`.wrangler/state/`) and never touch remote Cloudflare resources.

```bash
# 1. Apply all SQL migrations to your local D1 database
pnpm --filter @finance-desk/server exec wrangler d1 migrations apply finance-desk --local

# 2. Start the API server locally (http://localhost:8787)
pnpm --filter @finance-desk/server dev

# 3. In a second terminal, start the React web app (http://localhost:5173)
pnpm --filter @finance-desk/web dev
```

To test the amber sandbox banner locally, add `ENVIRONMENT="sandbox"` to `apps/server/.dev.vars` (gitignored) and restart `dev`.

---

## 2. Provision & Deploy Cloudflare `[env.sandbox]`

`apps/server/wrangler.toml` defines `[env.sandbox]` with its own Worker (`finance-desk-sandbox`), `workers_dev = true`, `routes = []` (never touches `centra.gileara.org` or `storage.gileara.org`), `ENVIRONMENT = "sandbox"`, and separate D1 and R2 bindings. When `ENVIRONMENT = "sandbox"`, `/health` returns `{"ok":true,"environment":"sandbox"}` and `AppShell` displays a permanent amber banner at the top of the UI.

### One-Time Provisioning (run from `apps/server`)

```bash
cd apps/server

# 1. Create the isolated sandbox D1 database
npx wrangler d1 create finance-desk-sandbox
# Copy the returned database_id into [[env.sandbox.d1_databases]] in apps/server/wrangler.toml

# 2. Create isolated sandbox R2 buckets
npx wrangler r2 bucket create centra-files-sandbox
npx wrangler r2 bucket create centra-backups-sandbox

# 3. Apply all migrations to the remote sandbox D1 database
npx wrangler d1 migrations apply finance-desk-sandbox --env sandbox --remote

# 4. (Optional) Set sandbox secrets if testing email / online payments
npx wrangler secret put RESEND_API_KEY --env sandbox
```

### Build & Deploy to Sandbox (run from repo root)

```bash
# Build the web app into apps/server/public
pnpm build:web

# Deploy ONLY the sandbox Worker (never touches production)
pnpm --filter @finance-desk/server exec wrangler deploy --env sandbox
```

After the first deploy, update `APP_URL` under `[env.sandbox.vars]` in `apps/server/wrangler.toml` to your `https://finance-desk-sandbox.<your-subdomain>.workers.dev` address and verify:

```bash
curl https://finance-desk-sandbox.<your-subdomain>.workers.dev/health
# Expected: {"ok":true,"environment":"sandbox"}
```

---

## 3. Production Data Clean-Reset (`v1.0.0` Cutover)

`scripts/reset-production-data.mjs` wipes all transactional, test, and audit/log records across Finance, HR, Procurement, Inventory, and Projects while **preserving** core configuration and access:

- **Preserved:** `d1_migrations`, `entities`, `org_units`, `departments`, `offices`, `office_holders`, `entity_modules`, `approval_chains`, `approval_rules`, `settings`, `users`, `memberships`, `module_roles`, `access_roles`, `user_photos`, `user_signatures`, `totp_factors`, `passkeys`, `vault_grants`, `proc_policy`, `leave_types`, `leave_policies`, `holidays`, `paye_bands`, `attendance_settings`, `hr_checklist_templates`, `inv_units`.
- **Immutability triggers:** All 14 triggers from `0047_security_hardening.sql` and `0048_projects.sql` are automatically dropped before `DELETE` and recreated verbatim immediately afterwards.

### Always Dry-Run First

```bash
# Preview preserved tables, wiped tables, triggers, and generated SQL (makes ZERO changes)
node scripts/reset-production-data.mjs --dry-run

# Optional: write the generated SQL to a file for manual inspection
node scripts/reset-production-data.mjs --dry-run --out reset-preview.sql
```

### Execute Only When Ready

```bash
# Test against your local D1 emulator first
node scripts/reset-production-data.mjs --confirm --local

# Wipe remote sandbox D1
node scripts/reset-production-data.mjs --confirm --remote --db finance-desk-sandbox --env sandbox

# Production v1.0.0 cutover (take a manual backup first!)
node scripts/reset-production-data.mjs --confirm --remote --db finance-desk
```

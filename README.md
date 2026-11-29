# Centra

Holdings finance for the AFH group. A Windows desktop app (Tauri 2), plus a small Cloudflare Worker with a D1 database. The Worker holds the one shared register. The product name is Centra. The repository and the server name remain `finance-desk` so existing installs and the live register are not broken.

- `packages/core` holds the Ghana invoice maths, ported from the earlier Python desk. VAT 15%, NHIL 2.5% and the GETFund levy 2.5% are each rounded on the taxable value, and withholding is 7.5%. It also validates input and draws the PDF with pdf-lib.
- `apps/server` is the Worker at `storage.gileara.org`. Its jobs:
  - sign-in with a one-time code emailed through Resend, for an exact list of approved emails
  - 12-hour sessions, stored only as hashes
  - a sign-in log that is kept for 6 months
  - the invoice register
  - atomic invoice numbering (`GIL-YYYY-NNN`)
- `apps/desktop` is the Tauri shell. It carries the invoice page (`ui/`), asks for the email and the code, keeps the session in Windows Credential Manager, and saves PDFs to `Documents\FinanceDesk\<Company>\`. The installer is per-machine and goes into Program Files.

No company details live in this repo. Settings, the catalogue, the logo and the approved emails are loaded into D1 from local files under `seed/private/`, which git ignores. `pnpm scan` fails if anything that looks like a TIN, a phone number or an account number gets committed.

## Develop

```powershell
pnpm install
pnpm test                       # core maths + PDF, server API against a local D1
pnpm scan                       # company-data leak check
cd apps/desktop/src-tauri; cargo test
```

Local end-to-end:

```powershell
# apps/server/.dev.vars (gitignored):
#   DEV_AUTH=1
#   ALLOWED_ORIGINS=http://127.0.0.1:5174,http://tauri.localhost
# Without RESEND_API_KEY, local sign-in codes are printed to the wrangler console.
cd apps/server; npx wrangler d1 migrations apply finance-desk --local; cd ../..
py seed/export-catalogue.py "C:/path/to/Ideaverse"
node scripts/seed.mjs --local
node scripts/seed.mjs --local --approve name.gileara@gmail.com
cd apps/server; npx wrangler dev --local          # http://127.0.0.1:8787
cd apps/desktop; $env:FD_SERVER="http://127.0.0.1:8787"; $env:FD_DEV_AUTH="1"; cargo tauri dev
```

The developer sign-in (`/auth/dev`) only answers when `DEV_AUTH=1` is set **and** the request is on localhost. Production never sets `DEV_AUTH`.

## Owner setup (one time)

1. **Resend.** At resend.com, add the domain `gileara.org` (Resend can write the DNS records into Cloudflare for you) and wait until it shows Verified. Then create an API key with sending access. Codes come from `Centra <no-reply@gileara.org>`; change `MAIL_FROM` in `apps/server/wrangler.toml` to use another address on the verified domain.
2. **Cloudflare.** Run these:
   ```powershell
   cd apps/server
   npx wrangler login
   npx wrangler d1 create finance-desk
   ```
   Put the printed `database_id` into `wrangler.toml`, then:
   ```powershell
   npx wrangler d1 migrations apply finance-desk --remote
   npx wrangler secret put RESEND_API_KEY
   npx wrangler deploy
   ```
   The deploy attaches the custom domain `storage.gileara.org`. The server already limits codes to one a minute and five an hour per address; a Cloudflare rate-limiting rule on `storage.gileara.org/auth/*` adds a per-IP limit.
3. **Seed:**
   ```powershell
   py seed/export-catalogue.py "C:/path/to/Ideaverse"
   node scripts/seed.mjs --remote
   node scripts/seed.mjs --remote --approve rodney.gileara@gmail.com julian.gileara@gmail.com amos.gileara@gmail.com finance.gileara@gmail.com
   ```
4. **Build the installer:**
   ```powershell
   cd apps/desktop
   cargo tauri build
   ```
   The installer lands in `src-tauri/target/release/bundle/nsis/`.

To remove someone: `node scripts/seed.mjs --remote --remove name.gileara@gmail.com`. Their sessions stop working at once.

## Licence

Apache-2.0. See `LICENSE`.

## Changelog

When a version is cut, add it at the top of `apps/desktop/ui/changelog.json` before the tag. Each item is `added`, `changed`, or `fixed`, in a sentence a person can read. The app shows that version once on startup, and keeps the full list under What's new. Do not put company data or internal notes there.

## Updates

Installed copies from 0.3.0 onward check GitHub Releases at startup. If a newer signed version exists, the app offers "Install and restart". Versions before 0.3.0 have no updater; install 0.3.0 once from the Releases page.

To publish an update, push a tag `vX.Y.Z` that matches `apps/desktop/src-tauri/tauri.conf.json`. GitHub Actions builds, signs and attaches `latest.json`. The signing key is a GitHub secret. A backup lives only on the owner's PC under `%USERPROFILE%\.finance-desk-keys\`. Losing that key and its password means existing installs can never auto-update again.

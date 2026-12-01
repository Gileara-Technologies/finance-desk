# Centra

Holdings finance for the AFH group. A desktop app for Windows, macOS and Linux (Tauri 2), plus a small Cloudflare Worker with a D1 database. The Worker holds the one shared register. The product name is Centra. The repository and the server name remain `finance-desk` so existing installs and the live register are not broken.

- `packages/core` holds the Ghana invoice maths, ported from the earlier Python desk. VAT 15%, NHIL 2.5% and the GETFund levy 2.5% are each rounded on the taxable value, and withholding is 7.5%. It also validates input and draws the PDF with pdf-lib.
- `apps/server` is the Worker at `storage.gileara.org`. Its jobs:
  - sign-in with a one-time code emailed through Resend, for an exact list of approved emails
  - 12-hour sessions, stored only as hashes
  - a sign-in log that is kept for 6 months
  - the invoice register
  - atomic invoice numbering (`GIL-YYYY-NNN`)
- `apps/desktop` is the Tauri shell. It carries the pages (`ui/`), asks for the email and the code, keeps the session in the system's credential store (Windows Credential Manager, the macOS Keychain, or GNOME Keyring/KWallet on Linux, with a private file as the fallback), and saves PDFs to `Documents/FinanceDesk/<Company>/`. On Windows the installer is per-machine and goes into Program Files.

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
   npx wrangler r2 bucket create centra-files
   npx wrangler secret put RESEND_API_KEY
   npx wrangler deploy
   ```
   The R2 bucket `centra-files` holds attachments (receipts, quotes, contracts). It is private: files are only served through the Worker, to people with a role on the record's unit. The deploy attaches the custom domain `storage.gileara.org`. The server already limits codes to one a minute and five an hour per address; a Cloudflare rate-limiting rule on `storage.gileara.org/auth/*` adds a per-IP limit.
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

## Web app (centra.gileara.org)

The same pages run in a browser. One Worker serves both: `storage.gileara.org` for the desktop app's API, and `centra.gileara.org` for the web app, whose pages and API share one origin.

- **Sign-in** is the same emailed code. The web session is an HttpOnly, Secure, SameSite=Strict cookie that page scripts cannot read; changes made with it must come from Centra's own pages. The desktop app keeps its Bearer token in the system credential store.
- **PDFs** download through the browser instead of saving under Documents.
- **Updates** need nothing: the web app is always the latest deploy. What's new still opens after sign-in.
- **Security headers** (a strict Content-Security-Policy, HSTS, no framing) are written to `_headers` by the build.

Deploy (one time: `npx wrangler login`):

```powershell
cd apps/server
npx wrangler d1 migrations apply finance-desk --remote
npx wrangler r2 bucket create centra-files   # once; the deploy fails if the bucket is missing
pnpm run deploy                  # builds the web app into ./public, then wrangler deploy
                                 # ("pnpm deploy" without "run" is a different, built-in pnpm command)
```

The deploy attaches `centra.gileara.org` as a custom domain (the zone must be on Cloudflare). Email links point at `APP_URL` in `wrangler.toml`.

**Daily digest.** A second cron trigger (`0 6 * * *`, 06:00 in Accra) sends one email to everyone who chose the digest under Profile. It is in `wrangler.toml`; nothing else to set up.

**Paying invoices online (Paystack).** Optional. Without a key, payment links answer "not set up" and nothing else changes.

```powershell
npx wrangler secret put PAYSTACK_SECRET_KEY              # the group's account, or the fallback
npx wrangler secret put PAYSTACK_SECRET_KEY_GILEARA      # a company with its own account: PAYSTACK_SECRET_KEY_<COMPANY ID>
```

In each Paystack dashboard, set the webhook URL to `https://centra.gileara.org/webhooks/paystack`. Paystack signs each call with the account's secret key; Centra checks the signature before recording anything. Use the test keys (`sk_test_...`) until a test payment has gone through end to end. Locally, `pnpm --filter @finance-desk/server dev` serves the web app at http://localhost:8787.

## Roadmap

`docs/ROADMAP.md` lists what Centra does, and what a group finance system should do next, in the order it is worth building.

## Changelog and What's new

`apps/desktop/ui/changelog.json` is the one record of what changed. Each release is:

```json
{ "version": "0.8.0", "date": "2026-11-30", "title": "A short headline",
  "items": [{ "kind": "added", "text": "One sentence a person can read." }] }
```

`kind` is `added` (shown as New), `changed` (Improved) or `fixed` (Fixed). Newest first. No company data or internal notes.

The same entry appears in four places:

1. **After sign-in**, a What's new dialog opens once per release for each person on that computer. Anyone who skipped versions sees all of them. Nobody sees it on the sign-in screen.
2. **The top bar** shows a dot on the What's new button until it has been read.
3. **Home** has a Latest update card.
4. **The What's new page** lists every release as a timeline.

The release workflow also turns the entry into the GitHub release notes, and into the notes the update dialog shows before someone installs. `pnpm test` fails if the changelog is out of order, malformed, or missing the version the app is built as.

## Releases and updates

Centra ships for:

| System | File | Updates itself |
| --- | --- | --- |
| Windows 10 and 11 | `Centra_X.Y.Z_x64-setup.exe` | yes |
| macOS 11+ (Apple silicon and Intel) | `Centra_X.Y.Z_universal.dmg` | yes |
| Ubuntu, Debian, Mint, Pop!_OS | `Centra_X.Y.Z_amd64.deb` | yes, asking for the admin password |
| Fedora, RHEL, openSUSE | `Centra-X.Y.Z-1.x86_64.rpm` | yes, asking for the admin password |
| Arch, Manjaro, EndeavourOS, any Linux | `Centra_X.Y.Z_amd64.AppImage`, or the attached `PKGBUILD` (`makepkg -si`) | AppImage yes |

To publish a release:

1. Bump the version in `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json` and `apps/desktop/src-tauri/Cargo.toml`.
2. Add the release at the top of `changelog.json`.
3. Check: `node scripts/release.mjs check X.Y.Z`.
4. Commit, then push a tag `vX.Y.Z`.

GitHub Actions (`.github/workflows/release.yml`) then runs the tests, refuses a tag that does not match the versions and changelog, builds on Windows, macOS and Linux, signs every build with the update key, writes `latest.json` for all platforms, attaches the Arch `PKGBUILD`, and publishes. Installed copies check `latest.json` at startup without holding up the window, and offer the update in a dialog with its notes.

CI (`.github/workflows/ci.yml`) also compiles and tests the desktop shell on all three systems for every push.

The update signing key is a GitHub secret. A backup lives only on the owner's PC under `%USERPROFILE%\.finance-desk-keys\`. Losing that key and its password means existing installs can never auto-update again.

**macOS signing.** Builds are signed ad hoc, so the first launch needs right-click, Open. To remove that step, add an Apple Developer ID certificate and notarisation as the secrets `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`, pass them to the macOS build step, and set `bundle.macOS.signingIdentity` to the identity.

**Building locally** (`cd apps/desktop`):

```powershell
cargo tauri build                                   # Windows: NSIS installer
```

```bash
cargo tauri build --bundles deb,rpm,appimage        # Linux; needs libwebkit2gtk-4.1-dev, librsvg2-dev, patchelf
cargo tauri build --target universal-apple-darwin --bundles app,dmg   # macOS
```

Versions before 0.3.0 have no updater; install 0.3.0 or later once from the Releases page.

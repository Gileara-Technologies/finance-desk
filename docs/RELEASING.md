# Releasing: Sandbox → main → Production

Production is `centra.gileara.org` and `storage.gileara.org`. The sandbox is the `finance-desk-sandbox` Worker with its own database and buckets ([SANDBOX.md](SANDBOX.md)). Commands are run from `apps/server` unless stated.

## Branches

1. Work on a branch such as `sandbox/next-gen`. Never commit straight to `main`.
2. `main` changes only by pull request, with CI green.
3. Only commits already on `main` are released. `deploy-web.yml` and `release.yml` refuse anything else.

## Sandbox

Merging a pull request into `sandbox/next-gen` deploys the sandbox by itself (`deploy-sandbox.yml`): it runs the tests, applies new migrations to the sandbox database, deploys, and checks `/health`. It uses the `sandbox` environment in the repository settings, which can hold its own Cloudflare token limited to the sandbox. The steps below are for deploying from a branch before it is merged.

4. Deploy the sandbox from your branch (repo root):

```powershell
pnpm build:web
pnpm --filter @finance-desk/server exec wrangler deploy --env sandbox
```

5. Always pass `--env sandbox`. Without it, wrangler targets production.
6. Before opening the pull request, check on the sandbox:
   - `/health` answers `{"ok":true,"environment":"sandbox"}` and the amber banner shows.
   - You can sign in.
   - The screens and permissions you changed work, for a person who should have access and one who should not.

## Migrations

7. Additive only: new tables, new columns with a default, new indexes. Do not drop, rename or rewrite in the same release that stops using something; do it in a later one.
8. Never edit a migration that has been applied anywhere. Add a new one.
9. Apply to the sandbox first and test there:

```powershell
pnpm exec wrangler d1 migrations apply finance-desk-sandbox --env sandbox --remote
```

10. Before tagging, back up the production database. Keep the file off the repository (it holds company data) and note the time:

```powershell
pnpm exec wrangler d1 export finance-desk --remote --output "$HOME\centra-before-release.sql"
```

## Keep the two apart

11. Never copy sandbox data into production, or production data into the sandbox.
12. Never copy secrets between them. Set each with `wrangler secret put`, with `--env sandbox` for the sandbox. Use test keys there (payments, email).
13. Never put `DEV_AUTH` or `ENVIRONMENT = "sandbox"` in the top level of `wrangler.toml`, and never commit `.dev.vars`.
14. `node scripts/check-release-safety.mjs` (repo root) checks rule 13 and that the two share no database, bucket or route. CI and both release workflows run it.

## Releasing

15. Only the owner tags. Tag a commit on `main`, after the backup:

```powershell
git switch main
```

```powershell
git pull --ff-only
```

```powershell
node scripts/release.mjs check X.Y.Z
```

```powershell
git tag vX.Y.Z
```

```powershell
git push origin vX.Y.Z
```

16. The tag deploys the web app and server, and builds the desktop release. Approve the `production` deployment when GitHub asks.
17. Never run `wrangler deploy` (or `pnpm deploy`) for production by hand. Production is deployed only by GitHub Actions.
18. After the deploy, check `/health` shows `"environment":"production"`, there is no amber banner, and you can sign in.

## Rolling back

19. Code: list the deployments, then go back to the last good version. This does not undo migrations, which is why they must be additive.

```powershell
pnpm exec wrangler deployments list --name finance-desk
```

```powershell
pnpm exec wrangler rollback <version-id> --name finance-desk
```

20. Then revert the bad change on `main` by pull request, so the next release does not bring it back.
21. Data, only if a migration or a bug damaged it: D1 Time Travel restores the whole database to a moment, and **everything written after that moment is lost**. Look up the point first, then restore:

```powershell
pnpm exec wrangler d1 time-travel info finance-desk --timestamp "2026-01-31T09:00:00Z"
```

```powershell
pnpm exec wrangler d1 time-travel restore finance-desk --timestamp "2026-01-31T09:00:00Z"
```

For older points, restore a nightly backup into a new, empty database (`scripts/restore-backup.mjs`).

## GitHub settings the owner must turn on

The workflow checks can be edited on a branch, and "Run workflow" uses the branch's own copy. These settings are what actually enforce the rules.

22. **Settings → Branches → add a rule for `main`:** require a pull request, require the status checks `test` and the three `Desktop on …` checks, block force pushes and deletions, and do not allow bypassing.
23. **Settings → Environments → `production`:**
    - Add a required reviewer (the owner).
    - Under "Deployment branches and tags", allow only the branch `main` and tags `v*`.
    - Keep `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as secrets of this environment, not of the repository.
24. **Settings → Rules → Rulesets → tag rule for `v*`:** only the owner may create, move or delete these tags.

Some of these need a paid GitHub plan on a private repository. If one is not available, rule 15 rests on people following it.

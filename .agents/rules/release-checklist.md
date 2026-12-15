---
trigger: model_decision
description: Pre-release checklist for bumping versions, tagging, and deploying Centra (finance-desk). Apply whenever preparing a release, bumping versions, or pushing a git tag.
---

# Centra Release & Deployment Checklist

Before committing a version bump, creating a `v*` git tag, or pushing a release:

1. **Sync ALL version files together (including `Cargo.lock`):**
   - `apps/desktop/package.json`
   - `apps/desktop/src-tauri/tauri.conf.json`
   - `apps/desktop/src-tauri/Cargo.toml`
   - `apps/desktop/ui/changelog.json` (new version entry at the top)
   - Run `cargo update --offline --workspace --manifest-path apps/desktop/src-tauri/Cargo.toml` so `apps/desktop/src-tauri/Cargo.lock` matches `Cargo.toml` (CI runs `cargo test --locked` and will fail if `Cargo.lock` is stale).
2. **Run the official release gate before tagging:**
   - `node scripts/release.mjs check "<version>"` — must output `v<version> is ready: versions agree and the changelog is in order.`
3. **Edit tracked UI sources, not generated output:**
   - `apps/desktop/ui/sw.js` is the tracked source of the Service Worker (`apps/server/public/sw.js` is copied from it by `apps/desktop/build-ui.mjs`).
4. **Verify tests and data scan before pushing the tag:**
   - `pnpm --filter @finance-desk/desktop test`
   - `pnpm --filter @finance-desk/server test` (or all affected suites whenever auth, email rules, or HR contracts change)
   - `node scripts/scan-company-data.mjs`

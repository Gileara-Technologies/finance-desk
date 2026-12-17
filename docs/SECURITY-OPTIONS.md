# Security options for Centra, ranked

This is the written answer to item 12 ("explore security options"). It is a list to choose from, not a build. Nothing here has been changed in the app.

## What is already in place

Read from the code, so this list does not repeat it:

- Sign-in by a one-time email code with a minimum gap, an attempt cap and an hourly cap, or by passkey (`apps/server/src/passkeys.ts`, user verification required).
- Sessions last 12 hours; only a hash of the token is stored; the web app keeps it in an HttpOnly, Secure, SameSite=Strict cookie.
- Rate limiting on sign-in and other sensitive routes (`apps/server/src/ratelimit.ts`).
- Roles per company and per module, checked on the server for every route.
- An activity log for changes, and database triggers that make the stock ledger and audit tables append-only (migration 0047).
- Approval chains that stop a person approving their own request.

## Ranked options

Rank is by how much risk it removes for the effort and the disruption to staff. "Needs you" marks a choice only you can make.

| # | Option | What it protects against | Effort | Disruption | Notes |
|---|--------|--------------------------|--------|------------|-------|
| 1 | Require a passkey (or a second step) for Admin, HR officer, Finance and Procurement team roles | A stolen mailbox giving someone the books, pay or supplier bank details | Small: passkeys already exist; add a "this role must sign in with a passkey" check | Only the people holding those roles | Needs you: which roles. Keep email code as the fallback for everyone else. |
| 2 | A sign-in and device list for each person, with "sign out everywhere" | A lost laptop or a session left open | Small: sessions already record agent and last seen | None | Also lets an admin end a leaver's sessions in one click. |
| 3 | Re-ask for the passkey or a code before the riskiest actions (changing a supplier's bank details, releasing a payment, changing a person's pay, changing roles) | Someone using an unlocked screen, or a hijacked session | Medium: one "recent sign-in" check on a short list of routes | A prompt on those actions only | The supplier bank-detail check already needs a second person; this adds the person's own proof. |
| 4 | Alert the owner by email on unusual events: a new device, a role change, a bank-detail change, many failed codes | Quiet misuse that nobody notices for weeks | Small to medium: the activity log already records most of these | None | Needs you: who gets the alerts. |
| 5 | Shorter sessions for sensitive roles (for example 2 hours idle) and idle timeout on the web app | Walk-away exposure | Small | Some re-sign-ins | Sessions are 12 hours today for everyone. |
| 6 | Restrict sign-in by company email domain or an approved list per company | Sign-in by someone who is not staff | Small: an approved list already exists | None | Check it is enforced for every company, not only at invitation. |
| 7 | Encrypt the most sensitive personal fields at rest (bank accounts, tax and pension numbers, emergency contacts) with a key held outside the database | A database export or backup leaking | Medium to large: key management and a migration | None for users | Cloudflare already encrypts storage; this protects against a leak of the data itself. Worth doing before payroll is built. |
| 8 | Backups: test a restore on a schedule and keep one copy outside Cloudflare | Loss of the data, ransomware-style damage | Small to medium | None | Backups exist (`apps/server/src/backups.ts`); a tested restore is what is missing. |
| 9 | Per-person access review every quarter: a screen listing who holds which role, for a manager to confirm or remove | Roles that outlive the job | Small | A quarterly task | Fits the unified roles model well. |
| 10 | Data retention rules: how long applicants, leavers and old documents are kept, then removed | Holding data longer than needed (Ghana Data Protection Act 2012) | Medium | None | Needs you, and probably advice: the periods are a legal question. |
| 11 | Content Security Policy and security headers review on the web app | Injected scripts | Small | None | Cheap to do alongside the next web release. |
| 12 | An outside penetration test before 1.0 is announced widely | Anything this list missed | Cost is the main factor | None | Best done after options 1 to 5 so the report is about what remains. |

## Suggested first release

Options 1, 2, 4 and 5 together: they are small, build on what exists, and cover the three realistic risks for a company this size (a stolen mailbox, a lost laptop, and a quiet misuse that goes unseen). Option 8 (a tested restore) is a good hour of work and should happen regardless.

## Decisions for you

1. Which roles must use a passkey (option 1)?
2. Who receives the alert emails (option 4)?
3. Is a 2 hour idle limit acceptable for Finance and HR roles (option 5)?

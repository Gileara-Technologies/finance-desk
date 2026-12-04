# Owner steps for 0.16

What only the owner can do, because it needs the Cloudflare account. Do them in this order. Each
step says what to type, where, and how to tell it worked. Run the commands in a terminal opened in
the `E:\finance-desk` folder unless a step says otherwise.

---

## 1. The separate backups storage (5 minutes)

Backups go to the files bucket today. A bucket of their own keeps them apart from everyday files.

1. Create the bucket:

   ```powershell
   cd apps/server
   npx wrangler r2 bucket create centra-backups
   ```

   It answers `Created bucket 'centra-backups'`.

2. Open `apps/server/wrangler.toml` and remove the `# ` from the start of these three lines, so they read:

   ```toml
   [[r2_buckets]]
   binding = "BACKUPS"
   bucket_name = "centra-backups"
   ```

3. It takes effect with the next deploy (step 4).

**Worked when:** Settings → Backups says "its own storage bucket, apart from the database", and
"Back up now" adds a row marked Saved.

---

## 2. Keys for lock-screen notices (5 minutes)

Lock-screen notices are signed with a key pair that belongs to the group.

1. Make the keys:

   ```powershell
   node scripts/vapid-keys.mjs
   ```

   It prints a public key and a private key.

2. Put the **public** key in `apps/server/wrangler.toml`, under `[vars]` (it is not secret), with the
   address people can contact about notices:

   ```toml
   VAPID_PUBLIC_KEY = "B..."           # the long public key it printed
   VAPID_SUBJECT = "mailto:no-reply@gileara.org"
   ```

3. Save the **private** key as a secret. In `apps/server`:

   ```powershell
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```

   Paste the private key when it asks, press Enter. Then close the terminal window so the key is
   not left on screen. Do not paste it anywhere else, and never commit it.

**Worked when (after step 4):** on a phone, open centra.gileara.org, Profile → Lock-screen notices →
Turn on for this device → Send a test notice. The notice appears on the lock screen. On an iPhone,
add Centra to the home screen first (Share → Add to Home Screen) and open it from there.

---

## 3. Reading receipts (nothing to set up)

Workers AI is part of every Cloudflare account, and `wrangler.toml` already has the `[ai]` binding.
It reads with Meta's Llama 4 Scout model, on Cloudflare's network.

- **Cost:** Cloudflare gives a free daily allowance (10,000 "neurons"); one receipt uses a small
  part of it. Beyond the allowance, usage is billed to the Cloudflare account. To watch it:
  Cloudflare dashboard → AI → Workers AI.
- If Cloudflare ever asks to accept Meta's model licence for this model, the reading will answer
  "Centra could not read that photo"; tell me, and I will give you the exact step.

**Worked when (after step 4):** Expenditure → New request → Lines → "Read a receipt or bill from a
photo". Take a photo of any receipt: the supplier and lines fill in, and the photo is attached.

---

## 4. Let GitHub deploy (once, 10 minutes)

Deploys now run on GitHub ("deploy web" in the Actions tab), not from a computer. When a version
tag is pushed it runs the tests, applies the database migrations to the live database, deploys the
Worker and the web app, and checks the site answers. Until it has a Cloudflare token it skips the
deploy and shows a warning.

1. **Make a Cloudflare API token.** Cloudflare dashboard → your profile (top right) → **User
   settings** → **API credentials** → **API tokens** → **Create token**. From the list, choose
   **Edit Cloudflare Workers** (13 permissions). It opens with three policies:
   - **Zone policy** (Workers Routes Write): click the pencil, keep **Include** · **All zones from
     an account**, and pick the group's account in the right-hand box (or **Specific zone** ·
     **gileara.org**). Leave its permissions as they are.
   - **Account policy**: click the pencil, check the account box shows the group's account, open
     **Developer Platform**, and make sure **D1** is set to **Write** (tick it if not). The deploy
     needs it to update the live database.
   - **User policy**: leave as it is.

   **Token expiration**: **No expiration** is simplest (an expired token stops deploys until a new
   one is made). Create the token and copy it (it is shown once).
2. **Find the account ID.** It is the long code right after `dash.cloudflare.com/` in the address
   bar, or run `npx wrangler whoami` in `apps/server`.
3. **Give both to GitHub.** Either github.com/Gileara-Technologies/finance-desk → **Settings** →
   **Secrets and variables** → **Actions** → **New repository secret**, twice:
   - Name `CLOUDFLARE_API_TOKEN`, value: the token.
   - Name `CLOUDFLARE_ACCOUNT_ID`, value: the account ID.

   Or from a terminal in `E:\finance-desk` (it asks you to paste the value; nothing shows as you paste):

   ```powershell
   gh secret set CLOUDFLARE_API_TOKEN --repo Gileara-Technologies/finance-desk
   ```

   ```powershell
   gh secret set CLOUDFLARE_ACCOUNT_ID --repo Gileara-Technologies/finance-desk
   ```
4. **Deploy.** GitHub → **Actions** → **deploy web** → **Run workflow**. It applies any new
   migrations and deploys. (Done for 0.16.0 on 2026-12-03.)

**Worked when:** the run is green with "centra.gileara.org is up", centra.gileara.org opens on the
Centra hub, and Settings shows "Problems reported".

From now on, pushing a version tag deploys by itself; a deploy from a computer is only for an emergency.

---

## 5. After the deploy, in Centra

- **Organisation page:** appoint the office holders (Chairperson/CEO, Head of HR, Company MDs…),
  set each person's line manager, and name who may open restricted records.
- **Profile:** each person can add a passkey (web app) and turn on lock-screen notices on their phone.

**After the 0.17 deploy (Centra HR):**

- **Organisation page:** appoint the heads of the group units (Head of HR, Head of Finance and so
  on). HR approvals for the holding company's own staff go to them, then the Chairperson / CEO.
- **People and access:** roles are now one model for every module (Staff, Manager or Admin, plus Finance, HR and Procurement team ticks). The 0.17 deploy moves everyone over: Viewers and Approvers become Managers, Finance-role people become Managers on the Finance team, HR officers and HR admins join the HR team. Check the list, tick the HR team for the people who keep HR, and switch on Developer for whoever builds Centra.
- **Each company's settings:** fill in its address and working hours, so an accepted offer's
  contract can go straight to signing.
- **Company websites:** from Centra HR → Recruitment → **On the companies' websites**, send each
  website's two lines to whoever runs it, with [CAREERS-ON-YOUR-SITE.md](CAREERS-ON-YOUR-SITE.md).
- **Staff records:** add each employee, with their job, line manager and leave balances. 0.17 is
  done when everyone has a record and has taken leave through Centra.

---

## 6. The restore drill (each quarter, 5 minutes)

Proves a night's backup comes back whole, on your own computer, without touching the live system.

1. Settings → Backups → Download on last night's backup. It saves a `.json.gz` file.
2. Run:

   ```powershell
   node scripts/restore-drill.mjs "$HOME\Downloads\centra-....json.gz"
   ```

   (use the file's real name). It ends with **PASSED: every table came back with every row.** or
   says exactly what is missing.

To actually restore into Cloudflare after a disaster, see the steps at the top of
`scripts/restore-backup.mjs`: make a new database, apply the migrations, load the SQL, check it,
then point the Worker at it.

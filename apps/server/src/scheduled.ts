// Scheduled jobs for Centra's Worker: the 06:00 daily digest and nightly housekeeping.
import { postDueReleases } from "./adjustments";
import { runBackup } from "./backups";
import { cleanup } from "./cleanup";
import { sendDigests } from "./controls";
import type { Env } from "./env";
import { pruneErrors } from "./errors";
import { latestRates } from "./fx";
import { sendHrAlerts } from "./hr/alerts";
import { clearPresence } from "./presence";
import { runProcurementReminders } from "./procurement/reports";
import { runDueRecurring } from "./recurring";
import { sendScheduledReports } from "./reports";
import { sendStaleReminders } from "./stale";
import { Tree } from "./units";

export const DIGEST_CRON = "0 6 * * *";

export async function scheduled(event: ScheduledController, env: Env): Promise<void> {
  // 06:00 in Accra (GMT): the daily digest. The other trigger is the nightly housekeeping.
  if (event.cron === DIGEST_CRON) {
    await Promise.allSettled([
      sendStaleReminders(env).catch((e) => console.error("stale reminders failed", e)),
      sendHrAlerts(env).catch((e) => console.error("HR alerts failed", e)),
      runProcurementReminders(env).catch((e) => console.error("procurement reminders failed", e)),
    ]);
    await sendScheduledReports(env).catch((e) => console.error("scheduled reports failed", e));
    await sendDigests(env);
    return;
  }
  const tree = await Tree.load(env);
  await Promise.allSettled([
    (async () => {
      await cleanup(env).catch((e) => console.error("cleanup failed", e));
      await runBackup(env).catch((e) => console.error("backup failed", e));
    })(),
    pruneErrors(env).catch(() => undefined),
    latestRates(env).catch(() => undefined),
    runDueRecurring(env).catch((e) => console.error("recurring invoices failed", e)),
    clearPresence(env).catch(() => undefined),
    postDueReleases(env, tree, null).catch((e) => console.error("prepayment releases failed", e)),
  ]);
}

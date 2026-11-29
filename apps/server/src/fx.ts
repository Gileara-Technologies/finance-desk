// Bank of Ghana interbank middle rates, read through Frankfurter's BOG provider.
// https://www.bog.gov.gh/treasury-and-the-markets/historical-interbank-fx-rates/
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";

const QUOTES = ["USD", "EUR", "GBP"] as const;
const SOURCE = "Bank of Ghana interbank middle rate, via Frankfurter (provider BOG)";
const URL = "https://api.frankfurter.dev/v2/rates?base=GHS&quotes=USD,EUR,GBP&providers=BOG";

export interface Rates {
  base: "GHS";
  date: string;
  source: string;
  sourceUrl: string;
  rates: Record<string, number>;
}

export async function latestRates(env: Env): Promise<Rates> {
  const cached = await env.DB.prepare("SELECT fetched_at, rate_date, source, data FROM fx_rates WHERE id = 'latest'").first<{
    fetched_at: string;
    rate_date: string;
    source: string;
    data: string;
  }>();
  const fresh = cached && Date.now() - Date.parse(cached.fetched_at) < 12 * 60 * 60 * 1000;
  if (fresh && cached) return present(cached.rate_date, cached.source, JSON.parse(cached.data));
  try {
    const res = await fetch(URL, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(String(res.status));
    const rows = (await res.json()) as { date: string; quote: string; rate: number }[];
    const rates: Record<string, number> = { GHS: 1 };
    for (const row of rows) if ((QUOTES as readonly string[]).includes(row.quote) && row.rate > 0) rates[row.quote] = row.rate;
    if (!rates.USD) throw new Error("no USD rate");
    const date = rows[0]?.date || nowIso().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO fx_rates (id, fetched_at, rate_date, source, data) VALUES ('latest', ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET fetched_at = excluded.fetched_at, rate_date = excluded.rate_date, source = excluded.source, data = excluded.data",
    )
      .bind(nowIso(), date, SOURCE, JSON.stringify(rates))
      .run();
    return present(date, SOURCE, rates);
  } catch (err) {
    if (cached) return present(cached.rate_date, cached.source, JSON.parse(cached.data));
    throw new InvoiceError(`Bank of Ghana rates could not be loaded (${err instanceof Error ? err.message : "unavailable"})`, 502);
  }
}

function present(date: string, source: string, rates: Record<string, number>): Rates {
  return {
    base: "GHS",
    date,
    source,
    sourceUrl: "https://www.bog.gov.gh/treasury-and-the-markets/historical-interbank-fx-rates/",
    rates,
  };
}

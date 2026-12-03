// The careers embed a company's own website loads (careers-embed.txt, a plain browser script kept
// as text so no bundler rewrites it). The roles HR publishes in Centra show on the company's site,
// and applications come straight back into Centra with the CV (docs/HR-0.17-PLAN.md, section C).
import source from "./careers-embed.txt";

export const CAREERS_EMBED: string = source;

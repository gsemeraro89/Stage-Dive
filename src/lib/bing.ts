// Bing URL Submission (owner, 4 Dec 2026): besides IndexNow (changed pages), each day the strongest pages
// Bing has not been sent yet are submitted by hand through the Bing Webmaster API, up to 100 a day (Bing's
// daily quota for the site). A page is sent again only after it changes. What was sent is kept in job_runs
// (job "bing-submit"). The pure parts are tested in tests/bing.test.ts; scripts/bing-submit.ts runs it.
export const BING_API = "https://ssl.bing.com/webmaster/api.svc/json";
/** Pages submitted per day at most (Bing gives this site 100). */
export const BING_DAILY_TARGET = 100;
export const BING_JOB = "bing-submit";

/** When each page was last submitted, from the job's past runs (summary.urls holds page paths). */
export function sentFromRuns(runs: { startedAt: Date; summary: unknown }[]): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const r of runs) {
    const urls = (r.summary as { urls?: unknown } | null)?.urls;
    if (!Array.isArray(urls)) continue;
    for (const p of urls) if (typeof p === "string" && (!out.get(p) || out.get(p)! < r.startedAt)) out.set(p, r.startedAt);
  }
  return out;
}

/**
 * The pages to submit today, strongest first: never sent, or changed since they were sent; at most
 * the remaining quota and the daily target. `ranked` is the full strong-page list, strongest first.
 */
export function pickForBing<T extends { path: string; lastModified?: Date }>(ranked: T[], sent: ReadonlyMap<string, Date>, quota: number, target = BING_DAILY_TARGET): T[] {
  const room = Math.max(0, Math.min(quota, target));
  return ranked.filter((e) => {
    const at = sent.get(e.path);
    return !at || (e.lastModified !== undefined && e.lastModified > at);
  }).slice(0, room);
}

/** The remaining daily URL quota from GetUrlSubmissionQuota's answer ({ d: { DailyQuota } }), or null. */
export function dailyQuotaOf(json: unknown): number | null {
  const q = (json as { d?: { DailyQuota?: unknown } } | null)?.d?.DailyQuota;
  return typeof q === "number" && q >= 0 ? q : null;
}

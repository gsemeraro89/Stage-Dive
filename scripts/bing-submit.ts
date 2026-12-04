// Submit to Bing the strongest pages it has not been sent yet (src/lib/bing.ts), up to the day's quota.
// Run daily by .github/workflows/bing-submit.yml: npm run bing-submit -- [--dry]
// Needs BING_WEBMASTER_API_KEY (Bing Webmaster Tools > Settings > API access); without it, it does nothing.
// Like IndexNow, it does nothing until the live site is open to search engines.
import "dotenv/config";
import { BING_API, BING_JOB, dailyQuotaOf, pickForBing, sentFromRuns } from "../src/lib/bing";
import { getDb } from "../src/lib/db";
import { robotsIsOpen } from "../src/lib/indexnow";
import { fullSitemapRanked } from "../src/lib/sitemap-files";

const site = (process.env.LIVE_SITE_URL ?? "").replace(/\/$/, "");
const key = process.env.BING_WEBMASTER_API_KEY ?? "";
const dry = process.argv.includes("--dry");

async function main() {
  if (!site) return console.log(JSON.stringify({ bing: "skipped", reason: "LIVE_SITE_URL is not set" }));
  if (!key) return console.log(JSON.stringify({ bing: "skipped", reason: "BING_WEBMASTER_API_KEY is not set (Bing Webmaster Tools > Settings > API access)" }));
  const robots = await fetch(`${site}/robots.txt`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  if (!robots || !robotsIsOpen(robots)) return console.log(JSON.stringify({ bing: "skipped", reason: `${site} is not open to search engines yet` }));
  process.env.SITE_URL = site;
  const siteUrl = `${site}/`;
  const q = `siteUrl=${encodeURIComponent(siteUrl)}&apikey=${encodeURIComponent(key)}`;

  // The quota first: never send more than Bing still accepts today.
  const quotaRes = await fetch(`${BING_API}/GetUrlSubmissionQuota?${q}`);
  const quota = dailyQuotaOf(await quotaRes.json().catch(() => null));
  if (quota === null) throw new Error(`Bing quota unreadable (HTTP ${quotaRes.status})`);

  const db = getDb();
  const runs = await db.jobRun.findMany({ where: { job: BING_JOB, ok: true }, select: { startedAt: true, summary: true } });
  const { ranked } = await fullSitemapRanked();
  const sent = sentFromRuns(runs);
  const pick = pickForBing(ranked, sent, quota);
  const summary = { quota, pages: ranked.length, alreadySent: sent.size, urls: pick.map((e) => e.path) };
  if (dry || !pick.length) {
    console.log(JSON.stringify({ bing: dry ? "dry run" : "nothing to send", ...summary }));
    return db.$disconnect();
  }
  const startedAt = new Date();
  const res = await fetch(`${BING_API}/SubmitUrlBatch?apikey=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ siteUrl, urlList: pick.map((e) => `${site}${e.path}`) }),
  });
  const ok = res.ok;
  await db.jobRun.create({ data: { job: BING_JOB, startedAt, finishedAt: new Date(), ok, summary: { ...summary, status: res.status, answer: ok ? undefined : (await res.text()).slice(0, 500) } } });
  console.log(JSON.stringify({ bing: ok ? "sent" : "failed", status: res.status, sent: pick.length, quotaBefore: quota }));
  await db.$disconnect();
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

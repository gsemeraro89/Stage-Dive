// Refresh data/sitemap-demand.json (Search Console impressions per page), which ranks the pages of the
// Google sitemap (src/lib/sitemap.ts). The daily review runs it weekly.
//   npm run sitemap-demand -- <report.json> [--since 2026-11-18] [--until 2026-12-04]
// <report.json> is a Search Console searchAnalytics.query response for sc-domain:fullconcert.live with
// dimensions ["page"], data_state "all", from 18 Nov 2026 to today (rows[].keys[0] = URL,
// rows[].impressions). A response wrapped by a connector ({ data: { rows } } or
// { results: [{ response: { data: { rows } } }] }) is read too.
import { readFileSync, writeFileSync } from "node:fs";
import { demandFromRows, type SearchConsoleRow, type SitemapDemandFile } from "../src/lib/sitemap-demand";

const HOST = "fullconcert.live";
const OUT = "data/sitemap-demand.json";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function rowsOf(json: unknown): SearchConsoleRow[] {
  const j = json as { rows?: SearchConsoleRow[]; data?: { rows?: SearchConsoleRow[] }; results?: { response?: { data?: { rows?: SearchConsoleRow[] } } }[] };
  return j.rows ?? j.data?.rows ?? j.results?.[0]?.response?.data?.rows ?? [];
}

const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.error("Usage: npm run sitemap-demand -- <search-console-page-report.json> [--since YYYY-MM-DD] [--until YYYY-MM-DD]");
  process.exit(1);
}
const rows = rowsOf(JSON.parse(readFileSync(file, "utf8")));
const out: SitemapDemandFile = {
  note: "Search Console impressions per page (sc-domain:fullconcert.live, page dimension, data_state all). Ranks the Google sitemap (src/lib/sitemap.ts). The daily review refreshes it weekly: npm run sitemap-demand -- <report.json>.",
  site: `sc-domain:${HOST}`,
  since: arg("--since") ?? "2026-11-18",
  until: arg("--until") ?? new Date().toISOString().slice(0, 10),
  impressions: demandFromRows(rows, HOST),
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ written: OUT, pages: Object.keys(out.impressions).length, impressions: Object.values(out.impressions).reduce((a, b) => a + b, 0) }));

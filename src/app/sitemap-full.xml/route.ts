// Every strong page, for Bing only (owner, 4 Dec 2026: Bing reads far more than Google). Submitted in Bing
// Webmaster Tools; not in robots.txt or in /sitemap-index.xml, so Google keeps the capped list.
// The same list IndexNow announces from (src/lib/sitemap.ts sitemapEntries). Empty on the test service.
import { siteIsIndexable } from "@/lib/seo";
import { fullSitemapRanked, sitemapHeaders, urlsetXml } from "@/lib/sitemap-files";

export const revalidate = 3600;

export async function GET() {
  const entries = siteIsIndexable() ? (await fullSitemapRanked()).full : [];
  return new Response(urlsetXml(entries), { headers: sitemapHeaders() });
}

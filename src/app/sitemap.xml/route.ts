// sitemap.xml: for Google, the capped list of the most searched pages (src/lib/sitemap.ts SITEMAP_STAGES);
// the same pages, split by type, are in /sitemap-index.xml (src/lib/sitemap-files.ts). IndexNow and
// /sitemap-full.xml (Bing) keep every page. Empty on the test service and local copies, which are never indexed.
import { siteIsIndexable } from "@/lib/seo";
import { googleSitemapFiles, sitemapHeaders, urlsetXml } from "@/lib/sitemap-files";

export const revalidate = 3600;

export async function GET() {
  const entries = siteIsIndexable() ? (await googleSitemapFiles()).google : [];
  return new Response(urlsetXml(entries), { headers: sitemapHeaders() });
}

// The sitemap index for Google: the ~300 strongest pages, the capped list split by type (so Search Console
// reports indexing per type) and the news sitemap (src/lib/sitemap-files.ts). /sitemap-full.xml is left out
// on purpose: it is for Bing only. Empty on the test service and local copies.
import { siteIsIndexable } from "@/lib/seo";
import { googleIndexFiles, googleSitemapFiles, sitemapHeaders, sitemapIndexXml } from "@/lib/sitemap-files";

export const revalidate = 3600;

export async function GET() {
  if (!siteIsIndexable()) return new Response(sitemapIndexXml([]), { headers: sitemapHeaders() });
  const { priority, byType } = await googleSitemapFiles();
  return new Response(sitemapIndexXml(googleIndexFiles(priority, byType)), { headers: sitemapHeaders() });
}

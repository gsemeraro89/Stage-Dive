// The ~300 strongest pages (SITEMAP_FILE_LIMITS.priority): index pages, the most searched pages, then the
// bands with most concerts (src/lib/sitemap-files.ts selectPriority). All are in the Google list too.
import { siteIsIndexable } from "@/lib/seo";
import { googleSitemapFiles, sitemapHeaders, urlsetXml } from "@/lib/sitemap-files";

export const revalidate = 3600;

export async function GET() {
  const entries = siteIsIndexable() ? (await googleSitemapFiles()).priority : [];
  return new Response(urlsetXml(entries), { headers: sitemapHeaders() });
}

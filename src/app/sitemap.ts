// sitemap.xml: the pages search engines should index (src/lib/sitemap.ts). Empty on the test service
// and local copies, which are never indexed. Rebuilt at most every hour, from the database.
import type { MetadataRoute } from "next";
import { abs, siteIsIndexable } from "@/lib/seo";
import { googleSitemapEntries } from "@/lib/sitemap";

export const revalidate = 3600;

// The Google list (src/lib/sitemap.ts SITEMAP_STAGES); IndexNow keeps announcing every page.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!siteIsIndexable()) return [];
  return (await googleSitemapEntries()).map((e) => ({
    url: abs(e.path),
    lastModified: e.lastModified,
    changeFrequency: e.changeFrequency,
    priority: e.priority,
  }));
}

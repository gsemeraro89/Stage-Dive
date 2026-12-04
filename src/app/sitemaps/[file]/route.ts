// One sitemap per page type for Google (/sitemaps/concerts.xml...): the capped list split by type
// (src/lib/sitemap-files.ts), listed in /sitemap-index.xml. Built on first request, then kept an hour.
import { siteIsIndexable } from "@/lib/seo";
import { googleSitemapFiles, SITEMAP_FILE_TYPES, sitemapHeaders, urlsetXml, type SitemapFileType } from "@/lib/sitemap-files";

export const revalidate = 3600;

export function generateStaticParams() {
  return [];
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const type = file.replace(/\.xml$/, "") as SitemapFileType;
  if (!file.endsWith(".xml") || !SITEMAP_FILE_TYPES.includes(type)) return new Response("Not found", { status: 404 });
  const entries = siteIsIndexable() ? (await googleSitemapFiles()).byType[type] : [];
  return new Response(urlsetXml(entries), { headers: sitemapHeaders() });
}

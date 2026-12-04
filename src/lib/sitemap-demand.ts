// Real search demand for the Google sitemap (src/lib/sitemap.ts googleSitemapEntries): Search Console
// impressions per page, kept in data/sitemap-demand.json. The daily review refreshes the file weekly
// (scripts/sitemap-demand.ts reads a Search Console page report and writes it).
import demandFile from "../../data/sitemap-demand.json";

export interface SitemapDemandFile {
  note: string;
  site: string;
  since: string;
  until: string;
  /** Page path ("/artists/radiohead") → Search Console impressions in the period. */
  impressions: Record<string, number>;
}

/** Impressions per page path, from the committed file. */
export const SITEMAP_DEMAND: Readonly<Record<string, number>> = (demandFile as SitemapDemandFile).impressions;

/** A Search Console row (searchAnalytics.query with dimensions ["page"]). */
export interface SearchConsoleRow {
  keys?: string[];
  impressions?: number;
}

/**
 * The page path of a Search Console URL on our site, or null for another host. Query strings and
 * fragments are dropped (they are the same page for the sitemap) and so is a trailing slash.
 */
export function demandPath(url: string, host: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname.replace(/^www\./, "") !== host.replace(/^www\./, "")) return null;
  const path = decodeURI(u.pathname).replace(/\/+$/, "");
  return path || "/";
}

/** Impressions per path from Search Console rows, merged by path and sorted by impressions (then path). */
export function demandFromRows(rows: SearchConsoleRow[], host: string): Record<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const path = r.keys?.[0] ? demandPath(r.keys[0], host) : null;
    if (path && r.impressions) out.set(path, (out.get(path) ?? 0) + r.impressions);
  }
  return Object.fromEntries([...out].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

// The sitemap files (owner, 4 Dec 2026), all built from the two lists in src/lib/sitemap.ts:
// - for Google, the capped list (SITEMAP_STAGES): /sitemap.xml (the whole capped list, in robots.txt) and
//   /sitemap-index.xml, which points to /sitemap-priority.xml (the ~300 strongest pages), one file per page
//   type (/sitemaps/<type>.xml, the capped list split by type, so Search Console reports indexing per type)
//   and /news-sitemap.xml;
// - for Bing only, /sitemap-full.xml: every strong page (Bing reads far more than Google). It is in no index
//   and not in robots.txt, so Google is never offered it; it is submitted in Bing Webmaster Tools.
// Every URL comes from the strong-page list, so it is indexable and its own canonical. Each list is built
// once an hour and shared by all the files (src/lib/memo.ts), so bots reading every file do not rebuild it.
// The pure parts are tested in tests/sitemap-files.test.ts.
import { cached, oneAtATime } from "./memo";
import { abs } from "./seo";
import {
  buildSitemap,
  FIXED_PAGES,
  googleSignals,
  googleWriteUpSlugs,
  readSitemapData,
  selectForGoogle,
  SITEMAP_LIMITS,
  type PageSignal,
  type SitemapEntry,
} from "./sitemap";
import { SITEMAP_DEMAND } from "./sitemap-demand";

/** The limits of the sitemap files, in one place. */
export const SITEMAP_FILE_LIMITS = {
  /** Pages in /sitemap-priority.xml. */
  priority: 300,
  /** Most URLs one sitemap file may hold (sitemaps.org). */
  perFile: 50_000,
  /** Seconds a file is kept by the server and by caches in front of it. */
  cacheSeconds: 3600,
} as const;

/** The per-type files (/sitemaps/<type>.xml). */
export const SITEMAP_FILE_TYPES = ["pages", "artists", "concerts", "venues", "songs", "news"] as const;
export type SitemapFileType = (typeof SITEMAP_FILE_TYPES)[number];

/** The per-type file a path belongs to: band, concert, venue (and venue-year), song and news pages; the rest are "pages" (home, lists, hubs). */
export function fileTypeOf(path: string): SitemapFileType {
  const [first, ...rest] = path.split("/").filter(Boolean);
  if (!rest.length) return first === "news" ? "news" : "pages";
  if (first === "artists" || first === "concerts" || first === "venues" || first === "songs" || first === "news") return first;
  return "pages";
}

export const sitemapFilePath = (type: SitemapFileType) => `/sitemaps/${type}.xml`;

/**
 * The strongest pages, best first: the index pages, then by Search Console impressions, then the
 * sitemap's own priority (bands before concerts before songs), then our own figures (concerts, views),
 * then path. Pure.
 */
export function rankEntries(entries: SitemapEntry[], demand: Readonly<Record<string, number>>, signals: ReadonlyMap<string, PageSignal>): SitemapEntry[] {
  const fixed = new Set(FIXED_PAGES.map((p) => p.path));
  const key = (e: SitemapEntry) => [fixed.has(e.path) ? 1 : 0, demand[e.path] ?? 0, e.priority, ...(signals.get(e.path)?.own ?? [])];
  const keyed = entries.map((e) => ({ e, k: key(e) }));
  keyed.sort((a, b) => {
    for (let i = 0; i < Math.max(a.k.length, b.k.length); i++) if ((a.k[i] ?? 0) !== (b.k[i] ?? 0)) return (b.k[i] ?? 0) - (a.k[i] ?? 0);
    return a.e.path.localeCompare(b.e.path);
  });
  return keyed.map((x) => x.e);
}

/** /sitemap-priority.xml: the `size` strongest pages of the Google list, in the list's order. Pure. */
export function selectPriority(
  google: SitemapEntry[],
  demand: Readonly<Record<string, number>>,
  signals: ReadonlyMap<string, PageSignal>,
  size: number = SITEMAP_FILE_LIMITS.priority,
): SitemapEntry[] {
  const keep = new Set(rankEntries(google, demand, signals).slice(0, size).map((e) => e.path));
  return google.filter((e) => keep.has(e.path));
}

/** The Google list split by file type (every type present, possibly empty). Pure. */
export function splitByType(entries: SitemapEntry[]): Record<SitemapFileType, SitemapEntry[]> {
  const out = Object.fromEntries(SITEMAP_FILE_TYPES.map((t) => [t, [] as SitemapEntry[]])) as Record<SitemapFileType, SitemapEntry[]>;
  for (const e of entries) out[fileTypeOf(e.path)].push(e);
  return out;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** A sitemap file (urlset). Pure; at most SITEMAP_FILE_LIMITS.perFile URLs. */
export function urlsetXml(entries: SitemapEntry[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.slice(0, SITEMAP_FILE_LIMITS.perFile).map(
      (e) =>
        `<url><loc>${xml(abs(e.path))}</loc>${e.lastModified ? `<lastmod>${e.lastModified.toISOString()}</lastmod>` : ""}<changefreq>${e.changeFrequency}</changefreq><priority>${e.priority}</priority></url>`,
    ),
    "</urlset>",
    "",
  ].join("\n");
}

/** A sitemap index pointing to other sitemap files. Pure. */
export function sitemapIndexXml(files: { path: string; lastModified?: Date }[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...files.map((f) => `<sitemap><loc>${xml(abs(f.path))}</loc>${f.lastModified ? `<lastmod>${f.lastModified.toISOString()}</lastmod>` : ""}</sitemap>`),
    "</sitemapindex>",
    "",
  ].join("\n");
}

const newestOf = (entries: SitemapEntry[]) => entries.reduce<Date | undefined>((d, e) => (e.lastModified && (!d || e.lastModified > d) ? e.lastModified : d), undefined);

/** The files /sitemap-index.xml lists for Google: the priority file, the non-empty type files, the news sitemap. Pure. */
export function googleIndexFiles(priority: SitemapEntry[], byType: Record<SitemapFileType, SitemapEntry[]>): { path: string; lastModified?: Date }[] {
  return [
    { path: "/sitemap-priority.xml", lastModified: newestOf(priority) },
    ...SITEMAP_FILE_TYPES.filter((t) => byType[t].length).map((t) => ({ path: sitemapFilePath(t), lastModified: newestOf(byType[t]) })),
    { path: "/news-sitemap.xml" },
  ];
}

// ---- From the database (shared by every file, rebuilt at most hourly) ----
const HOUR_MS = SITEMAP_FILE_LIMITS.cacheSeconds * 1000;

/** The Google list and its priority file. Lighter: only the write-ups of much searched concerts are read. */
export const googleSitemapFiles = cached(
  "sitemap-google",
  oneAtATime(async () => {
    const writeUps = SITEMAP_LIMITS.preferredOnly.includes("concerts") ? googleWriteUpSlugs(SITEMAP_DEMAND) : undefined;
    const { concerts, bands, songBands, news } = await readSitemapData(writeUps);
    const signals = googleSignals(concerts, songBands, SITEMAP_DEMAND);
    const google = selectForGoogle(buildSitemap(concerts, bands, songBands, news), SITEMAP_DEMAND, signals);
    return { google, priority: selectPriority(google, SITEMAP_DEMAND, signals), byType: splitByType(google) };
  }),
  HOUR_MS,
);

/** Every strong page, ranked strongest first (Bing: /sitemap-full.xml and the daily URL submission). */
export const fullSitemapRanked = cached(
  "sitemap-full",
  oneAtATime(async () => {
    const { concerts, bands, songBands, news } = await readSitemapData();
    const full = buildSitemap(concerts, bands, songBands, news);
    return { full, ranked: rankEntries(full, SITEMAP_DEMAND, googleSignals(concerts, songBands, SITEMAP_DEMAND)) };
  }),
  HOUR_MS,
);

/** Response headers of every sitemap file: XML, kept an hour by caches in front of the server. */
export const sitemapHeaders = () => ({
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": `public, max-age=0, s-maxage=${SITEMAP_FILE_LIMITS.cacheSeconds}, stale-while-revalidate=86400`,
});

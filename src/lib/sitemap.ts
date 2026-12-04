// The list of pages search engines should index. sitemapEntries is the full list, used by IndexNow
// (scripts/indexnow.ts: Bing crawls much more); googleSitemapEntries is the shorter list in sitemap.xml
// (owner, 4 Dec 2026), see SITEMAP_STAGES below. Only pages worth indexing are listed, by the same rules as the pages' own
// robots tags (src/lib/seo.ts), so Google is never sent to a page that then says "noindex".
// Everything comes from the database: a new concert, a new setlist or a new bio puts its page (and
// the band, venue, venue-year, genre, decade, tour, song and "best of" pages it strengthens) in the
// sitemap by itself.
// buildSitemap and buildGoogleSitemap are pure (tests/sitemap.test.ts); sitemapEntries and
// googleSitemapEntries read the database.
import { decadeOf, parseDecade } from "./catalogue";
import { getDb } from "./db";
import { VISIBLE } from "./filters";
import { PAGE_ARTIST, songCatalogue } from "./queries";
import { bandIsStrong, concertIsStrong, hubIsStrong, songIndexIsStrong, songIsStrong } from "./seo";
import { bandSongsPath, songPath } from "./songs";
import { bestIsStrong, bestPath, bestSlugsFor } from "./best";
import { HD_PATH, hdIsStrong } from "./hd";
import { STATS_PATH, statsIsStrong } from "./stats";
import { newsIsStrong } from "./news/seo";
import { bandNewsIsStrong, bandNewsPath, NEWS_HUBS, newsHubIsStrong, newsHubPath } from "./news/hubs";
import { SITEMAP_DEMAND } from "./sitemap-demand";

export interface SitemapEntry {
  path: string;
  lastModified?: Date;
  priority: number;
  changeFrequency: "daily" | "weekly" | "monthly";
}

/** What the sitemap needs to know about one visible concert. */
export interface SitemapConcert {
  slug: string;
  updatedAt: Date;
  hasSetlist: boolean;
  curated: boolean;
  writeUp: string | null;
  performedYear: number | null;
  venueSlug: string | null;
  /** "festival", "room"... (the "best of" rankings by kind of place). */
  venueKindSlug?: string | null;
  tourSlug: string | null;
  /** Every band credited (headline or guest), as on the band pages. */
  artistSlugs: string[];
  genreSlugs: string[];
  /** A bootleg: indexed by the same strong-page rule as any concert, but never counted in the rankings. */
  bootleg?: boolean;
  /** YouTube reports the video in HD (the /hd page, src/lib/hd.ts). */
  hd?: boolean;
  /** YouTube views (ranks the Google sitemap). */
  views?: number;
}

/** A band with a page (a headline concert of its own). */
export interface SitemapBand {
  slug: string;
  updatedAt: Date;
  bio: string | null;
}

/** A band's songs played live (src/lib/songs.ts, src/lib/queries.ts songCatalogue). */
export interface SitemapSongBand {
  slug: string;
  setlists: number;
  songs: { slug: string; versions: number; updatedAt: Date }[];
}

/** A published news article (src/lib/news): listed when it has enough words of our own. */
export interface SitemapNews {
  slug: string;
  updatedAt: Date;
  lead: string;
  body: string;
  /** Its topic (the news topic pages, /news/tours...). */
  topic?: string;
  /** Our bands it is about (their news pages, /artists/<slug>/news). */
  bandSlugs?: string[];
}

/** The pages that are always listed (the index pages). */
export const FIXED_PAGES: SitemapEntry[] = [
  { path: "/", priority: 1, changeFrequency: "daily" },
  { path: "/concerts", priority: 0.9, changeFrequency: "daily" },
  { path: "/artists", priority: 0.9, changeFrequency: "daily" },
  { path: "/venues", priority: 0.7, changeFrequency: "weekly" },
  { path: "/genres", priority: 0.7, changeFrequency: "weekly" },
  { path: "/decades", priority: 0.7, changeFrequency: "weekly" },
  { path: "/tours", priority: 0.6, changeFrequency: "weekly" },
];

const later = (a: Date | undefined, b: Date) => (!a || b > a ? b : a);
const newest = (xs: { updatedAt: Date }[]) => xs.reduce<Date | undefined>((d, x) => later(d, x.updatedAt), undefined);

/** Count concerts per key and keep the newest change. */
function tally(concerts: SitemapConcert[], keys: (c: SitemapConcert) => (string | null)[]) {
  const out = new Map<string, { count: number; updated?: Date }>();
  for (const c of concerts)
    for (const k of new Set(keys(c)))
      if (k) {
        const e = out.get(k) ?? { count: 0 };
        out.set(k, { count: e.count + 1, updated: later(e.updated, c.updatedAt) });
      }
  return out;
}

export function buildSitemap(concerts: SitemapConcert[], bands: SitemapBand[], songBands: SitemapSongBand[] = [], news: SitemapNews[] = []): SitemapEntry[] {
  const strongNews = news.filter(newsIsStrong);
  const newsByBand = new Map<string, SitemapNews[]>();
  for (const n of news) for (const b of new Set(n.bandSlugs ?? [])) newsByBand.set(b, [...(newsByBand.get(b) ?? []), n]);
  const byBand = tally(concerts, (c) => c.artistSlugs);
  const hubs = (keys: (c: SitemapConcert) => (string | null)[], path: (k: string) => string, priority: number, changeFrequency: SitemapEntry["changeFrequency"]) =>
    [...tally(concerts, keys)]
      .filter(([, v]) => hubIsStrong(v.count))
      .map(([k, v]): SitemapEntry => ({ path: path(k), lastModified: v.updated, priority, changeFrequency }));

  // Rankings are official concerts only (owner, 20 Nov 2026), as on the pages (src/lib/queries.ts bestCatalogue).
  const best = [...tally(concerts.filter((c) => !c.bootleg), bestSlugsFor)]
    .filter(([, v]) => bestIsStrong(v))
    .map(([k, v]): SitemapEntry => ({ path: bestPath(k), lastModified: v.updated, priority: 0.6, changeFrequency: "daily" }));
  // Full concerts in HD: official ones only, as on the page; listed from ten.
  const hd = concerts.filter((c) => c.hd && !c.bootleg);
  if (hdIsStrong(hd.length)) {
    best.push({ path: HD_PATH, lastModified: hd.reduce<Date | undefined>((d, c) => later(d, c.updatedAt), undefined), priority: 0.6, changeFrequency: "daily" });
  }
  // "STAGEDIVE in numbers" (src/lib/stats.ts): from ten official concerts, as on the page; figures change every night.
  const official = concerts.filter((c) => !c.bootleg);
  const stats: SitemapEntry[] = statsIsStrong(official.length)
    ? [{ path: STATS_PATH, lastModified: official.reduce<Date | undefined>((d, c) => later(d, c.updatedAt), undefined), priority: 0.7, changeFrequency: "daily" }]
    : [];
  if (best.length) best.unshift({ path: "/best", lastModified: best.reduce<Date | undefined>((d, e) => later(d, e.lastModified!), undefined), priority: 0.7, changeFrequency: "daily" });
  return [
    ...FIXED_PAGES,
    ...bands
      .filter((b) => bandIsStrong({ concerts: byBand.get(b.slug)?.count ?? 0, bio: b.bio }))
      .map((b): SitemapEntry => ({ path: `/artists/${b.slug}`, lastModified: later(byBand.get(b.slug)?.updated, b.updatedAt), priority: 0.8, changeFrequency: "weekly" })),
    ...hubs((c) => [c.venueSlug], (k) => `/venues/${k}`, 0.7, "weekly"),
    // Festival and venue years ("Pinkpop 1995"), from two concerts that year (src/lib/venue-years.ts).
    ...hubs((c) => [c.venueSlug && c.performedYear ? `${c.venueSlug}/${c.performedYear}` : null], (k) => `/venues/${k}`, 0.6, "monthly"),
    ...hubs((c) => c.genreSlugs, (k) => `/genres/${k}`, 0.7, "weekly"),
    ...hubs((c) => [c.performedYear && parseDecade(decadeOf(c.performedYear)) !== null ? decadeOf(c.performedYear) : null], (k) => `/decades/${k}`, 0.6, "weekly"),
    ...hubs((c) => [c.tourSlug], (k) => `/tours/${k}`, 0.6, "monthly"),
    // "Best of" rankings from ten concerts (src/lib/best.ts); views change every night.
    ...best,
    ...stats,
    ...concerts
      .filter(concertIsStrong)
      .map((c): SitemapEntry => ({ path: `/concerts/${c.slug}`, lastModified: c.updatedAt, priority: 0.7, changeFrequency: "monthly" })),
    // Songs played live: a band's songs page from 5 songs and 2 setlists, a song page from 2 live versions.
    ...songBands
      .filter((b) => songIndexIsStrong({ songs: b.songs.length, setlists: b.setlists }))
      .map((b): SitemapEntry => ({
        path: bandSongsPath(b.slug),
        lastModified: new Date(Math.max(...b.songs.map((s) => s.updatedAt.getTime()))),
        priority: 0.6,
        changeFrequency: "weekly",
      })),
    ...songBands.flatMap((b) =>
      b.songs
        .filter((s) => songIsStrong(s.versions))
        .map((s): SitemapEntry => ({ path: songPath(b.slug, s.slug), lastModified: s.updatedAt, priority: 0.5, changeFrequency: "monthly" })),
    ),
    // News (owner, 21 Nov 2026): the list and every article with enough words of our own.
    ...(strongNews.length
      ? [{ path: "/news", lastModified: strongNews.reduce<Date | undefined>((d, n) => later(d, n.updatedAt), undefined), priority: 0.8, changeFrequency: "daily" as const }]
      : []),
    ...strongNews.map((n): SitemapEntry => ({ path: `/news/${n.slug}`, lastModified: n.updatedAt, priority: 0.6, changeFrequency: "monthly" })),
    // News topic pages from three published articles, band news pages from two (src/lib/news/hubs.ts).
    ...NEWS_HUBS.flatMap((h): SitemapEntry[] => {
      const mine = news.filter((n) => n.topic && h.topics.includes(n.topic));
      return newsHubIsStrong(mine.length) ? [{ path: newsHubPath(h.slug), lastModified: newest(mine), priority: 0.7, changeFrequency: "daily" }] : [];
    }),
    ...bands.flatMap((b): SitemapEntry[] => {
      const mine = newsByBand.get(b.slug) ?? [];
      return bandNewsIsStrong(mine.length) ? [{ path: bandNewsPath(b.slug), lastModified: newest(mine), priority: 0.5, changeFrequency: "weekly" }] : [];
    }),
  ];
}

/** Concerts whose write-up decides whether they are strong: no setlist and not hand-picked (concertIsStrong). */
export const WRITE_UP_DECIDES = { setlistSource: null, curated: false } as const;

/** The database rows both lists are built from. writeUpSlugs: whose write-up to read (all by default). */
async function readSitemapData(writeUpSlugs?: string[]) {
  const db = getDb();
  const [concerts, writeUps, bands, songBands, news] = await Promise.all([
    db.concert.findMany({
      where: VISIBLE,
      select: {
        id: true,
        slug: true,
        updatedAt: true,
        setlistSource: true,
        curated: true,
        performedYear: true,
        sourceKind: true,
        definition: true,
        viewCount: true,
        venue: { select: { slug: true } },
        venueKind: { select: { slug: true } },
        tour: { select: { slug: true } },
        credits: { select: { artist: { select: { slug: true } } } },
        genres: { select: { genre: { select: { slug: true } } } },
      },
    }),
    // The write-up only decides for concerts with no setlist and no hand-pick (concertIsStrong): only theirs
    // is read (22 Nov 2026: every write-up on each rebuild was a large share of the sitemap's data transfer).
    writeUpSlugs && writeUpSlugs.length === 0
      ? []
      : db.concert.findMany({ where: { ...VISIBLE, ...WRITE_UP_DECIDES, ...(writeUpSlugs ? { slug: { in: writeUpSlugs } } : {}) }, select: { id: true, writeUp: true } }),
    db.artist.findMany({ where: PAGE_ARTIST, select: { slug: true, updatedAt: true, bio: true } }),
    songCatalogue(),
    db.newsArticle.findMany({ where: { status: "PUBLISHED" }, select: { slug: true, updatedAt: true, lead: true, body: true, topic: true, bandSlugs: true } }),
  ]);
  const writeUpOf = new Map(writeUps.map((w) => [w.id, w.writeUp]));
  return {
    concerts: concerts.map(
      (c): SitemapConcert => ({
        slug: c.slug,
        updatedAt: c.updatedAt,
        // The setlist and its source are written together (src/lib/setlist/lookup.ts).
        hasSetlist: c.setlistSource !== null,
        curated: c.curated,
        writeUp: writeUpOf.get(c.id) ?? null,
        performedYear: c.performedYear,
        venueSlug: c.venue?.slug ?? null,
        venueKindSlug: c.venueKind?.slug ?? null,
        tourSlug: c.tour?.slug ?? null,
        artistSlugs: c.credits.map((a) => a.artist.slug),
        genreSlugs: c.genres.map((g) => g.genre.slug),
        bootleg: c.sourceKind === "FAN_PRO_SHOT",
        hd: c.definition === "hd",
        views: c.viewCount,
      }),
    ),
    bands,
    songBands,
    news,
  };
}

/** Every page worth indexing, read from the database (IndexNow; the Google sitemap is a part of it). */
export async function sitemapEntries(): Promise<SitemapEntry[]> {
  const { concerts, bands, songBands, news } = await readSitemapData();
  return buildSitemap(concerts, bands, songBands, news);
}

// ---- The Google sitemap (owner, 4 Dec 2026) ----
// Googlebot reads only a few dozen pages a day here, and the full list offered 9,000. sitemap.xml lists
// the pages people search for, so Google spends its visits on them; the rest stay on the site, indexable
// and linked, and still reach Bing and the other IndexNow engines through the full list. Owner: "when we
// see that the entire lighter sitemap has been read, we can move forward and push the more extended
// one": raise SITEMAP_STAGE by one.

/** The page types with a limit. Every other page (home, lists, hubs, /hd, /stats, genres, decades,
 *  tours, "best of" rankings, news and news topics) is always listed. */
export type CappedKind = "artists" | "concerts" | "venues" | "venueYears" | "bandSongs" | "songs" | "bandNews";

export interface SitemapLimits {
  name: string;
  /** Most pages of each type (the most searched first). */
  caps: Record<CappedKind, number>;
  /** Types filled only with their preferred pages: concerts with a setlist, songs and band news pages
   *  people searched for. */
  preferredOnly: CappedKind[];
}

/** Pages with at least this many Search Console impressions are always listed, beyond the limits. */
export const ALWAYS_FROM_IMPRESSIONS = 5;

/** The stages, each a larger list containing the previous one (tests/sitemap.test.ts). */
export const SITEMAP_STAGES: readonly SitemapLimits[] = [
  {
    name: "1 · about 800 pages",
    caps: { artists: 250, concerts: 250, venues: 80, venueYears: 30, bandSongs: 40, songs: 10, bandNews: 0 },
    preferredOnly: ["concerts", "songs", "bandNews"],
  },
  {
    name: "2 · about 2,000 pages",
    caps: { artists: 500, concerts: 900, venues: 150, venueYears: 120, bandSongs: 120, songs: 50, bandNews: 0 },
    preferredOnly: ["songs", "bandNews"],
  },
  {
    name: "3 · about 4,000 pages",
    caps: { artists: 800, concerts: 1800, venues: 200, venueYears: 250, bandSongs: 250, songs: 500, bandNews: 10 },
    preferredOnly: [],
  },
  {
    name: "4 · every page (as IndexNow)",
    caps: { artists: Infinity, concerts: Infinity, venues: Infinity, venueYears: Infinity, bandSongs: Infinity, songs: Infinity, bandNews: Infinity },
    preferredOnly: [],
  },
];

/** The stage sitemap.xml uses now (1 = the shortest). Move forward once Google has read it all. */
export const SITEMAP_STAGE = 1;
export const SITEMAP_LIMITS: SitemapLimits = SITEMAP_STAGES[SITEMAP_STAGE - 1];

/** The capped type of a sitemap path, or null for a page that is always listed. */
export function sitemapKind(path: string): CappedKind | null {
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "artists" && parts.length === 2) return "artists";
  if (parts[0] === "artists" && parts.length === 3 && parts[2] === "news") return "bandNews";
  if (parts[0] === "concerts" && parts.length === 2) return "concerts";
  if (parts[0] === "venues" && parts.length === 2) return "venues";
  if (parts[0] === "venues" && parts.length === 3) return "venueYears";
  if (parts[0] === "songs" && parts.length === 2) return "bandSongs";
  if (parts[0] === "songs" && parts.length === 3) return "songs";
  return null;
}

/** What we know of a page's demand besides Search Console: preferred or not, then our own figures, larger first. */
export interface PageSignal {
  preferred: boolean;
  own: number[];
}

const compareDesc = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) - (a[i] ?? 0);
  return 0;
};

/**
 * The Google sitemap from the full list: every always-listed page, every page with
 * ALWAYS_FROM_IMPRESSIONS impressions, then each capped type up to its limit, preferred pages first, by
 * impressions, then our own figures, then path. Only pages of the full list are chosen, so every URL is a
 * strong (indexable) page; the full list's order is kept.
 */
export function selectForGoogle(
  entries: SitemapEntry[],
  demand: Readonly<Record<string, number>>,
  signals: ReadonlyMap<string, PageSignal>,
  limits: SitemapLimits = SITEMAP_LIMITS,
): SitemapEntry[] {
  const keep = new Set<string>();
  const byKind = new Map<CappedKind, { path: string; preferred: boolean; key: number[] }[]>();
  for (const e of entries) {
    const kind = sitemapKind(e.path);
    const impressions = demand[e.path] ?? 0;
    if (!kind || impressions >= ALWAYS_FROM_IMPRESSIONS) {
      keep.add(e.path);
      continue;
    }
    const s = signals.get(e.path) ?? { preferred: true, own: [] };
    const list = byKind.get(kind) ?? [];
    list.push({ path: e.path, preferred: s.preferred, key: [s.preferred ? 1 : 0, impressions, ...s.own] });
    byKind.set(kind, list);
  }
  for (const [kind, list] of byKind) {
    const room = limits.caps[kind] - [...keep].filter((p) => sitemapKind(p) === kind).length;
    list
      .filter((x) => x.preferred || !limits.preferredOnly.includes(kind))
      .sort((a, b) => compareDesc(a.key, b.key) || a.path.localeCompare(b.path))
      .slice(0, Math.max(0, room))
      .forEach((x) => keep.add(x.path));
  }
  return entries.filter((e) => keep.has(e.path));
}

/** Our own demand figures per page, from the concerts (views, counts) and the song catalogue. */
export function googleSignals(concerts: SitemapConcert[], songBands: SitemapSongBand[], demand: Readonly<Record<string, number>>): Map<string, PageSignal> {
  const out = new Map<string, PageSignal>();
  const sum = new Map<string, { count: number; views: number }>();
  const add = (path: string, views: number) => {
    const e = sum.get(path) ?? { count: 0, views: 0 };
    sum.set(path, { count: e.count + 1, views: e.views + views });
  };
  for (const c of concerts) {
    const views = c.views ?? 0;
    // Concerts: with a setlist first, then official before bootleg, then views.
    out.set(`/concerts/${c.slug}`, { preferred: c.hasSetlist, own: [c.bootleg ? 0 : 1, views] });
    for (const a of new Set(c.artistSlugs)) add(`/artists/${a}`, views);
    if (c.venueSlug) {
      add(`/venues/${c.venueSlug}`, views);
      if (c.performedYear) add(`/venues/${c.venueSlug}/${c.performedYear}`, views);
    }
  }
  // Bands, venues and venue-years: number of concerts, then views.
  for (const [path, v] of sum) out.set(path, { preferred: true, own: [v.count, v.views] });
  for (const b of songBands) {
    const band = sum.get(`/artists/${b.slug}`);
    out.set(bandSongsPath(b.slug), { preferred: true, own: [band?.views ?? 0, b.setlists] });
    // Single songs: only those people searched for are preferred.
    for (const s of b.songs) {
      const path = songPath(b.slug, s.slug);
      out.set(path, { preferred: (demand[path] ?? 0) > 0, own: [s.versions, band?.views ?? 0] });
    }
  }
  for (const b of new Set([...sum.keys()].filter((p) => sitemapKind(p) === "artists")))
    out.set(`${b}/news`, { preferred: (demand[`${b}/news`] ?? 0) > 0, own: [] });
  return out;
}

export function buildGoogleSitemap(
  concerts: SitemapConcert[],
  bands: SitemapBand[],
  songBands: SitemapSongBand[] = [],
  news: SitemapNews[] = [],
  demand: Readonly<Record<string, number>> = SITEMAP_DEMAND,
  limits: SitemapLimits = SITEMAP_LIMITS,
): SitemapEntry[] {
  return selectForGoogle(buildSitemap(concerts, bands, songBands, news), demand, googleSignals(concerts, songBands, demand), limits);
}

/** The concerts whose write-up must be read for the Google sitemap: only those listed whatever the limits. */
export const googleWriteUpSlugs = (demand: Readonly<Record<string, number>>) =>
  Object.entries(demand)
    .filter(([p, n]) => n >= ALWAYS_FROM_IMPRESSIONS && sitemapKind(p) === "concerts")
    .map(([p]) => p.slice("/concerts/".length));

/**
 * The pages of sitemap.xml (Google). Lighter than the full list: while concerts need a setlist, those
 * without one are listed only when much searched, so only their write-ups are read (3 Dec 2026: sitemap
 * rebuilds gave 502s).
 */
export async function googleSitemapEntries(): Promise<SitemapEntry[]> {
  const writeUps = SITEMAP_LIMITS.preferredOnly.includes("concerts") ? googleWriteUpSlugs(SITEMAP_DEMAND) : undefined;
  const { concerts, bands, songBands, news } = await readSitemapData(writeUps);
  return buildGoogleSitemap(concerts, bands, songBands, news);
}

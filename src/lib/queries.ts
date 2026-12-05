// All database reads for the pages. Every query only returns concerts that may be shown and embedded.
import { getDb } from "./db";
import { buildOrderBy, buildWhere, OFFICIAL_FIRST, OFFICIAL_ONLY, VISIBLE, type ConcertFilters } from "./filters";
import { displayChannelName, officialFirst, type BootlegMark } from "./bootlegs";
import { formatCredits } from "./format";
import { thumbnailSources, type ThumbnailSources } from "./thumbnails";
import { cached } from "./memo";
import { decadeOf, parseDecade } from "./catalogue";
import { pickForDay } from "./rotation";
import { artistSlugsIn, linkArtists, readSetlist, type SetlistView } from "./setlist/view";
import { buildQueue, relatedByGenre } from "./upnext";
import { layoutMap } from "./similarity/layout";
import { nameKey } from "./collector/musicbrainz";
import { concertNotes, type ConcertNote, type SiblingConcert } from "./concert-notes";
import { bandSongs, setlistCount, setlistSongs, songLinker, type SongConcert } from "./songs";
import { MIN_SONG_VERSIONS, venueYearName } from "./seo";
import { countryName } from "./places";
import { venueYearPath, type VenueYear, type VenueYearLink } from "./venue-years";
import { liveAlbumViews } from "./live-albums";
import { latestSetlistFrom, pickLatestSetlistConcert, type LatestSetlist } from "./latest-setlist";
import { HD_SIZE, HD_WHERE } from "./hd";
import { BEST_SIZE, bestHeading, bestIsStrong, bestLists, shownIn, type BestList } from "./best";

/**
 * Artists that have their own page (owner rule, 13 Nov 2026): only artists with a concert of their own
 * on the site. A guest ("with") never gets a page from someone else's concert, however well known:
 * the name stays plain text in that concert's credits, out of lists, the map and suggestions.
 */
export const PAGE_ARTIST = { credits: { some: { role: "MAIN" as const, concert: VISIBLE } } };

/**
 * Only the columns a concert card or list row shows (22 Nov 2026: the database bills every byte it sends).
 * Related rows are cut to the few fields used (a full band row carries its bio and lists, a channel its
 * crawl data), and our write-up and the setlist, the two big columns, are read by the concert page only.
 */
const concertSelect = {
  id: true,
  youtubeId: true,
  slug: true,
  title: true,
  durationSeconds: true,
  viewCount: true,
  publishedAt: true,
  city: true,
  country: true,
  performedYear: true,
  performedOn: true,
  setlistSource: true,
  thumbnailUrl: true,
  sourceKind: true,
  creditName: true,
  curated: true,
  venueId: true,
  credits: {
    select: {
      artistId: true,
      role: true,
      creditNote: true,
      artist: {
        select: { slug: true, name: true, _count: { select: { credits: { where: { role: "MAIN" as const, concert: VISIBLE } } } } },
      },
    },
    orderBy: { position: "asc" as const },
  },
  venue: { select: { slug: true, name: true, city: true, country: true } },
  venueKind: { select: { slug: true, name: true } },
  tour: { select: { slug: true, name: true } },
  channel: { select: { name: true, isOfficial: true } },
  genres: { select: { genreId: true, genre: { select: { slug: true, name: true } } }, orderBy: { genre: { sortOrder: "asc" as const } } },
} as const;

async function findConcerts(args: { where: object; orderBy?: object | object[]; take?: number }) {
  // The setlist and the write-up are only read by the concert page (getConcertPage), never for lists.
  // Official concerts always come first, bootlegs after them (owner, 20 Nov 2026), whatever the order asked.
  const order = Array.isArray(args.orderBy) ? args.orderBy : args.orderBy ? [args.orderBy] : [];
  const orderBy = order.some((o) => "sourceKind" in o) ? order : [OFFICIAL_FIRST, ...order];
  return getDb().concert.findMany({ ...args, orderBy, select: concertSelect });
}
type ConcertRow = Awaited<ReturnType<typeof findConcerts>>[number];

/** Everything a page needs to show one concert. Plain data, safe to pass to client components. */
export interface ConcertView {
  id: number;
  youtubeId: string;
  slug: string;
  title: string;
  /** "NTO", "NTO with Sofiane Pamart" */
  credits: string;
  /** hasPage false: a guest shown as plain text, without a link (owner rule, 13 Nov 2026). */
  artists: { slug: string; name: string; role: "MAIN" | "WITH"; creditNote: string | null; hasPage: boolean }[];
  /** city/country: where the venue is (structured data falls back on it when the concert has neither). */
  venue: { slug: string; name: string; city?: string | null; country?: string | null } | null;
  city: string | null;
  country: string | null;
  venueKind: { slug: string; name: string } | null;
  genres: { slug: string; name: string }[];
  /** Year the concert was played, and the exact day when known. */
  performedYear: number | null;
  performedOn: Date | null;
  tour: { slug: string; name: string } | null;
  durationSeconds: number;
  viewCount: number;
  publishedAt: Date;
  channel: { name: string; isOfficial: boolean };
  /** Our write-up: filled on the concert page only (getConcertPage); null in lists, which never show it. */
  writeUp: string | null;
  thumbnail: ThumbnailSources;
  /** A setlist is stored (the setlist itself is only read by the concert page). */
  hasSetlist: boolean;
  /** Hand-picked by the owner. */
  curated: boolean;
  /** A bootleg (src/lib/bootlegs.ts): the fan channel it comes from; null for an official concert. */
  bootleg: BootlegMark;
}

export function toConcertView(concert: ConcertRow): ConcertView {
  return {
    id: concert.id,
    youtubeId: concert.youtubeId,
    slug: concert.slug,
    title: concert.title,
    credits: formatCredits(concert.credits),
    artists: concert.credits.map((c) => ({
      slug: c.artist.slug,
      name: c.artist.name,
      role: c.role,
      creditNote: c.creditNote,
      hasPage: c.role === "MAIN" || c.artist._count.credits > 0,
    })),
    venue: concert.venue
      ? { slug: concert.venue.slug, name: concert.venue.name, city: concert.venue.city, country: countryName(concert.venue.country) }
      : null,
    city: concert.city,
    // One form per country ("NL" -> "Netherlands"), also before the admin op has fixed old rows.
    country: countryName(concert.country),
    venueKind: concert.venueKind ? { slug: concert.venueKind.slug, name: concert.venueKind.name } : null,
    genres: concert.genres.map((g) => ({ slug: g.genre.slug, name: g.genre.name })),
    performedYear: concert.performedYear,
    performedOn: concert.performedOn,
    tour: concert.tour ? { slug: concert.tour.slug, name: concert.tour.name } : null,
    durationSeconds: concert.durationSeconds,
    viewCount: concert.viewCount,
    publishedAt: concert.publishedAt,
    channel: { name: concert.channel.name, isOfficial: concert.channel.isOfficial },
    writeUp: null,
    thumbnail: thumbnailSources(concert.youtubeId, concert.thumbnailUrl),
    // The setlist and its source are written together (src/lib/setlist/lookup.ts setlistFields).
    hasSetlist: concert.setlistSource !== null,
    curated: concert.curated,
    // The fan channel's name without emoji or decorative symbols (src/lib/bootlegs.ts displayChannelName).
    bootleg: concert.sourceKind === "FAN_PRO_SHOT" ? { from: displayChannelName(concert.creditName || concert.channel.name) } : null,
  };
}

function toCandidate(concert: ConcertRow) {
  return {
    id: concert.id,
    artistIds: concert.credits.map((c) => c.artistId),
    genreIds: concert.genres.map((g) => g.genreId),
    publishedAt: concert.publishedAt,
    viewCount: concert.viewCount,
    row: concert,
  };
}

// ---- Lists ----

export async function listConcerts(filters: ConcertFilters, take = 60): Promise<{ concerts: ConcertView[]; total: number }> {
  const where = buildWhere(filters);
  const [rows, total] = await Promise.all([
    findConcerts({ where, orderBy: buildOrderBy(filters.sort), take }),
    getDb().concert.count({ where }),
  ]);
  return { concerts: rows.map(toConcertView), total };
}

async function latestConcertsUncached(take: number): Promise<ConcertView[]> {
  return (await findConcerts({ where: VISIBLE, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], take })).map(toConcertView);
}

/** Visible concerts with these YouTube IDs, in the order given (hand-picked home pictures). Missing ones are skipped. */
export async function concertsByYoutubeIds(ids: string[]): Promise<ConcertView[]> {
  if (!ids.length) return [];
  const rows = await findConcerts({ where: { AND: [VISIBLE, { youtubeId: { in: [...new Set(ids)] } }] } });
  const byId = new Map(rows.map((r) => [r.youtubeId, toConcertView(r)]));
  return ids.map((id) => byId.get(id)).filter((s): s is ConcertView => Boolean(s));
}

// ---- Decades and tours (BRIEF section 1: browse by decade and tour) ----

/** Visible concerts played in a decade (1980 = 1980-1989), oldest first. */
export async function getDecadePage(start: number) {
  const rows = await findConcerts({
    where: { AND: [VISIBLE, { performedYear: { gte: start, lte: start + 9 } }] },
    orderBy: [{ performedYear: "asc" }, { performedOn: "asc" }, { id: "asc" }],
  });
  return { start, label: decadeOf(start), concerts: rows.map(toConcertView) };
}

/** Decades that have visible concerts, with counts, oldest first. Empty if the database cannot be reached. */
async function decadeIndexUncached(): Promise<{ start: number; label: string; count: number }[]> {
  try {
    const rows = await getDb().concert.groupBy({
      by: ["performedYear"],
      where: { AND: [VISIBLE, { performedYear: { not: null } }] },
      _count: { _all: true },
    });
    const counts = new Map<number, number>();
    for (const r of rows) {
      const start = Math.floor(r.performedYear! / 10) * 10;
      counts.set(start, (counts.get(start) ?? 0) + r._count._all);
    }
    return [...counts.entries()].sort(([a], [b]) => a - b).map(([start, count]) => ({ start, label: decadeOf(start), count }));
  } catch {
    return [];
  }
}

/** Tours with at least one visible concert, with their band and how many concerts. */
async function listToursUncached() {
  const tours = await getDb().tour.findMany({
    where: { concerts: { some: VISIBLE } },
    include: { artist: { select: { slug: true, name: true } }, _count: { select: { concerts: { where: VISIBLE } } } },
    orderBy: { name: "asc" },
  });
  return tours.map((t) => ({ id: t.id, slug: t.slug, name: t.name, artist: t.artist, count: t._count.concerts }));
}

export async function getTourPage(slug: string) {
  const tour = await getDb().tour.findUnique({ where: { slug }, include: { artist: { select: { slug: true, name: true } } } });
  if (!tour) return null;
  const rows = await findConcerts({
    where: { ...VISIBLE, tourId: tour.id },
    orderBy: [{ performedYear: "asc" }, { performedOn: "asc" }, { id: "asc" }],
  });
  return { tour, concerts: rows.map(toConcertView) };
}

async function mostWatchedConcertsUncached(take: number): Promise<ConcertView[]> {
  return (await findConcerts({ where: VISIBLE, orderBy: [{ viewCount: "desc" }, { id: "asc" }], take })).map(toConcertView);
}

/** Options for the home page filters, each with how many visible concerts it has. Empty ones are left out. */
async function filterOptionsUncached() {
  const db = getDb();
  const concerts = { where: VISIBLE };
  const [genres, venueKinds, venues, artists] = await Promise.all([
    db.genre.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { concerts: { where: { concert: VISIBLE } } } } } }),
    db.venueKind.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { concerts } } } }),
    db.venue.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { concerts } } } }),
    db.artist.findMany({ where: PAGE_ARTIST, orderBy: { name: "asc" }, include: { _count: { select: { credits: { where: { concert: VISIBLE } } } } } }),
  ]);
  const pick = <T extends { slug: string; name: string }>(rows: T[], count: (r: T) => number) =>
    rows.map((r) => ({ slug: r.slug, name: r.name, count: count(r) })).filter((r) => r.count > 0);
  return {
    genres: pick(genres, (g) => g._count.concerts),
    venueKinds: pick(venueKinds, (s) => s._count.concerts),
    venues: pick(venues, (v) => v._count.concerts),
    artists: pick(artists, (a) => a._count.credits),
  };
}

// ---- Single pages ----

/** The light fields "Up next" and the artist cards need to rank concerts: no titles, names or text. */
const candidateSelect = {
  id: true,
  youtubeId: true,
  thumbnailUrl: true,
  publishedAt: true,
  viewCount: true,
  sourceKind: true,
  credits: { select: { artistId: true } },
  genres: { select: { genreId: true } },
} as const;

type LightCandidate = { id: number; artistIds: number[]; genreIds: number[]; publishedAt: Date; viewCount: number };

/** One visible concert in the shared index: what ranking and artist cards need, nothing to show. */
export interface IndexedConcert extends LightCandidate {
  youtubeId: string;
  thumbnailUrl: string | null;
  bootleg: boolean;
}

/**
 * Every visible concert's light fields, read once and shared by every concert page, the play queue and the
 * artist cards for a few minutes (src/lib/memo.ts). 22 Nov 2026: each of those used to read its own slice
 * (every concert of a shared genre, every concert of 12 similar bands with full rows) on each rebuild, which
 * is what used up the database's data transfer when crawlers walked the concert pages. A few hundred kB
 * in memory for the whole catalogue.
 */
async function concertIndexUncached(): Promise<IndexedConcert[]> {
  const rows = await getDb().concert.findMany({ where: VISIBLE, select: candidateSelect });
  return rows.map((r) => ({
    id: r.id,
    youtubeId: r.youtubeId,
    thumbnailUrl: r.thumbnailUrl,
    artistIds: r.credits.map((c) => c.artistId),
    genreIds: r.genres.map((g) => g.genreId),
    publishedAt: r.publishedAt,
    viewCount: r.viewCount,
    bootleg: r.sourceKind === "FAN_PRO_SHOT",
  }));
}

/** Cached for a few minutes (src/lib/memo.ts). */
export const concertIndex = cached("concertIndex", concertIndexUncached);

/**
 * What can follow a concert: only concerts by its artists or by similar artists, or concerts sharing one of its
 * genres (17 Nov 2026), from the shared index. Same ranking as before (buildQueue).
 */
export function queuePool(
  index: IndexedConcert[],
  current: { id: number; artistIds: number[]; genreIds: number[] },
  similar: number[],
): LightCandidate[] {
  const artistIds = new Set([...current.artistIds, ...similar]);
  const genreIds = new Set(current.genreIds);
  if (!artistIds.size && !genreIds.size) return [];
  return index
    .filter((c) => c.id !== current.id && (c.artistIds.some((id) => artistIds.has(id)) || c.genreIds.some((id) => genreIds.has(id))))
    .map(({ id, artistIds, genreIds, publishedAt, viewCount }) => ({ id, artistIds, genreIds, publishedAt, viewCount }));
}

/** Full rows for the chosen concerts, in the given order. */
async function concertViewsInOrder(ids: number[]): Promise<ConcertView[]> {
  if (!ids.length) return [];
  const rows = await findConcerts({ where: { AND: [VISIBLE, { id: { in: [...new Set(ids)] } }] } });
  const byId = new Map(rows.map((r) => [r.id, toConcertView(r)]));
  return ids.map((id) => byId.get(id)).filter((s): s is ConcertView => Boolean(s));
}

export async function getConcertPage(slug: string) {
  const [row] = await findConcerts({ where: { ...VISIBLE, slug }, take: 1 });
  if (!row) return null;
  const current = toCandidate(row);
  const artistIds = new Set(current.artistIds);
  const [similar, index] = await Promise.all([similarArtistIds(current.artistIds), concertIndex()]);
  const pool = queuePool(index, current, similar);
  const self: LightCandidate = { id: current.id, artistIds: current.artistIds, genreIds: current.genreIds, publishedAt: current.publishedAt, viewCount: current.viewCount };
  const queueIds = buildQueue(self, [self, ...pool], undefined, similar);
  const relatedIds = relatedByGenre(self, [self, ...pool], 6, similar);
  const moreIds = queueIds.filter((c) => c.artistIds.some((id) => artistIds.has(id))).slice(0, 6);
  const views = new Map(
    (await concertViewsInOrder([...queueIds, ...relatedIds].map((c) => c.id))).map((v) => [v.id, v]),
  );
  // Official concerts first in every suggestion list; bootlegs after them (owner, 20 Nov 2026).
  const pick = (list: LightCandidate[]) => officialFirst(list.map((c) => views.get(c.id)).filter((v): v is ConcertView => Boolean(v)));
  // Only the concert page carries the setlist (lists stay light). Artists we have a page for
  // (with at least one visible concert) become links.
  const stored = await getDb().concert.findUnique({ where: { id: row.id }, select: { setlist: true, writeUp: true } });
  const raw = readSetlist(stored?.setlist, row.setlistSource);
  const slugs = artistSlugsIn(raw);
  const known = slugs.length
    ? await getDb().artist.findMany({ where: { slug: { in: slugs }, credits: { some: { concert: VISIBLE } } }, select: { slug: true } })
    : [];
  const concert: ConcertView = { ...toConcertView(row), writeUp: stored?.writeUp ?? null };
  const setlist = linkArtists(raw, new Set(known.map((a) => a.slug))) as SetlistView | null;
  // Concert notes (src/lib/concert-notes.ts): the headline band's other concerts and the decade.
  const band = concert.artists.find((a) => a.role === "MAIN" && a.hasPage) ?? null;
  const mainCredit = row.credits.find((c) => c.role === "MAIN");
  const [siblings, decadeCount] = await Promise.all([
    mainCredit ? bandConcertsWithSongs(mainCredit.artistId) : Promise.resolve([]),
    row.performedYear
      ? getDb().concert.count({ where: { AND: [VISIBLE, { performedYear: { gte: Math.floor(row.performedYear / 10) * 10, lte: Math.floor(row.performedYear / 10) * 10 + 9 } }] } })
      : Promise.resolve(0),
  ]);
  // Each song of the setlist links to its song page (src/lib/songs.ts), filed as the band's other setlists file it.
  // Only songs with two versions or more are linked from the setlist (owner, 19 Nov 2026).
  const linkSong = band ? songLinker(band.slug, siblings.map((s) => s.songs ?? []), MIN_SONG_VERSIONS) : () => null;
  const songLinks: Record<string, string> = {};
  for (const t of setlist?.tracks ?? []) {
    const href = t.unidentified ? null : linkSong(t.title);
    if (href) songLinks[t.title] = href;
  }
  // "More from Pinkpop 1995": the other concerts played at the same place in the same year.
  const sameYear =
    row.venueId && row.performedYear
      ? (
          await findConcerts({
            where: { ...VISIBLE, venueId: row.venueId, performedYear: row.performedYear, id: { not: row.id } },
            orderBy: [{ performedOn: "asc" }, { id: "asc" }],
          })
        ).map(toConcertView)
      : [];
  const venueYear: VenueYearLink<ConcertView> | null =
    concert.venue && concert.performedYear && sameYear.length
      ? {
          name: venueYearName(concert.venue.name, concert.performedYear),
          path: venueYearPath(concert.venue.slug, concert.performedYear),
          count: sameYear.length + 1,
          others: sameYear,
        }
      : null;
  const notes: ConcertNote[] = concertNotes({
    concert,
    band: band ? { slug: band.slug, name: band.name } : null,
    siblings,
    setlist,
    decade: row.performedYear ? { label: decadeOf(row.performedYear), count: decadeCount } : null,
  });
  return {
    concert,
    setlist,
    /** Setlist title -> its song page. */
    songLinks,
    notes,
    /** The other concerts from the same place and year, and that year's page (null when there are none). */
    venueYear,
    /** "You might also like": similar artists with a concert to play (never one with this concert's artists). */
    similarCards: (await artistCards(similar.slice(0, 12), current.artistIds)).slice(0, 4),
    queue: pick(queueIds),
    moreFromArtist: pick(moreIds),
    related: pick(relatedIds),
  };
}

/**
 * Every visible concert a band headlines, with the song titles of its setlist (light fields only).
 * Feeds the concert notes and the band's "most played live" answer.
 */
export async function bandConcertsWithSongs(artistId: number): Promise<SiblingConcert[]> {
  const rows = await getDb().concert.findMany({
    where: { ...VISIBLE, credits: { some: { artistId, role: "MAIN" } } },
    select: {
      id: true,
      slug: true,
      viewCount: true,
      performedYear: true,
      setlist: true,
      setlistSource: true,
      venue: { select: { slug: true, name: true } },
      tour: { select: { slug: true, name: true } },
    },
    orderBy: [{ performedYear: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => {
    const view = readSetlist(r.setlist, r.setlistSource);
    return {
      id: r.id,
      slug: r.slug,
      viewCount: r.viewCount,
      performedYear: r.performedYear,
      venue: r.venue,
      tour: r.tour,
      // Songs only: medleys split, solos, intros, jams and notes left out (src/lib/songs.ts setlistSongs).
      songs: view ? setlistSongs(view.tracks).map((s) => s.title) : null,
    };
  });
}

// ---- Songs played live (src/lib/songs.ts) ----

/** The fields a song page needs from a concert, with its setlist. */
const songConcertSelect = {
  id: true,
  slug: true,
  title: true,
  youtubeId: true,
  thumbnailUrl: true,
  performedYear: true,
  performedOn: true,
  durationSeconds: true,
  viewCount: true,
  updatedAt: true,
  city: true,
  country: true,
  sourceKind: true,
  setlist: true,
  setlistSource: true,
  venue: { select: { slug: true, name: true } },
  venueKind: { select: { slug: true, name: true } },
  tour: { select: { slug: true, name: true } },
} as const;

function toSongConcert(r: {
  id: number;
  slug: string;
  title: string;
  youtubeId: string;
  thumbnailUrl: string | null;
  performedYear: number | null;
  performedOn: Date | null;
  durationSeconds: number;
  viewCount: number;
  updatedAt: Date;
  city: string | null;
  country: string | null;
  sourceKind: "OFFICIAL" | "FAN_PRO_SHOT";
  setlist: unknown;
  setlistSource: string | null;
  venue: { slug: string; name: string } | null;
  venueKind: { slug: string; name: string } | null;
  tour: { slug: string; name: string } | null;
}): SongConcert {
  const { setlist, setlistSource, sourceKind, ...rest } = r;
  // Bootlegs count for the songs (owner, 20 Nov 2026: stats include them, marked, after the official versions).
  return { ...rest, country: countryName(r.country), bootleg: sourceKind === "FAN_PRO_SHOT", tracks: readSetlist(setlist, setlistSource)?.tracks ?? [] };
}

/**
 * Everything a band's song pages need: the band, its headline concerts with their setlists, and every
 * song worked out from them (src/lib/songs.ts). Null when the band has no page.
 */
async function bandSongDataUncached(slug: string) {
  const artist = await getDb().artist.findFirst({ where: { slug, ...PAGE_ARTIST }, select: { id: true, slug: true, name: true, aka: true } });
  if (!artist) return null;
  const rows = await getDb().concert.findMany({
    where: { ...VISIBLE, setlistSource: { not: null }, credits: { some: { artistId: artist.id, role: "MAIN" } } },
    select: songConcertSelect,
    orderBy: [{ performedYear: "asc" }, { id: "asc" }],
  });
  const concerts = rows.map(toSongConcert);
  const band = { slug: artist.slug, name: artist.name };
  return { band, songs: bandSongs({ names: [artist.name, artist.aka].filter((n): n is string => Boolean(n)) }, concerts), setlists: setlistCount(concerts) };
}

/** Every band with songs played live, and its songs (sitemap, llms-full.txt). */
async function songCatalogueUncached() {
  const rows = await getDb().concert.findMany({
    where: { ...VISIBLE, setlistSource: { not: null } },
    select: { ...songConcertSelect, credits: { where: { role: "MAIN" }, select: { artist: { select: { slug: true, name: true, aka: true } } } } },
    orderBy: [{ performedYear: "asc" }, { id: "asc" }],
  });
  const byBand = new Map<string, { band: { slug: string; name: string; aka: string | null }; rows: Omit<(typeof rows)[number], "credits">[] }>();
  for (const { credits, ...row } of rows)
    for (const { artist } of credits) {
      const e = byBand.get(artist.slug) ?? { band: artist, rows: [] };
      e.rows.push(row);
      byBand.set(artist.slug, e);
    }
  const out: { slug: string; name: string; setlists: number; songs: { slug: string; title: string; versions: number; updatedAt: Date }[] }[] = [];
  for (const { band, rows: bandRows } of byBand.values()) {
    // Speed (27 Nov 2026): one band at a time (setlists read, songs counted), letting other requests through
    // in between. This runs while a page is rebuilt in the background; on the small server (0.15 CPU) one
    // long stretch of work held up every visitor, even those served a ready-made page, for several seconds.
    await yieldToRequests();
    const concerts = bandRows.map(toSongConcert);
    const songs = bandSongs({ names: [band.name, band.aka].filter((n): n is string => Boolean(n)) }, concerts).map((s) => ({
      slug: s.slug,
      title: s.title,
      versions: s.versions.length,
      updatedAt: s.updatedAt,
    }));
    if (songs.length > 0) out.push({ slug: band.slug, name: band.name, setlists: setlistCount(concerts), songs });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Lets waiting requests run before the next piece of a long computation (see songCatalogueUncached). */
export const yieldToRequests = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The play queue after a concert, by YouTube ID. Used by the player. */
export async function getQueue(youtubeId: string): Promise<ConcertView[] | null> {
  const row = await getDb().concert.findFirst({ where: { AND: [VISIBLE, { youtubeId }] }, select: candidateSelect });
  if (!row) return null;
  const self: LightCandidate = {
    id: row.id,
    artistIds: row.credits.map((c) => c.artistId),
    genreIds: row.genres.map((g) => g.genreId),
    publishedAt: row.publishedAt,
    viewCount: row.viewCount,
  };
  const [similar, index] = await Promise.all([similarArtistIds(self.artistIds), concertIndex()]);
  const pool = queuePool(index, self, similar);
  return officialFirst(await concertViewsInOrder(buildQueue(self, [self, ...pool], undefined, similar).map((c) => c.id)));
}

// ---- Similar artists (phase 4) ----

/**
 * Artists most like the given ones, best first, from the weekly similarity job.
 * For a concert with several artists, each candidate keeps its best score. The given artists are left out.
 */
export async function similarArtistIds(artistIds: number[]): Promise<number[]> {
  if (!artistIds.length) return [];
  const rows = await getDb().artistSimilarity.findMany({
    where: { artistId: { in: artistIds }, similarId: { notIn: artistIds } },
    select: { similarId: true, score: true },
  });
  const best = new Map<number, number>();
  for (const r of rows) best.set(r.similarId, Math.max(best.get(r.similarId) ?? 0, r.score));
  return [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
}

/** Everything shown about a suggested artist. Only artists with a playable concert are returned. */
export interface ArtistCard {
  slug: string;
  name: string;
  origin: string | null;
  bornYear: number | null;
  style: string | null;
  genres: { slug: string; name: string }[];
  concerts: number;
  cover: Cover | null;
  mostWatched: ConcertView;
  latest: ConcertView;
}

/**
 * Cards for the given artists, in the given order. Artists without a visible concert are skipped.
 * Concerts with any of `excludeArtistIds` are left out, so a suggestion never plays the current artist.
 */
export async function artistCards(ids: number[], excludeArtistIds: number[] = []): Promise<ArtistCard[]> {
  if (!ids.length) return [];
  // Light fields from the shared index to choose; full rows only for the two concerts each card shows.
  const [artists, index, genres] = await Promise.all([
    getDb().artist.findMany({
      where: { id: { in: ids }, ...PAGE_ARTIST },
      select: { id: true, slug: true, name: true, origin: true, bornYear: true, style: true, imageUrl: true, coverYoutubeId: true, coverUseAvatar: true },
    }),
    concertIndex(),
    genreTable(),
  ]);
  const genreById = new Map(genres.map((g) => [g.id, g]));
  const picks: { artist: (typeof artists)[number]; own: IndexedConcert[]; latest: IndexedConcert; mostWatched: IndexedConcert }[] = [];
  for (const id of ids) {
    const artist = artists.find((a) => a.id === id);
    const own = index.filter((r) => r.artistIds.includes(id) && !r.artistIds.some((a) => excludeArtistIds.includes(a)));
    if (!artist || !own.length) continue;
    // An official concert is the one suggested whenever the artist has one (bootlegs come after).
    const bootlegLast = (a: IndexedConcert, b: IndexedConcert) => Number(a.bootleg) - Number(b.bootleg);
    const newestFirst = [...own].sort((a, b) => bootlegLast(a, b) || b.publishedAt.getTime() - a.publishedAt.getTime() || a.id - b.id);
    const mostWatched = [...own].sort((a, b) => bootlegLast(a, b) || b.viewCount - a.viewCount || a.id - b.id)[0];
    picks.push({ artist, own: newestFirst, latest: newestFirst[0], mostWatched });
  }
  const views = new Map((await concertViewsInOrder(picks.flatMap((p) => [p.latest.id, p.mostWatched.id]))).map((v) => [v.id, v]));
  const cards: ArtistCard[] = [];
  for (const { artist, own, latest, mostWatched } of picks) {
    const latestView = views.get(latest.id);
    const mostWatchedView = views.get(mostWatched.id);
    // Gone from the site since the index was read (a few minutes at most): no card rather than a dead one.
    if (!latestView || !mostWatchedView) continue;
    const genreCount = new Map<string, { slug: string; name: string; n: number; order: number }>();
    for (const r of own)
      for (const g of r.genreIds.map((id) => genreById.get(id)).filter((g) => g !== undefined)) {
        const e = genreCount.get(g.slug) ?? { slug: g.slug, name: g.name, n: 0, order: g.sortOrder };
        e.n++;
        genreCount.set(g.slug, e);
      }
    cards.push({
      slug: artist.slug,
      name: artist.name,
      origin: artist.origin,
      bornYear: artist.bornYear,
      style: artist.style,
      genres: [...genreCount.values()].sort((a, b) => b.n - a.n || a.order - b.order).map(({ slug, name }) => ({ slug, name })),
      concerts: own.length,
      cover: artistCover(artist, own),
      mostWatched: mostWatchedView,
      latest: latestView,
    });
  }
  return cards;
}

/** Every genre (a few dozen rows), for the artist cards. Cached for a few minutes (src/lib/memo.ts). */
const genreTable = cached("genreTable", () => getDb().genre.findMany({ select: { id: true, slug: true, name: true, sortOrder: true } }));

/** "You might also like" for whatever is playing: similar artists with a concert to play next. */
export async function recommendationsFor(youtubeId: string, limit = 4): Promise<ArtistCard[] | null> {
  const concert = await getDb().concert.findFirst({ where: { ...VISIBLE, youtubeId }, select: { credits: { select: { artistId: true } } } });
  if (!concert) return null;
  const playing = concert.credits.map((c) => c.artistId);
  const ids = await similarArtistIds(playing);
  return (await artistCards(ids.slice(0, limit * 3), playing)).slice(0, limit);
}

/**
 * IDs a band is known by elsewhere, for structured data (sameAs) and the "Elsewhere" line. Only what the
 * jobs have stored: the entity links job (src/lib/entity-links.ts) first, then the collector's and the
 * photo job's lookups.
 */
async function bandIds(artist: {
  id: number;
  name: string;
  youtubeChannelId: string | null;
  mbid: string | null;
  wikidataId: string | null;
  wikipediaUrl: string | null;
}) {
  const [lookup, photoCheck] = await Promise.all([
    artist.mbid ? null : getDb().artistLookup.findUnique({ where: { nameKey: nameKey(artist.name) }, select: { mbid: true } }),
    artist.wikidataId ? null : getDb().bandPhotoCheck.findUnique({ where: { artistId: artist.id }, select: { wikidataId: true } }),
  ]);
  return {
    mbid: artist.mbid ?? lookup?.mbid ?? null,
    wikidataId: artist.wikidataId ?? photoCheck?.wikidataId ?? null,
    wikipediaUrl: artist.wikipediaUrl,
    youtubeChannelId: artist.youtubeChannelId,
  };
}

/** The band's newest concert with a setlist, for its page's title, lead and top block (src/lib/latest-setlist.ts). */
async function latestSetlistOf(concerts: ConcertView[], songs: SiblingConcert[]): Promise<LatestSetlist | null> {
  const pick = pickLatestSetlistConcert(concerts, new Map(songs.map((s) => [s.id, s.songs?.length ?? 0])));
  if (!pick) return null;
  const row = await getDb().concert.findUnique({ where: { id: pick.id }, select: { setlist: true, setlistSource: true } });
  const view = row ? readSetlist(row.setlist, row.setlistSource) : null;
  return view ? latestSetlistFrom(pick, view.tracks, concerts.length) : null;
}

export async function getArtistPage(slug: string) {
  const db = getDb();
  const artist = await db.artist.findFirst({ where: { slug, ...PAGE_ARTIST } });
  if (!artist) return null;
  const [rows, songs, ids, albumRows] = await Promise.all([
    findConcerts({
      where: { ...VISIBLE, credits: { some: { artistId: artist.id } } },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
    }),
    bandConcertsWithSongs(artist.id),
    bandIds(artist),
    db.artistLiveAlbum.findMany({ where: { artistId: artist.id }, select: { mbid: true, title: true, year: true } }),
  ]);
  /** Live albums from MusicBrainz (src/lib/live-albums.ts), each tied to our concert when that is certain. */
  const liveAlbums = liveAlbumViews(albumRows, rows.map((r) => ({ slug: r.slug, venue: r.venue, performedYear: r.performedYear })));
  /** Song titles of each of the band's setlists (answers: "most played live"). */
  const setlists = songs.map((s) => s.songs).filter((x): x is string[] => Boolean(x?.length));
  const views = rows.map(toConcertView);
  const latest = await latestSetlistOf(views, songs);
  // Similar artists: from the similarity job; the profile's hand-written list only when the job has none yet.
  const computed = await similarArtistIds([artist.id]);
  if (computed.length) {
    const cards = (await artistCards(computed.slice(0, 16), [artist.id])).slice(0, 8);
    const similar = cards.map((c) => ({ slug: c.slug, name: c.name, concerts: c.concerts, cover: c.cover }));
    return { artist, concerts: views, raw: rows, similar, similarCards: cards, setlists, ids, liveAlbums, latest };
  }
  // Only names we actually have a page (and concerts) for.
  const similarRows = artist.similarNames.length
    ? await db.artist.findMany({
        where: { name: { in: artist.similarNames }, ...PAGE_ARTIST },
        include: { _count: { select: { credits: { where: { concert: VISIBLE } } } }, credits: newestCredit },
      })
    : [];
  const similar = artist.similarNames
    .map((name) => similarRows.find((a) => a.name === name))
    .filter((a) => a !== undefined)
    .map((a) => ({ slug: a.slug, name: a.name, concerts: a._count.credits, cover: artistCover(a, a.credits.map((c) => c.concert)) }));
  return { artist, concerts: views, raw: rows, similar, similarCards: [] as ArtistCard[], setlists, ids, liveAlbums, latest };
}

export async function getVenuePage(slug: string) {
  const venue = await getDb().venue.findUnique({ where: { slug } });
  if (!venue) return null;
  const rows = await findConcerts({ where: { ...VISIBLE, venueId: venue.id }, orderBy: [{ publishedAt: "desc" }, { id: "asc" }] });
  return { venue: { ...venue, country: countryName(venue.country) }, concerts: rows.map(toConcertView) };
}

/**
 * For a bootleg hidden behind its official version (owner, 20 Nov 2026), the official concert's slug, so its old
 * address leads there (a temporary redirect: the bootleg comes back if the official version goes). Null otherwise.
 */
export async function officialTwinSlug(slug: string): Promise<string | null> {
  const row = await getDb().concert.findUnique({ where: { slug }, select: { sourceKind: true, status: true, officialTwinId: true } });
  if (!row || row.sourceKind !== "FAN_PRO_SHOT" || row.status !== "HIDDEN" || row.officialTwinId === null) return null;
  const twin = await getDb().concert.findFirst({ where: { ...VISIBLE, id: row.officialTwinId }, select: { slug: true } });
  return twin?.slug ?? null;
}

/** The kept venue's slug for the old slug of a merged venue (admin op merge-venue), or null. */
export async function venueAliasTarget(slug: string): Promise<string | null> {
  const alias = await getDb().venueAlias.findUnique({ where: { slug }, select: { venue: { select: { slug: true } } } });
  return alias?.venue.slug ?? null;
}

// ---- Festival and venue years ("Pinkpop 1995", src/lib/venue-years.ts) ----

/** Every concert played at a place in one year, in the order they were played. Null when there is none. */
export async function getVenueYearPage(slug: string, year: number) {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null;
  const venue = await getDb().venue.findUnique({ where: { slug } });
  if (!venue) return null;
  const [rows, years] = await Promise.all([
    findConcerts({
      where: { ...VISIBLE, venueId: venue.id, performedYear: year },
      orderBy: [{ performedOn: "asc" }, { id: "asc" }],
    }),
    getDb().concert.groupBy({
      by: ["performedYear"],
      where: { ...VISIBLE, venueId: venue.id, performedYear: { not: null } },
      _count: { _all: true },
    }),
  ]);
  if (!rows.length) return null;
  return {
    venue: { ...venue, country: countryName(venue.country) },
    year,
    concerts: rows.map(toConcertView),
    /** Every year with a concert at this place, newest first, with how many. */
    years: years.map((y) => ({ year: y.performedYear!, count: y._count._all })).sort((a, b) => b.year - a.year),
  };
}

/** Every place and year with a visible concert, and how many (decade pages, llms-full.txt). */
async function venueYearIndexUncached(): Promise<VenueYear[]> {
  try {
    const rows = await getDb().concert.groupBy({
      by: ["venueId", "performedYear"],
      where: { ...VISIBLE, venueId: { not: null }, performedYear: { not: null } },
      _count: { _all: true },
    });
    const venues = await getDb().venue.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.venueId!))] } }, select: { id: true, slug: true, name: true } });
    const byId = new Map(venues.map((v) => [v.id, v]));
    return rows
      .map((r) => ({ slug: byId.get(r.venueId!)?.slug ?? "", name: byId.get(r.venueId!)?.name ?? "", year: r.performedYear!, count: r._count._all }))
      .filter((r) => r.slug)
      .sort((a, b) => a.year - b.year || a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function getGenrePage(slug: string) {
  const genre = await getDb().genre.findUnique({ where: { slug } });
  if (!genre) return null;
  const rows = await findConcerts({
    where: { ...VISIBLE, genres: { some: { genreId: genre.id } } },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
  });
  return { genre, concerts: rows.map(toConcertView) };
}

// ---- "Best of" rankings (src/lib/best.ts) ----

/**
 * Every ranking the catalogue can make, with how many concerts each has. Rankings are official concerts only
 * (owner, 20 Nov 2026: bootlegs are kept out of "best of"), so they are counted apart.
 */
async function bestCatalogueUncached(): Promise<BestList[]> {
  const db = getDb();
  const OFFICIAL = { ...VISIBLE, ...OFFICIAL_ONLY };
  const [total, years, genreRows, kindRows] = await Promise.all([
    db.concert.count({ where: OFFICIAL }),
    db.concert.groupBy({ by: ["performedYear"], where: { ...OFFICIAL, performedYear: { not: null } }, _count: { _all: true } }),
    db.genre.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { concerts: { where: { concert: OFFICIAL } } } } } }),
    db.venueKind.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { concerts: { where: OFFICIAL } } } } }),
  ]);
  const byDecade = new Map<number, number>();
  for (const r of years) {
    const start = Math.floor(r.performedYear! / 10) * 10;
    byDecade.set(start, (byDecade.get(start) ?? 0) + r._count._all);
  }
  const decades = [...byDecade.entries()].sort(([a], [b]) => a - b).map(([start, count]) => ({ label: decadeOf(start), count }));
  return bestLists({
    total,
    decades,
    genres: genreRows.map((g) => ({ slug: g.slug, name: g.name, count: g._count.concerts })).filter((g) => g.count > 0),
    venueKinds: kindRows.map((k) => ({ slug: k.slug, count: k._count.concerts })).filter((k) => k.count > 0),
  });
}

/** A ranking and its concerts, most watched first (at most BEST_SIZE). Null for an unknown or empty ranking. */
export async function getBestPage(slug: string) {
  const list = (await bestCatalogue()).find((l) => l.slug === slug);
  if (!list) return null;
  return { list, concerts: await bestConcerts(list, BEST_SIZE) };
}

/** The database filter for what a ranking covers (on top of the visible, official concerts). */
export function bestScope(list: Pick<BestList, "kind" | "key">): object {
  return list.kind === "decade"
    ? { performedYear: { gte: parseDecade(list.key!)!, lte: parseDecade(list.key!)! + 9 } }
    : list.kind === "genre"
      ? { genres: { some: { genre: { slug: list.key! } } } }
      : list.kind === "place"
        ? { venueKind: { slug: list.key! } }
        : {};
}

/** A ranking's first `take` concerts, most watched first: official concerts only (bootlegs stay out of "best of"). */
export async function bestConcerts(list: Pick<BestList, "kind" | "key">, take: number): Promise<ConcertView[]> {
  const rows = await findConcerts({ where: { AND: [VISIBLE, OFFICIAL_ONLY, bestScope(list)] }, orderBy: [{ viewCount: "desc" }, { id: "asc" }], take });
  return rows.map(toConcertView);
}

// ---- Full concerts in HD (src/lib/hd.ts) ----

/** How many official concerts YouTube reports in HD (bootlegs are kept out, as in the rankings). */
async function hdCountUncached(): Promise<number> {
  return getDb().concert.count({ where: { AND: [VISIBLE, OFFICIAL_ONLY, HD_WHERE] } });
}

/** The HD page: every official HD concert counted, the HD_SIZE most watched listed. */
export async function getHdPage() {
  const [total, rows] = await Promise.all([
    hdCount(),
    findConcerts({ where: { AND: [VISIBLE, OFFICIAL_ONLY, HD_WHERE] }, orderBy: [{ viewCount: "desc" }, { id: "asc" }], take: HD_SIZE }),
  ]);
  return { total, concerts: rows.map(toConcertView) };
}

// ---- Index pages ----

/** Picture for an artist, venue or genre: the thumbnail of its newest visible concert. */
export interface Cover {
  /** Empty for a portrait. */
  youtubeId: string;
  thumbnail: ThumbnailSources;
  /** True: the artist's own square picture (channel avatar), shown whole. False: a concert thumbnail, cropped. */
  portrait: boolean;
}

/** Sizes of a YouTube channel avatar (the URL carries the size as "=s800"). */
export function avatarSources(url: string): ThumbnailSources {
  const at = (px: number) => (/=s\d+/.test(url) ? url.replace(/=s\d+/, `=s${px}`) : url);
  return { src: at(400), srcSet: `${at(200)} 200w, ${at(400)} 400w, ${at(800)} 800w`, width: 800, height: 800 };
}

type CoverConcert = { youtubeId: string; thumbnailUrl: string | null };

/**
 * An artist's picture. Owner decision (13 Nov 2026): a concert thumbnail comes first (the most engaging
 * picture): the one chosen for the artist (a person, least baked-in text) when it is visible, else
 * the newest. The channel avatar is shown only when every thumbnail is graphics and text, or there
 * is no thumbnail at all.
 * @param concerts the artist's visible concerts, newest first
 */
function artistCover(
  artist: { imageUrl: string | null; coverYoutubeId: string | null; coverUseAvatar: boolean },
  concerts: CoverConcert[],
): Cover | null {
  const avatar = artist.imageUrl ? { youtubeId: "", thumbnail: avatarSources(artist.imageUrl), portrait: true } : null;
  if (artist.coverUseAvatar && avatar) return avatar;
  return cover(concerts.find((s) => s.youtubeId === artist.coverYoutubeId) ?? concerts[0]) ?? avatar;
}
function cover(concert: { youtubeId: string; thumbnailUrl: string | null } | undefined): Cover | null {
  return concert ? { youtubeId: concert.youtubeId, thumbnail: thumbnailSources(concert.youtubeId, concert.thumbnailUrl), portrait: false } : null;
}
const newestCredit = {
  where: { concert: VISIBLE },
  orderBy: { concert: { publishedAt: "desc" as const } },
  select: { concert: { select: { youtubeId: true, thumbnailUrl: true } } },
};

async function listArtistsUncached() {
  const rows = await getDb().artist.findMany({
    where: PAGE_ARTIST,
    orderBy: { name: "asc" },
    include: { _count: { select: { credits: { where: { concert: VISIBLE } } } }, credits: newestCredit },
  });
  return rows.map((a) => ({ id: a.id, slug: a.slug, name: a.name, concerts: a._count.credits, cover: artistCover(a, a.credits.map((c) => c.concert)) }));
}

/**
 * The Festivals index (owner decision, 13 Nov 2026: festivals only, no clubs or other venues):
 * places with at least one visible concert played in the Festival venueKind. Other venues keep their
 * own page, reached from their concerts.
 */
async function listVenuesUncached() {
  const FESTIVAL = { ...VISIBLE, venueKind: { slug: "festival" } };
  const rows = await getDb().venue.findMany({
    where: { concerts: { some: FESTIVAL } },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { concerts: { where: VISIBLE } } },
      concerts: { where: VISIBLE, orderBy: { publishedAt: "desc" }, take: 1, select: { youtubeId: true, thumbnailUrl: true } },
    },
  });
  return rows.map((v) => ({
    slug: v.slug,
    name: v.name,
    city: v.city,
    country: countryName(v.country),
    concerts: v._count.concerts,
    cover: cover(v.concerts[0]),
  }));
}

async function listGenresUncached() {
  const genres = (await filterOptions()).genres;
  const newest = await getDb().genre.findMany({
    where: { slug: { in: genres.map((g) => g.slug) } },
    select: {
      slug: true,
      concerts: {
        where: { concert: VISIBLE },
        orderBy: { concert: { publishedAt: "desc" } },
        take: 1,
        select: { concert: { select: { youtubeId: true, thumbnailUrl: true } } },
      },
    },
  });
  const bySlug = new Map(newest.map((g) => [g.slug, cover(g.concerts[0]?.concert)]));
  return genres.map((g) => ({ ...g, cover: bySlug.get(g.slug) ?? null }));
}

// ---- Home page feature ----

/**
 * The concert featured at the top of the home page: the latest concert of today's artist.
 * Artists take turns, one per day, in A–Z order. Only headline artists with a visible concert take part.
 */
export async function featuredConcert(now = new Date()): Promise<ConcertView | null> {
  const artists = await getDb().artist.findMany({
    where: { credits: { some: { role: "MAIN", concert: VISIBLE } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const artist = pickForDay(artists, now);
  if (!artist) return null;
  const [row] = await findConcerts({
    where: { ...VISIBLE, credits: { some: { artistId: artist.id, role: "MAIN" } } },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
    take: 1,
  });
  return row ? toConcertView(row) : null;
}

// ---- Map (phase 4, step 2) ----

export interface MapArtist extends ArtistCard {
  /** Position, -1..1, centre at 0,0, y downward. Closer = more alike. */
  x: number;
  y: number;
}

/** Artists that can be on the map or searched: those with a visible concert, A–Z. */
async function mapArtistIndexUncached(): Promise<{ slug: string; name: string }[]> {
  const rows = await getDb().artist.findMany({
    where: PAGE_ARTIST,
    orderBy: { name: "asc" },
    select: { slug: true, name: true, aka: true },
  });
  return rows.map(({ slug, name }) => ({ slug, name }));
}

/**
 * Free text to the closest artist: exact name or alias first, then a name starting with the text,
 * then a name containing it. Null when nothing matches.
 */
export async function findArtistByText(text: string): Promise<{ slug: string; name: string } | null> {
  const key = nameKey(text);
  if (!key) return null;
  const rows = await getDb().artist.findMany({
    where: PAGE_ARTIST,
    orderBy: { name: "asc" },
    select: { slug: true, name: true, aka: true },
  });
  const keys = (a: (typeof rows)[number]) => [a.name, a.aka].filter((n): n is string => Boolean(n)).map(nameKey);
  const hit =
    rows.find((a) => keys(a).includes(key)) ??
    rows.find((a) => keys(a).some((k) => k.startsWith(key))) ??
    rows.find((a) => keys(a).some((k) => k.includes(key)));
  return hit ? { slug: hit.slug, name: hit.name } : null;
}

/** The artist the map starts from when nothing was searched: today's featured artist. */
export async function defaultMapArtist(now = new Date()): Promise<string | null> {
  const concert = await featuredConcert(now);
  return concert?.artists.find((a) => a.role === "MAIN")?.slug ?? concert?.artists[0]?.slug ?? null;
}

export const MAP_SIZE = 12;

/**
 * The map around one artist: the centre's card and up to MAP_SIZE neighbours, best first, each with
 * a position. Optional genre slugs keep only neighbours with a visible concert in one of those genres.
 * No score leaves the server: the order and the positions carry the ranking.
 */
export async function getMap(slug: string, genreSlugs: string[] = []): Promise<{ centre: ArtistCard; artists: MapArtist[] } | null> {
  const db = getDb();
  const artist = await db.artist.findFirst({ where: { slug, ...PAGE_ARTIST }, select: { id: true } });
  if (!artist) return null;
  const [centre] = await artistCards([artist.id]);
  if (!centre) return null;

  let ids = await similarArtistIds([artist.id]);
  if (genreSlugs.length) {
    const inGenres = await db.artist.findMany({
      where: { id: { in: ids }, credits: { some: { concert: { ...VISIBLE, genres: { some: { genre: { slug: { in: genreSlugs } } } } } } } },
      select: { id: true },
    });
    const keep = new Set(inGenres.map((a) => a.id));
    ids = ids.filter((id) => keep.has(id));
  }
  const cards = await artistCards(ids.slice(0, MAP_SIZE * 2));
  const shown = cards.slice(0, MAP_SIZE);
  const idBySlug = new Map((await db.artist.findMany({ where: { slug: { in: shown.map((c) => c.slug) } }, select: { id: true, slug: true } })).map((a) => [a.slug, a.id]));
  const shownIds = shown.map((c) => idBySlug.get(c.slug)!);

  const pairs = await db.artistSimilarity.findMany({
    where: { artistId: { in: shownIds }, similarId: { in: shownIds } },
    select: { artistId: true, similarId: true, score: true },
  });
  const pairScore = new Map(pairs.map((p) => [`${p.artistId}:${p.similarId}`, p.score]));
  const points = new Map(layoutMap(shownIds, (a, b) => pairScore.get(`${a}:${b}`) ?? 0).map((p) => [p.id, p]));

  return {
    centre,
    artists: shown.map((c, i) => {
      const p = points.get(shownIds[i])!;
      return { ...c, x: p.x, y: p.y };
    }),
  };
}

const SONG_CATALOGUE_TTL_MS = 3_600_000;

/** Cached for a few minutes (src/lib/memo.ts). */
export const latestConcerts = cached("latestConcerts", latestConcertsUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const mostWatchedConcerts = cached("mostWatchedConcerts", mostWatchedConcertsUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const filterOptions = cached("filterOptions", filterOptionsUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const listArtists = cached("listArtists", listArtistsUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const listVenues = cached("listVenues", listVenuesUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const listGenres = cached("listGenres", listGenresUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const mapArtistIndex = cached("mapArtistIndex", mapArtistIndexUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const decadeIndex = cached("decadeIndex", decadeIndexUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const bestCatalogue = cached("bestCatalogue", bestCatalogueUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const hdCount = cached("hdCount", hdCountUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const venueYearIndex = cached("venueYearIndex", venueYearIndexUncached);

/** Cached for a few minutes (src/lib/memo.ts). */
export const listTours = cached("listTours", listToursUncached);

/** Cached for a few minutes (src/lib/memo.ts): one entry per band, shared by all its song pages. */
export const bandSongData = cached("bandSongData", bandSongDataUncached);

/**
 * Cached for an hour (src/lib/memo.ts): it reads every setlist (the biggest column), and only the sitemap and
 * llms-full.txt use it, both rebuilt at most hourly. Off when PAGE_CACHE_SECONDS=0.
 */
export const songCatalogue = cached("songCatalogue", songCatalogueUncached, SONG_CATALOGUE_TTL_MS);

/** Visible-concert lists for other modules (e.g. src/lib/home.ts): any where/order, as page-ready views. */
export async function findConcertViews(args: { where: object; orderBy?: object | object[]; take?: number }): Promise<ConcertView[]> {
  return (await findConcerts({ ...args, where: { AND: [VISIBLE, args.where] } })).map(toConcertView);
}

/** Everything /llms.txt and /llms-full.txt list (src/lib/llms.ts): every band, place, genre, decade and tour with concerts. */
export async function llmsData() {
  const [bands, options, genres, decades, tours, venueYears, best, hd] = await Promise.all([
    listArtists(),
    filterOptions(),
    listGenres(),
    decadeIndex(),
    listTours(),
    venueYearIndex(),
    bestCatalogue(),
    hdCount(),
  ]);
  return {
    venueYears,
    hd,
    best: best.filter(bestIsStrong).map((l) => ({ slug: l.slug, title: bestHeading(l), count: shownIn(l) })),
    // Official concerts ("STAGEDIVE in numbers", src/lib/stats.ts): the overall ranking counts them all.
    stats: best.find((l) => l.kind === "all")?.count ?? 0,
    bands: bands.map((b) => ({ slug: b.slug, name: b.name, concerts: b.concerts })),
    venues: options.venues.map((v) => ({ slug: v.slug, name: v.name, concerts: v.count })),
    genres: genres.map((g) => ({ slug: g.slug, name: g.name, count: g.count })),
    decades: decades.filter((d) => parseDecade(d.label) !== null).map((d) => ({ label: d.label, count: d.count })),
    tours,
  };
}

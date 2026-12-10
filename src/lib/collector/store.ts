// Database side of the collector: find duplicates, save accepted concerts, record decisions, refresh.
import type { PrismaClient } from "../../generated/prisma/client";
import { VENUE_KINDS, SITE_GENRES } from "../catalogue";
import { countryName, matchVenue } from "../places";
import { slugify } from "../slug";
import { thumbnailUrl, type ThumbnailName } from "../thumbnails";
import type { ExistingConcert } from "./bootleg";
import { bootlegSlug, officialTwinOf, twinAction } from "./bootleg-publish";
import type { FullClassification } from "./classify";
import { isSameConcert, readPerformed, resolveDuplicate, type ConcertIdentity } from "./rules";
import { decideTour, findOrCreateTour } from "./tours";
import type { YouTubeVideo } from "./youtube";

export interface NewConcert {
  video: YouTubeVideo;
  /** `tour`: the band's tour as Claude Haiku read it from the text (lane answers), a hint for when the regex is unsure. */
  classification: FullClassification & { tour?: string };
  channel: { youtubeChannelId: string; name: string; isOfficial: boolean };
  thumbnail: ThumbnailName | null;
  /**
   * A bootleg (owner, 20 Nov 2026): stored with sourceKind FAN_PRO_SHOT and the fan channel's name for the
   * credit "From <channel>". Any official version of the same concert wins over it.
   */
  bootleg?: { creditName: string };
}

function identityOfNew(n: NewConcert): ConcertIdentity {
  return {
    youtubeId: n.video.youtubeId,
    artistSlugs: n.classification.mainArtists.map(slugify),
    venueName: n.classification.venue || null,
    publishedAt: n.video.publishedAt,
    durationSeconds: n.video.durationSeconds,
    isOfficial: n.channel.isOfficial,
    channelId: n.channel.youtubeChannelId,
    isBootleg: Boolean(n.bootleg),
  };
}

/** Existing concerts by any of the same main artists, as identities for duplicate checks. */
async function candidatesForDuplicate(db: PrismaClient, artistSlugs: string[]) {
  const rows = await db.concert.findMany({
    where: { credits: { some: { role: "MAIN", artist: { slug: { in: artistSlugs } } } } },
    include: { credits: { include: { artist: true } }, venue: true, channel: true },
  });
  return rows.map((r) => ({
    id: r.id,
    curated: r.curated,
    identity: {
      youtubeId: r.youtubeId,
      artistSlugs: r.credits.filter((c) => c.role === "MAIN").map((c) => c.artist.slug),
      venueName: r.venue?.name ?? null,
      publishedAt: r.publishedAt,
      durationSeconds: r.durationSeconds,
      isOfficial: r.channel.isOfficial,
      channelId: r.channel.youtubeChannelId ?? `db:${r.channelId}`,
      isBootleg: r.sourceKind === "FAN_PRO_SHOT",
    } satisfies ConcertIdentity,
  }));
}

export type SaveResult =
  | { status: "created"; concertId: number; slug: string; hiddenBootlegs?: string[] }
  | { status: "duplicate"; ofYoutubeId: string }
  | { status: "replaced"; concertId: number; slug: string; replacedYoutubeId: string; hiddenBootlegs?: string[] };

/**
 * A concert's address before the bootleg ending: band, venue, year ("metallica-the-metro-1983"); the city when the
 * venue is unknown ("inxs-buenos-aires-1991"); band and year when both are (2 Dec 2026: never the video title,
 * which gave addresses like "inxs-50-fps-inxs-live-buenos-aires-argen-1991"). Pure, for tests.
 */
export function concertSlugBase(artist: string, venue: string | null | undefined, city: string | null | undefined, year: number): string {
  const place = (venue ?? "").trim() || (city ?? "").trim();
  return slugify([artist, place, year].filter((x) => String(x).trim()).join(" "));
}

async function uniqueSlug(db: PrismaClient, base: string, youtubeId: string): Promise<string> {
  const taken = await db.concert.findUnique({ where: { slug: base }, select: { youtubeId: true } });
  if (!taken || taken.youtubeId === youtubeId) return base;
  return `${base}-${youtubeId.toLowerCase()}`;
}

/**
 * Save an accepted concert, unless the same concert is already listed.
 * A fan upload is replaced by the official upload of the same concert; hand-picked concerts are never replaced.
 * Bootlegs (owner, 20 Nov 2026): a bootleg never replaces anything; a concert of the official path hides every
 * bootleg of the same concert (status HIDDEN, officialTwinId set: shown again by the refresh if it goes).
 */
/**
 * The site's genres in a classification, each once. A genre named twice by the classifier made the
 * concert's genre rows collide (`concert_genres_pkey`) and failed the whole run on 10 Dec 2026.
 */
export function siteGenreNames(genres: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of genres) {
    if (!(SITE_GENRES as readonly string[]).includes(name)) continue;
    const key = slugify(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export async function saveConcert(db: PrismaClient, n: NewConcert): Promise<SaveResult> {
  const identity = identityOfNew(n);
  const existing = await candidatesForDuplicate(db, identity.artistSlugs);
  const dup = existing.find((e) => isSameConcert(e.identity, identity));
  if (dup) {
    if (dup.curated || resolveDuplicate(dup.identity, identity) === "keep-existing") {
      return { status: "duplicate", ofYoutubeId: dup.identity.youtubeId };
    }
  }

  const c = n.classification;
  const v = n.video;
  // The year it was played, as on seed concerts ("metallica-the-metro-1983"); the upload year when unknown.
  const year = readPerformed(c.performed).performedYear ?? v.publishedAt.getUTCFullYear();
  const plainSlug = concertSlugBase(c.mainArtists[0], c.venue, c.city, year);
  const baseSlug = n.bootleg ? bootlegSlug(plainSlug) : plainSlug;
  // A bootleg replaced by an official version is hidden (kept, so it can come back); anything else is deleted.
  const hideDup = Boolean(dup?.identity.isBootleg);

  return db.$transaction(async (tx) => {
    if (dup && !hideDup) await tx.concert.delete({ where: { id: dup.id } });

    const channel = await tx.channel.upsert({
      where: { youtubeChannelId: n.channel.youtubeChannelId },
      create: { youtubeChannelId: n.channel.youtubeChannelId, name: await freeChannelName(tx as unknown as PrismaClient, n.channel), isOfficial: n.channel.isOfficial, kind: n.channel.isOfficial ? "MIXED" : "UNKNOWN" },
      update: {},
    });

    const venue = c.venue ? await findOrCreateVenue(tx as unknown as PrismaClient, c.venue, c.city || null, c.country || null) : null;

    const venueKind =
      c.venueKind !== "Unknown" && (VENUE_KINDS as readonly string[]).includes(c.venueKind)
        ? await tx.venueKind.findUnique({ where: { slug: slugify(c.venueKind) } })
        : null;

    const credits: { artistId: number; role: "MAIN" | "WITH"; creditNote: string | null; position: number }[] = [];
    let position = 0;
    for (const name of c.mainArtists) {
      const artist = await tx.artist.upsert({ where: { slug: slugify(name) }, create: { slug: slugify(name), name }, update: {} });
      if (!credits.some((x) => x.artistId === artist.id)) credits.push({ artistId: artist.id, role: "MAIN", creditNote: null, position: position++ });
    }
    for (const collab of c.collaborators) {
      if (!collab.name.trim() || !slugify(collab.name)) continue;
      const artist = await tx.artist.upsert({ where: { slug: slugify(collab.name) }, create: { slug: slugify(collab.name), name: collab.name.trim() }, update: {} });
      if (!credits.some((x) => x.artistId === artist.id)) credits.push({ artistId: artist.id, role: "WITH", creditNote: collab.note.trim() || null, position: position++ });
    }

    // Genre rows are created on first use (the artist-only genres were added after the seed import).
    const genreRows = [];
    for (const name of siteGenreNames(c.genres)) {
      const genreSlug = slugify(name);
      genreRows.push(
        await tx.genre.upsert({
          where: { slug: genreSlug },
          create: { slug: genreSlug, name, sortOrder: (SITE_GENRES as readonly string[]).indexOf(name) },
          update: {},
        }),
      );
    }
    const now = new Date();
    const slug = await uniqueSlug(tx as unknown as PrismaClient, baseSlug, v.youtubeId);
    // The main band's own tour, when the video's text names it (owner, 21 Nov 2026): the regex, then Haiku's reading.
    // Unsure with no answer: tourCheckedAt stays empty and the tours backfill asks Haiku later.
    const mains = credits.filter((x) => x.role === "MAIN");
    const tour = decideTour(
      { title: v.title, description: v.description, band: c.mainArtists[0] ?? "", performedYear: readPerformed(c.performed).performedYear },
      c.tour ? { tour: c.tour } : null,
    );
    const tourRow =
      tour.name && c.mainArtists[0]
        ? await findOrCreateTour(tx as unknown as PrismaClient, mains.length === 1 ? { id: mains[0].artistId, name: c.mainArtists[0] } : null, tour.name)
        : null;
    const concert = await tx.concert.create({
      data: {
        youtubeId: v.youtubeId,
        slug,
        title: v.title,
        durationSeconds: v.durationSeconds,
        viewCount: v.viewCount,
        publishedAt: new Date(Date.UTC(v.publishedAt.getUTCFullYear(), v.publishedAt.getUTCMonth(), v.publishedAt.getUTCDate())),
        ...readPerformed(c.performed),
        city: c.city || null,
        country: countryName(c.country),
        writeUp: c.writeUp || null,
        thumbnailUrl: n.thumbnail ? thumbnailUrl(v.youtubeId, n.thumbnail) : null,
        source: "COLLECTOR",
        status: "PUBLISHED",
        sourceKind: n.bootleg ? "FAN_PRO_SHOT" : "OFFICIAL",
        creditName: n.bootleg?.creditName || null,
        curated: false,
        embeddable: v.embeddable,
        privacyStatus: v.privacyStatus,
        madeForKids: v.madeForKids,
        definition: v.definition ?? null,
        ytCheckedAt: now,
        ytRefreshedAt: now,
        channelId: channel.id,
        venueId: venue?.id ?? null,
        venueKindId: venueKind?.id ?? null,
        tourId: tourRow?.id ?? null,
        tourCheckedAt: tour.settled ? now : null,
        credits: { create: credits },
        genres: { create: genreRows.map((g) => ({ genreId: g.id })) },
      },
    });
    // The official path: the bootleg it replaces, and every other listed bootleg of the same concert, is hidden behind it.
    const hiddenBootlegs: string[] = [];
    if (dup && hideDup) {
      const hidden = await tx.concert.update({ where: { id: dup.id }, data: { status: "HIDDEN", officialTwinId: concert.id }, select: { slug: true } });
      hiddenBootlegs.push(hidden.slug);
    }
    if (!n.bootleg) {
      const mains = credits.filter((x) => x.role === "MAIN").map((x) => x.artistId);
      hiddenBootlegs.push(...(await hideBootlegTwins(tx as unknown as PrismaClient, concert.id, mains)));
    }
    return dup
      ? { status: "replaced" as const, concertId: concert.id, slug, replacedYoutubeId: dup.identity.youtubeId, hiddenBootlegs }
      : { status: "created" as const, concertId: concert.id, slug, hiddenBootlegs };
  }, { timeout: 20_000, maxWait: 10_000 }); // Neon from GitHub Actions can be slow: 5 s was too short (20 Nov 2026)
}

// ---------- Bootlegs: an official version always wins (owner, 20 Nov 2026) ----------

const twinSelect = {
  id: true,
  youtubeId: true,
  slug: true,
  status: true,
  sourceKind: true,
  officialTwinId: true,
  embeddable: true,
  privacyStatus: true,
  city: true,
  performedYear: true,
  performedOn: true,
  durationSeconds: true,
  publishedAt: true,
  venue: { select: { name: true } },
  channel: { select: { youtubeChannelId: true, isOfficial: true } },
  credits: { where: { role: "MAIN" as const }, select: { artist: { select: { name: true } } } },
} as const;

interface TwinRow {
  id: number;
  youtubeId: string;
  slug: string;
  status: "PUBLISHED" | "HIDDEN" | "REMOVED";
  sourceKind: "OFFICIAL" | "FAN_PRO_SHOT";
  officialTwinId: number | null;
  embeddable: boolean;
  privacyStatus: string;
  city: string | null;
  performedYear: number | null;
  performedOn: Date | null;
  durationSeconds: number;
  publishedAt: Date;
  venue: { name: string } | null;
  channel: { youtubeChannelId: string | null; isOfficial: boolean };
  credits: { artist: { name: string } }[];
}

function asExisting(r: TwinRow): ExistingConcert & { id: number } {
  return {
    id: r.id,
    youtubeId: r.youtubeId,
    slug: r.slug,
    artists: r.credits.map((c) => c.artist.name),
    venue: r.venue?.name ?? null,
    city: r.city,
    performedYear: r.performedYear,
    performedOn: r.performedOn,
    durationSeconds: r.durationSeconds,
    publishedAt: r.publishedAt,
    channelId: r.channel.youtubeChannelId ?? "",
    isOfficial: r.channel.isOfficial,
    bootleg: r.sourceKind === "FAN_PRO_SHOT",
  };
}

/** Hide the published bootlegs that are the same concert as this official one. Returns their slugs. */
async function hideBootlegTwins(db: PrismaClient, officialId: number, mainArtistIds: number[]): Promise<string[]> {
  if (!mainArtistIds.length) return [];
  const official = (await db.concert.findUnique({ where: { id: officialId }, select: twinSelect })) as TwinRow | null;
  if (!official) return [];
  const bootlegs = (await db.concert.findMany({
    where: { sourceKind: "FAN_PRO_SHOT", status: "PUBLISHED", credits: { some: { role: "MAIN", artistId: { in: mainArtistIds } } } },
    select: twinSelect,
  })) as TwinRow[];
  const hidden: string[] = [];
  for (const b of bootlegs) {
    if (!officialTwinOf(asExisting(b), [asExisting(official)])) continue;
    await db.concert.update({ where: { id: b.id }, data: { status: "HIDDEN", officialTwinId: officialId } });
    hidden.push(b.slug);
  }
  return hidden;
}

/**
 * Bootlegs against the official concerts listed now (refresh job): a bootleg with an official twin is hidden; a
 * bootleg hidden only for a twin that is no longer shown comes back while its own video plays. Bootlegs the owner
 * hid (HIDDEN without a twin) are left alone.
 */
export async function syncBootlegTwins(db: PrismaClient): Promise<{ hidden: string[]; restored: string[] }> {
  const bootlegs = (await db.concert.findMany({
    where: { sourceKind: "FAN_PRO_SHOT", OR: [{ status: "PUBLISHED" }, { status: "HIDDEN", officialTwinId: { not: null } }] },
    select: twinSelect,
  })) as TwinRow[];
  const out = { hidden: [] as string[], restored: [] as string[] };
  if (!bootlegs.length) return out;
  const artists = [...new Set(bootlegs.flatMap((b) => b.credits.map((c) => c.artist.name)))];
  const officials = (
    (await db.concert.findMany({
      where: {
        sourceKind: "OFFICIAL",
        status: "PUBLISHED",
        embeddable: true,
        privacyStatus: "public",
        credits: { some: { role: "MAIN", artist: { name: { in: artists } } } },
      },
      select: twinSelect,
    })) as TwinRow[]
  ).map(asExisting);
  for (const b of bootlegs) {
    const twin = officialTwinOf(asExisting(b), officials);
    const playable = b.embeddable && b.privacyStatus === "public" && b.durationSeconds > 0;
    const step = twinAction({ status: b.status, officialTwinId: b.officialTwinId, playable }, twin?.id ?? null);
    if (step.action === "hide") {
      await db.concert.update({ where: { id: b.id }, data: { status: "HIDDEN", officialTwinId: step.twinId } });
      out.hidden.push(b.slug);
    } else if (step.action === "restore") {
      await db.concert.update({ where: { id: b.id }, data: { status: "PUBLISHED", officialTwinId: null } });
      out.restored.push(b.slug);
    }
  }
  return out;
}

/**
 * The venue a concert was played at: the stored venue with this slug, a venue merged under it (its
 * alias), or a stored venue with the same name once case, accents, "the" and "festival" are ignored in
 * the same country and city (src/lib/places.ts), so "Pinkpop Festival" files under "Pinkpop" and keeps
 * that name. Only a new place creates a venue, with its country written in full.
 */
export async function findOrCreateVenue(db: PrismaClient, name: string, city: string | null, country: string | null) {
  const slug = slugify(name);
  const bySlug = await db.venue.findUnique({ where: { slug } });
  if (bySlug) return bySlug;
  const alias = await db.venueAlias.findUnique({ where: { slug }, include: { venue: true } });
  if (alias) return alias.venue;
  const same = matchVenue(await db.venue.findMany({ orderBy: { id: "asc" } }), { name, city, country });
  if (same) return same;
  return db.venue.create({ data: { slug, name, city, country: countryName(country) } });
}

/** Channel names are unique in our table; two YouTube channels can share a display name. */
async function freeChannelName(db: PrismaClient, ch: { youtubeChannelId: string; name: string }): Promise<string> {
  const taken = await db.channel.findUnique({ where: { name: ch.name } });
  return taken ? `${ch.name} (${ch.youtubeChannelId})` : ch.name;
}

// ---------- Decisions (so the same video is not classified twice) ----------

/** Videos decided recently (skipped by the collector). Errors, and any verdicts in `lookAgain`, are not skipped. */
/**
 * How long our own verdicts are kept. They hold no YouTube data (only the ID and our conclusion),
 * so a clear "not a concert" is kept for a year and "not our genres" for six months: the classifier
 * is not paid again for the same video every month. Uncertain and duplicate verdicts follow the
 * normal retention (default 30 days), so they get a fresh look.
 */
export const LONG_VERDICT_DAYS = { NOT_A_CONCERT: 365, NOT_ROCK: 180 } as const;

/** Postgres takes at most 32,767 parameters per query; long ID lists are sent in slices of this size. */
export const ID_CHUNK = 10_000;
export function chunks<T>(list: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function keptSince(ttlDays: number, verdict: keyof typeof LONG_VERDICT_DAYS | null): Date {
  return new Date(Date.now() - (verdict ? LONG_VERDICT_DAYS[verdict] : ttlDays) * 86_400_000);
}

export async function recentDecisions(
  db: PrismaClient,
  youtubeIds: string[],
  ttlDays: number,
  lookAgain: ("UNCERTAIN" | "NOT_ROCK" | "NOT_OFFICIAL")[] = [],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const slice of chunks(youtubeIds)) {
    const rows = await db.videoDecision.findMany({
      where: {
        youtubeId: { in: slice },
        verdict: { notIn: ["ERROR", ...lookAgain] },
        OR: [
          { verdict: "NOT_A_CONCERT", decidedAt: { gte: keptSince(ttlDays, "NOT_A_CONCERT") } },
          { verdict: "NOT_ROCK", decidedAt: { gte: keptSince(ttlDays, "NOT_ROCK") } },
          { verdict: { notIn: ["NOT_A_CONCERT", "NOT_ROCK"] }, decidedAt: { gte: keptSince(ttlDays, null) } },
        ],
      },
      select: { youtubeId: true },
    });
    rows.forEach((r) => found.add(r.youtubeId));
  }
  return found;
}

// ---- Long videos kept out by rules that can change (long_videos) ----

/** Remember long videos kept out only by things that can change; refreshes the check date of known ones. */
export async function rememberLongVideos(db: PrismaClient, videos: { youtubeId: string; channelId: string }[], now = new Date()) {
  // Bulk: a full re-read can remember thousands of videos at once.
  for (const slice of chunks(videos, 5_000)) {
    await db.longVideo.createMany({
      data: slice.map((v) => ({ youtubeId: v.youtubeId, youtubeChannelId: v.channelId, firstSeenAt: now, checkedAt: now })),
      skipDuplicates: true,
    });
    await db.longVideo.updateMany({ where: { youtubeId: { in: slice.map((v) => v.youtubeId) } }, data: { checkedAt: now } });
  }
}

/** Forget videos that now pass the rules (they move on to classification), can never pass, or are gone. */
export async function forgetLongVideos(db: PrismaClient, youtubeIds: string[]) {
  let count = 0;
  for (const slice of chunks(youtubeIds)) count += (await db.longVideo.deleteMany({ where: { youtubeId: { in: slice } } })).count;
  return count;
}

/**
 * Long videos to look at again: those not checked for `everyDays` days, or all of them (for example
 * right after the view threshold was lowered). Most watched first is not known (views are not
 * stored), so the oldest checks come first.
 */
export async function longVideosDue(db: PrismaClient, opts: { everyDays: number; all?: boolean; limit?: number }): Promise<string[]> {
  const rows = await db.longVideo.findMany({
    where: opts.all ? {} : { checkedAt: { lt: new Date(Date.now() - opts.everyDays * 86_400_000) } },
    orderBy: { checkedAt: "asc" },
    take: opts.limit,
    select: { youtubeId: true },
  });
  return rows.map((r) => r.youtubeId);
}

export async function recordDecision(
  db: PrismaClient,
  youtubeId: string,
  verdict: "ACCEPTED" | "NOT_A_CONCERT" | "NOT_ROCK" | "NOT_OFFICIAL" | "EXCLUDED" | "UNCERTAIN" | "DUPLICATE" | "ERROR",
  reason: string,
) {
  await db.videoDecision.upsert({
    where: { youtubeId },
    create: { youtubeId, verdict, reason: reason.slice(0, 500) },
    update: { verdict, reason: reason.slice(0, 500), decidedAt: new Date() },
  });
}

/** Delete decisions and review items older than the retention period (YouTube 30-day rule). */
export async function expireOldData(db: PrismaClient, ttlDays: number) {
  const before = new Date(Date.now() - ttlDays * 86_400_000);
  const decisions = await db.videoDecision.deleteMany({
    where: {
      OR: [
        { verdict: "NOT_A_CONCERT", decidedAt: { lt: keptSince(ttlDays, "NOT_A_CONCERT") } },
        { verdict: "NOT_ROCK", decidedAt: { lt: keptSince(ttlDays, "NOT_ROCK") } },
        { verdict: { notIn: ["NOT_A_CONCERT", "NOT_ROCK"] }, decidedAt: { lt: before } },
      ],
    },
  });
  const reviews = await db.reviewItem.deleteMany({ where: { createdAt: { lt: before } } });
  const cached = await db.classificationCache.deleteMany({ where: { createdAt: { lt: before } } });
  const lane = await db.laneAnswer.deleteMany({ where: { createdAt: { lt: before } } });
  return { decisions: decisions.count, reviewItems: reviews.count, classifications: cached.count, laneAnswers: lane.count };
}

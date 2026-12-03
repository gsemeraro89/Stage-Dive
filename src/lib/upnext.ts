// What plays after a concert ends: the same artist's other concerts first (newest first), then the
// best concert of each similar artist (most similar first), then concerts that share a genre
// (most shared genres first, then most viewed).

export interface QueueCandidate {
  id: number;
  artistIds: number[];
  genreIds: number[];
  publishedAt: Date;
  viewCount: number;
}

export const QUEUE_LENGTH = 20;

/** For each similar artist, in order, their most viewed concert not already taken. */
export function bestConcertPerArtist<T extends QueueCandidate>(artistIds: number[], pool: T[], taken = new Set<number>()): T[] {
  const out: T[] = [];
  for (const artistId of artistIds) {
    // One pass instead of filter + sort: this runs for every concert page and every queue, over the whole
    // catalogue, and the copies were a large share of the server's garbage (3 Dec 2026).
    let best: T | undefined;
    for (const s of pool) {
      if (taken.has(s.id) || !s.artistIds.includes(artistId)) continue;
      if (!best || s.viewCount > best.viewCount || (s.viewCount === best.viewCount && s.id < best.id)) best = s;
    }
    if (best) {
      out.push(best);
      taken.add(best.id);
    }
  }
  return out;
}

export function buildQueue<T extends QueueCandidate>(
  current: T,
  all: T[],
  limit = QUEUE_LENGTH,
  similarArtistIds: number[] = [],
): T[] {
  const others = all.filter((s) => s.id !== current.id);
  const currentArtists = new Set(current.artistIds);
  const currentGenres = new Set(current.genreIds);

  const sameArtist = others
    .filter((s) => s.artistIds.some((id) => currentArtists.has(id)))
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || a.id - b.id);
  const taken = new Set(sameArtist.map((s) => s.id));

  const similar = bestConcertPerArtist(
    similarArtistIds.filter((id) => !currentArtists.has(id)),
    others,
    taken,
  );

  // Shared genres counted once per concert, not twice per comparison inside the sort: the old comparator
  // built two arrays per comparison over the whole catalogue, the biggest source of garbage on the server
  // (3 Dec 2026, Render out of memory).
  const sharedCount = new Map<number, number>();
  for (const s of others) {
    if (taken.has(s.id)) continue;
    let n = 0;
    for (const id of s.genreIds) if (currentGenres.has(id)) n++;
    if (n > 0) sharedCount.set(s.id, n);
  }
  const shared = (s: T) => sharedCount.get(s.id) ?? 0;
  const related = others
    .filter((s) => sharedCount.has(s.id))
    .sort((a, b) => shared(b) - shared(a) || b.viewCount - a.viewCount || a.id - b.id);

  return [...sameArtist, ...similar, ...related].slice(0, limit);
}

/**
 * "You might also like": one concert from each similar artist (most similar first), topped up with
 * concerts that share a genre. Never the same artist.
 */
export function relatedByGenre<T extends QueueCandidate>(
  current: T,
  all: T[],
  limit: number,
  similarArtistIds: number[] = [],
): T[] {
  const currentArtists = new Set(current.artistIds);
  return buildQueue(current, all, all.length, similarArtistIds)
    .filter((s) => !s.artistIds.some((id) => currentArtists.has(id)))
    .slice(0, limit);
}

// The band's latest setlist (owner, 5 Dec 2026, CTR brief from Search Console): 65% of the band-query
// impressions are "<band> setlist" searches, and our snippets lost to setlist.fm because they promised less
// and named no show. So the band page leads with its newest concert that has a setlist: in the <title>, the
// description, the answer-first lead, the Markdown copy and at the top of the page (setlist, then the player).
// Only facts we hold: the concert's place, year, day (when known) and the songs of its setlist.
import { clip, venueYearName } from "./seo";
import { SITE_NAME } from "./site";
import { setlistSongs } from "./songs";

/** A setlist this short does not make a page's headline. */
export const MIN_LATEST_SONGS = 3;

/** The longest setlist title (Google shows about 60 characters; the brief's own pattern runs to the low 60s). */
export const TITLE_MAX = 65;
/** A title keeps the " · STAGEDIVE" suffix only when the whole stays within this. */
const WITH_BRAND_MAX = 60;
const BRAND_SUFFIX = ` · ${SITE_NAME}`.length;

/**
 * A place whose name would break the copy rules in a title ("YouTube" only next to a view count): its
 * concert never headlines the band page (Metallica's "YouTube Theater 2024" gives way to the next one).
 */
const NO_TITLE_PLACE = /youtube/i;

/** "Bloodstock Open Air, Ronnie James Dio Stage" -> "Bloodstock Open Air": the stage or city after the comma goes. */
export function eventPlace(name: string): string {
  return name.split(",")[0].trim() || name;
}

export interface LatestSetlist {
  slug: string;
  /** "Rock am Ring 2025" (the year is not repeated when the place's name has it). */
  event: string;
  year: number;
  /** The day it was played, "2025-06-07", when we hold it. */
  date: string | null;
  songs: { title: string; time: number | null }[];
  /** The band's other concerts on the site. */
  others: number;
}

export interface LatestCandidate {
  id: number;
  slug: string;
  /** Set for a bootleg (an object or true), empty for an official concert. */
  bootleg: unknown;
  performedYear: number | null;
  performedOn: Date | string | null;
  venue: { name: string } | null;
}

/**
 * The newest concert with a setlist of at least MIN_LATEST_SONGS songs, an official one before any bootleg
 * (owner, 20 Nov 2026). It needs a place and a year: the title and the description name them.
 */
export function pickLatestSetlistConcert<T extends LatestCandidate>(concerts: T[], songsById: Map<number, number>): T | null {
  const day = (c: T) => (c.performedOn ? new Date(c.performedOn).getTime() : -Infinity);
  const ok = concerts
    .filter((c) => c.venue && !NO_TITLE_PLACE.test(c.venue.name) && c.performedYear && (songsById.get(c.id) ?? 0) >= MIN_LATEST_SONGS)
    .sort((a, b) => Number(Boolean(a.bootleg)) - Number(Boolean(b.bootleg)) || b.performedYear! - a.performedYear! || day(b) - day(a) || a.id - b.id);
  return ok[0] ?? null;
}

/** The latest setlist from the chosen concert and its setlist lines (src/lib/setlist/view.ts). */
export function latestSetlistFrom(
  concert: LatestCandidate,
  tracks: { title: string; time: number | null; unidentified: boolean }[],
  totalConcerts: number,
): LatestSetlist | null {
  if (!concert.venue || !concert.performedYear) return null;
  const songs = setlistSongs(tracks).map((s) => ({ title: s.title, time: s.track.time }));
  if (songs.length < MIN_LATEST_SONGS) return null;
  return {
    slug: concert.slug,
    event: venueYearName(eventPlace(concert.venue.name), concert.performedYear),
    year: concert.performedYear,
    date: concert.performedOn ? new Date(concert.performedOn).toISOString().slice(0, 10) : null,
    songs,
    others: Math.max(0, totalConcerts - 1),
  };
}

/**
 * "Green Lung Setlist Live: Desertfest London 2024 + Full Concert Video", shortened step by step until it
 * fits about 60 characters. The site's suffix is dropped when it would not fit (see `bandTitleMetadata`).
 */
export function bandSetlistTitle(name: string, latest: LatestSetlist): string {
  const e = latest.event;
  const options = [
    `${name} Setlist Live: ${e} + Full Concert Video`,
    `${name} Setlist Live: ${e} · Full Concert`,
    `${name} Setlist: ${e} · Full Concert`,
    `${name} Setlist: ${e}`,
    `${name} Setlist + Full Concert Video`,
  ];
  return options.find((t) => t.length <= TITLE_MAX) ?? options[options.length - 1];
}

/** Next.js title metadata: with the " · STAGEDIVE" suffix when it still fits about 60 characters. */
export function bandTitleMetadata(title: string): string | { absolute: string } {
  return title.length + BRAND_SUFFIX <= WITH_BRAND_MAX ? title : { absolute: title };
}

const q = (s: string) => `“${s}”`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "opening with “X” and closing with “Y”", or "" when the setlist opens and closes on the same song. */
// Recorded intros and outros ("Prologue", "Intro", "Epilogue") are not the song a band opens or closes with.
const NOT_AN_END = /^(?:prologue|epilogue|intro(?:duction)?|outro|intro tape)$/i;

function ends(latest: LatestSetlist): string {
  const songs = latest.songs.filter((s) => !NOT_AN_END.test(s.title.trim()));
  if (songs.length < 2) return "";
  const first = songs[0].title;
  const last = songs[songs.length - 1].title;
  return first.toLowerCase() === last.toLowerCase() ? "" : `, opening with ${q(first)} and closing with ${q(last)}`;
}

/**
 * "The 17 songs Green Lung played at Desertfest London 2024, opening with “X” and closing with “Y”. Watch
 * the full show + 1 more concert." About 155 characters; the songs' names go first when it is too long.
 */
export function bandSetlistDescription(name: string, latest: LatestSetlist): string {
  const more = latest.others ? ` + ${plural(latest.others, "more concert")}` : "";
  const head = `The ${latest.songs.length} songs ${name} played at ${latest.event}`;
  const watch = `Watch the full show${more}.`;
  const full = `${head}${ends(latest)}. ${watch}`;
  return full.length <= 160 ? full : clip(`${head}. ${watch}`, 160);
}

/** The answer-first sentence that opens the band page's lead and its Markdown copy. */
export function latestSetlistSentence(name: string, latest: LatestSetlist): string {
  return `${name}'s latest setlist on ${SITE_NAME} is from ${latest.event}: ${plural(latest.songs.length, "song")}${ends(latest)}, and the full concert plays on the page.`;
}

/** "What did <band> play at <event>?" with the songs in order (FAQ and Markdown copy). */
export function latestSetlistQuestion(name: string, latest: LatestSetlist): { question: string; answer: string } {
  const titles = latest.songs.map((s) => s.title);
  const shown = titles.slice(0, 25);
  return {
    question: `What did ${name} play at ${latest.event}?`,
    answer: `${plural(titles.length, "song")}: ${shown.join(", ")}${titles.length > shown.length ? " and more" : ""}.`,
  };
}

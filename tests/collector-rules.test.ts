// Ingestion rules: filters, classifier decision, de-duplication, refresh (CLAUDE.md asks for these tests).
import { describe, expect, it } from "vitest";
import {
  uploaderCountsAsOfficial,
  checkRules,
  decide,
  DEFAULT_CONFIG,
  genresInText,
  isDueForRefresh,
  isRockGenreList,
  isSameConcert,
  parseIsoDuration,
  refreshAction,
  statusAfterRefresh,
  blockedRegions,
  resolveDuplicate,
  titleSaysNotAConcert,
  worthRemembering,
  saysDjSet,
  DJ_NAMES,
  sourceRank,
  inReadingOrder,
  isYouTubeChannelId,
  onlyChannelNames,
  channelMatches,
  readPerformed,
  type DecisionInput,
  type ConcertIdentity,
  type VideoFacts,
} from "../src/lib/collector/rules";
import { toVideo } from "../src/lib/collector/youtube";

const config = DEFAULT_CONFIG;

function video(overrides: Partial<VideoFacts> = {}): VideoFacts {
  return {
    youtubeId: "AAAAAAAAAAA",
    title: "Artist live at Somewhere",
    durationSeconds: 90 * 60,
    viewCount: 12_000_000,
    embeddable: true,
    privacyStatus: "public",
    madeForKids: false,
    liveBroadcastContent: "none",
    uploadStatus: "processed",
    blockedIn: [],
    ...overrides,
  };
}

describe("parseIsoDuration", () => {
  it("reads YouTube durations", () => {
    expect(parseIsoDuration("PT2H3M36S")).toBe(7416);
    expect(parseIsoDuration("PT56M46S")).toBe(3406);
    expect(parseIsoDuration("PT45S")).toBe(45);
    expect(parseIsoDuration("P1DT1H")).toBe(90000);
  });
  it("returns 0 for missing or odd values", () => {
    expect(parseIsoDuration(undefined)).toBe(0);
    expect(parseIsoDuration("P0D")).toBe(0);
    expect(parseIsoDuration("garbage")).toBe(0);
  });
});

describe("titles and long videos (saving calls and tokens)", () => {
  it("leaves out trailers, aftermovies, interviews and documentaries without asking the classifier", () => {
    for (const t of ["Tomorrowland 2024 | Official Aftermovie", "Awakenings Trailer", "Interview with Charlotte de Witte", "Afterlife – The Documentary", "Weekend recap", "Teaser: NTO live"])
      expect(titleSaysNotAConcert(t), t).toBe(true);
    for (const t of ["Stephan Bodzin live at Cercle", "Anyma presents Afterlife Tulum (Full Concert)", "Recapitulation live concert", "Moviemaker b2b DJ"])
      expect(titleSaysNotAConcert(t), t).toBe(false);
    expect(checkRules(video({ title: "Pinkpop 2024 Aftermovie" }), config)).toEqual(["not-a-concert-title"]);
    expect(checkRules(video({ title: "Time Warp 2024 Aftermovie" }), config)).toEqual(["not-a-concert-title", "dj-set"]);
  });

  it("remembers long videos kept out only by things that can change", () => {
    expect(worthRemembering(checkRules(video({ embeddable: false }), config))).toBe(true);
    expect(worthRemembering(checkRules(video({ blockedIn: ["GB"] }), config))).toBe(true);
    expect(worthRemembering(checkRules(video({ viewCount: 10 }), { ...config, viewThreshold: 1000 }))).toBe(true);
    expect(worthRemembering(checkRules(video({ durationSeconds: 300, embeddable: false }), config))).toBe(false); // length never changes
    expect(worthRemembering(checkRules(video({ madeForKids: true }), config))).toBe(false);
    expect(worthRemembering(checkRules(video({ title: "Official trailer" }), config))).toBe(false);
    expect(worthRemembering(checkRules(video(), config))).toBe(false); // passes: goes to the classifier
  });
});

describe("checkRules (YouTube and product rules)", () => {
  it("lets a long, popular, public, embeddable video through", () => {
    expect(checkRules(video(), config)).toEqual([]);
  });
  it("needs at least 40 minutes; no view threshold unless one is set", () => {
    expect(checkRules(video({ durationSeconds: 39 * 60 + 59 }), config)).toEqual(["too-short"]);
    expect(checkRules(video({ durationSeconds: 40 * 60 }), config)).toEqual([]);
    expect(checkRules(video({ viewCount: 0 }), config)).toEqual([]);
    expect(checkRules(video({ viewCount: 999 }), { ...config, viewThreshold: 1000 })).toEqual(["below-view-threshold"]);
  });
  it("never lets through what YouTube says may not be embedded or shown", () => {
    expect(checkRules(video({ embeddable: false }), config)).toContain("not-embeddable");
    expect(checkRules(video({ privacyStatus: "unlisted" }), config)).toContain("not-public");
    expect(checkRules(video({ madeForKids: true }), config)).toContain("made-for-kids");
    expect(checkRules(video({ liveBroadcastContent: "live" }), config)).toContain("live-or-upcoming");
    expect(checkRules(video({ uploadStatus: "uploaded" }), config)).toContain("not-processed");
  });
  it("reads the threshold from the environment", async () => {
    const { configFromEnv } = await import("../src/lib/collector/rules");
    expect(configFromEnv({ VIEW_THRESHOLD: "200000" }).viewThreshold).toBe(200000);
    expect(configFromEnv({ VIEW_THRESHOLD: "nonsense" }).viewThreshold).toBe(0);
    expect(configFromEnv({}).viewThreshold).toBe(0);
  });
});

describe("toVideo", () => {
  it("turns a videos.list item into facts", () => {
    const v = toVideo({
      id: "2is2o6_Hxe0",
      snippet: { title: "T", channelId: "UC1", channelTitle: "NTO", publishedAt: "2026-09-30T10:00:00Z", liveBroadcastContent: "none", tags: ["melodic techno"] },
      contentDetails: { duration: "PT2H3M36S" },
      statistics: { viewCount: "66693" },
      status: { embeddable: true, privacyStatus: "public", madeForKids: false, uploadStatus: "processed" },
    })!;
    expect(v.durationSeconds).toBe(7416);
    expect(v.viewCount).toBe(66693);
    expect(v.tags).toEqual(["melodic techno"]);
    expect(checkRules(v, { ...config, viewThreshold: 0 })).toEqual([]);
  });
  it("treats missing status as not allowed", () => {
    const v = toVideo({ id: "x", snippet: {}, contentDetails: {}, statistics: {} })!;
    expect(v.embeddable).toBe(false);
    expect(checkRules(v, config)).toContain("not-public");
  });
});

describe("genresInText", () => {
  it("finds our genres in titles, descriptions and hashtags", () => {
    expect(genresInText("Thrash Metal live 1986")).toEqual(["metal"]);
    expect(genresInText("", "", ["#grunge", "seattle"])).toEqual(["grunge"]);
    expect(genresInText("Post-punk legends live")).toEqual(["post-punk"]);
    expect(genresInText("post punk and punk rock night")).toEqual(["punk", "post-punk"]);
    expect(genresInText("Best of Drum and Bass")).toEqual([]); // not on our list
  });
  it("does not match words inside other words", () => {
    expect(genresInText("Metallica live", "punkish")).toEqual([]);
    expect(genresInText("Indiepop", "emotional")).toEqual([]);
  });
  it("does not count genres that are not on our list", () => {
    expect(genresInText("Live at the Hard Rock Cafe")).toEqual([]);
    expect(genresInText("Pop punk all-dayer")).toEqual([]);
    expect(genresInText("Techno and house night")).toEqual([]);
  });
});

describe("DJ sets stay out for free (owner, 20 Nov 2026)", () => {
  it("leaves out DJ sets, DJ-only events and the DJs the owner named, from the title or the channel", () => {
    for (const t of [
      "Adam Beyer @ Time Warp 2019",
      "Chris Liebing | Stone Techno Festival 2023",
      "Maceo Plex - Awakenings 2022 (DJ Set)",
      "Ben Klock DJ-set at Berghain",
      "Boiler Room Berlin: Someone",
      "Amelie Lens b2b Charlotte de Witte",
      "Underworld DJ Mix 1998",
    ])
      expect(saysDjSet(t), t).toBe(true);
    expect(saysDjSet("Live 2019", "Time Warp")).toBe(true);
    expect(checkRules(video({ title: "Adam Beyer live at Time Warp 2019" }), config)).toEqual(["dj-set"]);
    // A DJ set never becomes a concert: not remembered for a later look.
    expect(worthRemembering(checkRules(video({ title: "Ben Klock DJ set" }), config))).toBe(false);
  });
  it("lets live acts through, including the new genres' bands", () => {
    for (const t of [
      "The Prodigy - Live at Glastonbury 2009",
      "The Chemical Brothers live at Glastonbury 2011",
      "Massive Attack live at Pinkpop 1999",
      "Björk - Live at Primavera Sound 2023",
      "Leftfield live at Rock Werchter",
      "DJ Shadow and his band? no: Ladyhawke live",
      "Djehuty live at the Arena",
    ])
      expect(saysDjSet(t), t).toBe(false);
    expect(checkRules(video({ title: "Underworld live at Pinkpop 1998", channelTitle: "Pinkpop Archive" }), config)).toEqual([]);
    expect(DJ_NAMES).toEqual(["Adam Beyer", "Chris Liebing", "Maceo Plex", "Ben Klock"]);
  });
});

describe("new genres (owner, 20 Nov 2026)", () => {
  it("tells both classifiers about the new genres and that DJ sets are never ours", async () => {
    const { GENRE_RULES } = await import("../src/lib/collector/classify");
    for (const word of ["trip hop", "electronic rock / big beat", "art pop / experimental", "Massive Attack", "The Prodigy", "Björk", "DJ set", "Time Warp", "Stone Techno", "Adam Beyer", "hip hop", "reggae", "jazz"])
      expect(GENRE_RULES, word).toContain(word);
  });
  it("finds trip hop, big beat and art pop words in the video's own text", () => {
    expect(genresInText("Massive Attack - Trip-Hop legends live")).toEqual(["trip hop"]);
    expect(genresInText("", "", ["#triphop", "#bristolsound"])).toEqual(["trip hop"]);
    expect(genresInText("The Prodigy: big beat at its loudest")).toEqual(["electronic rock / big beat"]);
    expect(genresInText("Electronic rock night")).toEqual(["electronic rock / big beat"]);
    expect(genresInText("Björk, art pop pioneer, live")).toEqual(["art pop / experimental"]);
    expect(genresInText("Techno, house and electronic music all night")).toEqual([]);
    expect(genresInText("Experimental techno set")).toEqual([]);
  });
  it("counts MusicBrainz's trip hop, big beat and art pop, but not techno or electronic alone", () => {
    expect(isRockGenreList(["trip hop", "electronic", "downtempo"])).toBe(true);
    expect(isRockGenreList(["big beat", "breakbeat", "electronic"])).toBe(true);
    expect(isRockGenreList(["art pop", "experimental", "electronic"])).toBe(true);
    expect(isRockGenreList(["techno", "electronic", "minimal techno"])).toBe(false);
    expect(isRockGenreList(["reggae", "dub"])).toBe(false);
    expect(isRockGenreList(["jazz", "classical"])).toBe(false);
  });
});

describe("isRockGenreList (MusicBrainz)", () => {
  it("recognises rock genres", () => {
    expect(isRockGenreList(["thrash metal", "american"])).toBe(true);
    expect(isRockGenreList(["post-punk", "gothic rock"])).toBe(true);
    expect(isRockGenreList(["synth-pop", "new wave"])).toBe(true);
  });
  it("rejects other music", () => {
    expect(isRockGenreList(["techno", "house", "pop"])).toBe(false);
    expect(isRockGenreList(["hip hop"])).toBe(false);
    expect(isRockGenreList([])).toBe(false);
  });
});

describe("decide", () => {
  const base: DecisionInput = {
    channelKind: "ARCHIVE",
    official: true,
    classification: { isFullConcert: true, isRock: true, confidence: 0.9, genres: ["metal"], mainArtists: ["Korn"] },
    textGenres: [],
    artistGenres: null,
  };
  const with_ = (patch: Partial<DecisionInput>, cls: Partial<DecisionInput["classification"]> = {}) =>
    decide({ ...base, ...patch, classification: { ...base.classification, ...cls } }, config);

  it("keeps home and online sessions out, but not a livestream from a real stage (owner, 19 Nov 2026)", () => {
    expect(with_({ ownerApproved: true }, { performed: "2020", venue: "Live From Home", venueKind: "Livestream" }).verdict).toBe("NOT_A_CONCERT");
    expect(with_({}, { performed: "2020", venue: "Instagram live session", venueKind: "Livestream" }).verdict).toBe("NOT_A_CONCERT");
    expect(with_({}, { performed: "2026", venue: "Electric Happy Hour", venueKind: "Livestream" }).verdict).toBe("NOT_A_CONCERT");
    expect(with_({}, { performed: "2025", venue: "", city: "", venueKind: "Livestream" }).verdict).toBe("NOT_A_CONCERT");
    expect(with_({}, { performed: "2020-08", venue: "Barrowland Ballroom", city: "Glasgow", venueKind: "Livestream" }).verdict).toBe("ACCEPTED");
    expect(with_({}, { performed: "2019-10", venue: "", city: "Warsaw", venueKind: "Livestream" }).verdict).toBe("ACCEPTED");
    expect(with_({}, { performed: "1991", venue: "", city: "", venueKind: "Room" }).verdict).toBe("ACCEPTED");
  });
  it("keeps a concert without a year out, even for an owner-approved band (a missing venue is fine)", () => {
    expect(with_({ ownerApproved: true }, { performed: "" }).verdict).toBe("UNCERTAIN");
    expect(with_({}, { performed: "summer" }).verdict).toBe("UNCERTAIN");
    expect(with_({ ownerApproved: true }, { performed: "2001" }).verdict).toBe("ACCEPTED");
    expect(with_({}, { performed: "1994-05-27" }).verdict).toBe("ACCEPTED");
  });
  it("accepts a confident rock concert on an archive or band channel", () => {
    expect(with_({}).verdict).toBe("ACCEPTED");
    expect(with_({ channelKind: "ARTIST" }).verdict).toBe("ACCEPTED");
  });
  it("needs two independent signals on mixed official channels (labels, broadcasters)", () => {
    expect(with_({ channelKind: "MIXED" }).verdict).toBe("UNCERTAIN");
    expect(with_({ channelKind: "MIXED", textGenres: ["metal"] }).verdict).toBe("ACCEPTED");
    expect(with_({ channelKind: "MIXED", artistGenres: ["nu metal"] }).verdict).toBe("ACCEPTED");
  });
  it("never publishes a fan upload: report only, even with every signal or an approved band", () => {
    expect(with_({ channelKind: "UNKNOWN", official: false, textGenres: ["metal"], artistGenres: ["metal"] }).verdict).toBe("NOT_OFFICIAL");
    expect(with_({ channelKind: "UNKNOWN", official: false, ownerApproved: true }).verdict).toBe("NOT_OFFICIAL");
    // Found through search but recognised as an official uploader (a label): judged like a mixed channel.
    expect(with_({ channelKind: "UNKNOWN", official: true, textGenres: ["metal"] }).verdict).toBe("ACCEPTED");
  });
  it("never publishes a band on the exclude list, whatever the source", () => {
    expect(with_({ excluded: true }).verdict).toBe("EXCLUDED");
    expect(with_({ excluded: true, ownerApproved: true }).verdict).toBe("EXCLUDED");
  });
  it("does not count a namesake's genres or other music as a signal", () => {
    expect(with_({ channelKind: "MIXED", artistGenres: ["hip hop"] }).verdict).toBe("UNCERTAIN");
  });
  it("other signals cannot outvote a doubtful classifier", () => {
    const d = with_({ channelKind: "MIXED", textGenres: ["metal"], artistGenres: ["metal"] }, { confidence: 0.5 });
    expect(d.verdict).toBe("UNCERTAIN");
  });
  it("rejects clips and non-rock concerts only when the classifier is sure", () => {
    expect(with_({}, { isFullConcert: false }).verdict).toBe("NOT_A_CONCERT");
    expect(with_({}, { isFullConcert: false, confidence: 0.4 }).verdict).toBe("UNCERTAIN");
    expect(with_({}, { isRock: false }).verdict).toBe("NOT_ROCK");
  });
  it("keeps out concerts with no genre of ours or no identified band", () => {
    expect(with_({}, { genres: [] }).verdict).toBe("UNCERTAIN");
    expect(with_({}, { mainArtists: [] }).verdict).toBe("UNCERTAIN");
  });
  it("respects the confidence threshold exactly", () => {
    expect(with_({}, { confidence: 0.75 }).verdict).toBe("ACCEPTED");
    expect(with_({}, { confidence: 0.74 }).verdict).toBe("UNCERTAIN");
  });
});

describe("source order (archives first)", () => {
  it("ranks archives, then band channels, then other official channels, then the rest", () => {
    expect(["UNKNOWN", "ARTIST", "MIXED", "ARCHIVE"].sort((a, b) => sourceRank(a as never) - sourceRank(b as never))).toEqual([
      "ARCHIVE",
      "ARTIST",
      "MIXED",
      "UNKNOWN",
    ]);
  });
  it("reads the channel list archives first, keeping the file's order within each kind", () => {
    const list = [
      { name: "Metallica", kind: "ARTIST" as const },
      { name: "Pinkpop Archive", kind: "ARCHIVE" as const },
      { name: "A label", kind: "MIXED" as const },
      { name: "Arte Concert", kind: "ARCHIVE" as const },
    ];
    expect(inReadingOrder(list).map((c) => c.name)).toEqual(["Pinkpop Archive", "Arte Concert", "Metallica", "A label"]);
  });
  it("data/channels.json starts with the four archives the owner named", async () => {
    const { readFileSync } = await import("node:fs");
    const file = JSON.parse(readFileSync("data/channels.json", "utf8")) as { channels: { name: string; kind: "ARCHIVE" | "ARTIST" | "MIXED" | "UNKNOWN" }[] };
    expect(inReadingOrder(file.channels).slice(0, 4).map((c) => c.name)).toEqual(["Pinkpop Archive", "Rock in Rio", "Primavera Sound", "ARTE Concert"]);
  });
});

describe("no view threshold, rock exclusion words", () => {
  it("lets a video with few views through", () => {
    expect(DEFAULT_CONFIG.viewThreshold).toBe(0);
    expect(checkRules(video({ viewCount: 12 }), DEFAULT_CONFIG)).toEqual([]);
  });
  it("leaves out titles that say they are not a concert", () => {
    for (const t of ["Pinkpop aftermovie", "Reaction to Korn live", "Enter Sandman (cover)", "Riff tutorial", "Lyrics video", "Full Album stream"]) {
      expect(titleSaysNotAConcert(t)).toBe(true);
    }
    expect(titleSaysNotAConcert("Korn - Live at Pinkpop 2000 (full concert)")).toBe(false);
    expect(titleSaysNotAConcert("Metallica plays the Black Album live")).toBe(false);
  });
  it("reads the year played from the classifier, and never a guessed one", () => {
    const now = new Date("2026-11-18T00:00:00Z");
    expect(readPerformed("1997", now)).toEqual({ performedYear: 1997, performedOn: null });
    expect(readPerformed("1983-08-12", now)).toEqual({ performedYear: 1983, performedOn: new Date("1983-08-12T00:00:00Z") });
    expect(readPerformed("2012-05", now)).toEqual({ performedYear: 2012, performedOn: null });
    expect(readPerformed("", now)).toEqual({ performedYear: null, performedOn: null });
    expect(readPerformed("2030", now)).toEqual({ performedYear: null, performedOn: null });
    expect(readPerformed("summer 1994", now)).toEqual({ performedYear: null, performedOn: null });
  });
});

describe("de-duplication", () => {
  const official: ConcertIdentity = {
    youtubeId: "OFFICIAL000",
    artistSlugs: ["nto"],
    venueName: "Tour Saint-Jacques",
    publishedAt: new Date("2017-09-26"),
    durationSeconds: 5140,
    isOfficial: true,
    channelId: "UCcercle",
  };
  it("same artist, same venue, same year is the same concert", () => {
    expect(isSameConcert(official, { ...official, youtubeId: "FAN00000000", venueName: "Cercle - Tour Saint-Jacques", publishedAt: new Date("2018-01-10"), durationSeconds: 5000, isOfficial: false, channelId: "UCfan" })).toBe(true);
    expect(isSameConcert(official, { ...official, youtubeId: "SAME0000000", publishedAt: new Date("2017-10-20") })).toBe(true);
  });
  it("a re-upload with the same length is the same concert even if the venue is not named", () => {
    expect(isSameConcert(official, { ...official, youtubeId: "FAN00000000", venueName: null, publishedAt: new Date("2019-03-01"), durationSeconds: 5180, channelId: "UCfan" })).toBe(true);
  });
  it("the same festival channel a year later is a new show, even with the same slot length", () => {
    const tml = { ...official, artistSlugs: ["swedish-house-mafia"], venueName: "Tomorrowland", publishedAt: new Date("2024-08-01"), durationSeconds: 3600, channelId: "UCtml" };
    expect(isSameConcert(tml, { ...tml, youtubeId: "TML20250000", publishedAt: new Date("2025-08-05"), durationSeconds: 3620 })).toBe(false);
    expect(isSameConcert(tml, { ...tml, youtubeId: "TWORLD00000", venueName: "TomorrowWorld", publishedAt: new Date("2023-10-01"), durationSeconds: 3590 })).toBe(false);
  });
  it("a solo concert and a b2b, or weekend 1 and weekend 2, are different shows; the same recording posted twice is one", () => {
    const solo = { ...official, artistSlugs: ["steve-aoki"], venueName: "Tomorrowland", publishedAt: new Date("2019-07-25"), durationSeconds: 3600, channelId: "UCtml" };
    expect(isSameConcert(solo, { ...solo, youtubeId: "B2B00000000", artistSlugs: ["dimitri-vegas-and-like-mike", "steve-aoki"], publishedAt: new Date("2019-07-28") })).toBe(false);
    expect(isSameConcert(solo, { ...solo, youtubeId: "WEEKEND2000", publishedAt: new Date("2019-08-02"), durationSeconds: 3500 })).toBe(false);
    expect(isSameConcert(solo, { ...solo, youtubeId: "HQVERSION00", publishedAt: new Date("2019-08-02"), durationSeconds: 3610 })).toBe(true);
  });
  it("two shows at different venues are different even with the same 2-hour length", () => {
    const tml = { ...official, artistSlugs: ["solomun"], venueName: "Tomorrowland", publishedAt: new Date("2018-08-01"), durationSeconds: 7200, channelId: "UCtml" };
    expect(isSameConcert(tml, { ...tml, youtubeId: "CERCLE00000", venueName: "Chambord", publishedAt: new Date("2019-05-17"), durationSeconds: 7210, channelId: "UCcercle" })).toBe(false);
  });
  it("different artists, or the same artist at another show, are different concerts", () => {
    expect(isSameConcert(official, { ...official, youtubeId: "OTHER000000", artistSlugs: ["marsh"] })).toBe(false);
    expect(isSameConcert(official, { ...official, youtubeId: "OTHER000000", venueName: "Spectra Festival", durationSeconds: 7416 })).toBe(false);
    expect(isSameConcert(official, { ...official, youtubeId: "OTHER000000", publishedAt: new Date("2021-01-01"), durationSeconds: 3000 })).toBe(false);
  });
  it("keeps the official upload", () => {
    const fan = { ...official, youtubeId: "FAN00000000", isOfficial: false };
    expect(resolveDuplicate(fan, official)).toBe("replace-existing");
    expect(resolveDuplicate(official, fan)).toBe("keep-existing");
    expect(resolveDuplicate(official, { ...official, youtubeId: "OFFICIAL001" })).toBe("keep-existing");
  });
});

describe("refresh (30-day rule)", () => {
  const ok = { embeddable: true, privacyStatus: "public", blockedIn: [] as string[] };
  it("hides concerts YouTube no longer lets us show, instead of deleting them", () => {
    expect(refreshAction(null)).toEqual({ action: "remove", reason: "deleted from YouTube" });
    expect(refreshAction({ ...ok, privacyStatus: "private" }).action).toBe("remove");
    expect(refreshAction({ ...ok, embeddable: false }).action).toBe("remove");
    expect(refreshAction({ ...ok, blockedIn: ["DE"] })).toEqual({ action: "remove", reason: "blocked in DE" });
    expect(refreshAction(ok).action).toBe("update");
  });
  it("brings a removed concert back when its video returns, but never one the owner hid", () => {
    expect(statusAfterRefresh("PUBLISHED", "remove")).toBe("REMOVED");
    expect(statusAfterRefresh("REMOVED", "remove")).toBe("REMOVED");
    expect(statusAfterRefresh("REMOVED", "update")).toBe("PUBLISHED");
    expect(statusAfterRefresh("PUBLISHED", "update")).toBe("PUBLISHED");
    expect(statusAfterRefresh("HIDDEN", "update")).toBe("HIDDEN");
    expect(statusAfterRefresh("HIDDEN", "remove")).toBe("HIDDEN");
  });
  it("refreshes well inside 30 days", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    expect(isDueForRefresh(new Date("2026-11-11T00:00:00Z"), now)).toBe(true); // 25 days
    expect(isDueForRefresh(new Date("2026-11-20T00:00:00Z"), now)).toBe(false);
  });
});

describe("YouTubeClient error handling", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it("retries YouTube's temporary 503 errors", async () => {
    const { YouTubeClient } = await import("../src/lib/collector/youtube");
    let calls = 0;
    const fetchFn = (async () => (++calls < 3 ? new Response("busy", { status: 503 }) : ok({ items: [] }))) as typeof fetch;
    const yt = new YouTubeClient("key", 100, fetchFn, 1);
    expect((await yt.videos(["AAAAAAAAAAA"])).size).toBe(0);
    expect(calls).toBe(3);
  });
  it("skips a batch that keeps failing instead of stopping the whole run", async () => {
    const { YouTubeClient } = await import("../src/lib/collector/youtube");
    const fetchFn = (async () => new Response("down", { status: 503 })) as typeof fetch;
    const yt = new YouTubeClient("key", 100, fetchFn, 1);
    expect((await yt.videos(["AAAAAAAAAAA"])).size).toBe(0);
    expect(yt.skippedBatches).toBe(1);
  });
  it("in refresh mode, stops on errors so no concert is deleted by mistake", async () => {
    const { YouTubeClient } = await import("../src/lib/collector/youtube");
    const fetchFn = (async () => new Response("down", { status: 503 })) as typeof fetch;
    const yt = new YouTubeClient("key", 100, fetchFn, 1);
    yt.failFast = true;
    await expect(yt.videos(["AAAAAAAAAAA"])).rejects.toThrow(/503/);
  });
  it("treats a used-up daily quota as a clean stop", async () => {
    const { QuotaBudgetExceeded, YouTubeClient } = await import("../src/lib/collector/youtube");
    const fetchFn = (async () => new Response('{"error":{"errors":[{"reason":"quotaExceeded"}]}}', { status: 403 })) as typeof fetch;
    const yt = new YouTubeClient("key", 100, fetchFn, 1);
    await expect(yt.videos(["AAAAAAAAAAA"])).rejects.toBeInstanceOf(QuotaBudgetExceeded);
  });
});

describe("needsClassification (never pay twice)", () => {
  it("skips videos with a stored answer or already waiting in a batch", async () => {
    const { needsClassification } = await import("../src/lib/collector/cache");
    expect(needsClassification(["a", "b", "c", "d"], new Set(["a"]), new Set(["c"]))).toEqual(["b", "d"]);
  });
  it("changes fingerprint when the rules change", async () => {
    const { PROMPT_VERSION } = await import("../src/lib/collector/classify");
    expect(PROMPT_VERSION).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("owner-approved artists", () => {
  const rules = [
    { name: "Fred again..", genres: ["indie", "alternative"] },
    { name: "Yousuke Yukimatsu", aka: ["¥ØU$UK€ ¥UK1MAT$U"], genres: ["indie", "garage", "Disco"] },
  ];
  it("matches names ignoring case, punctuation and stylised spellings", async () => {
    const { findArtistRule } = await import("../src/lib/collector/rules");
    expect(findArtistRule(["fred again"], rules)?.name).toBe("Fred again..");
    expect(findArtistRule(["¥ØU$UK€ ¥UK1MAT$U"], rules)?.name).toBe("Yousuke Yukimatsu");
    expect(findArtistRule(["Someone Else"], rules)).toBeNull();
  });
  it("keeps the classifier's genres, else uses the owner's (only those on our list)", async () => {
    const { genresForApprovedArtist } = await import("../src/lib/collector/rules");
    expect(genresForApprovedArtist(["grunge"], rules[0])).toEqual(["grunge"]);
    expect(genresForApprovedArtist([], rules[1])).toEqual(["indie", "garage"]);
  });
  it("a group name that is not an artist is credited to each member", async () => {
    const { expandGroups } = await import("../src/lib/collector/rules");
    const groups = [{ name: "3 Are Legend", members: ["Dimitri Vegas & Like Mike", "Steve Aoki"] }];
    expect(expandGroups(["3 Are Legend"], groups)).toEqual(["Dimitri Vegas & Like Mike", "Steve Aoki"]);
    expect(expandGroups(["Steve Aoki", "3 are legend"], groups)).toEqual(["Steve Aoki", "Dimitri Vegas & Like Mike"]);
    expect(expandGroups(["NTO"], groups)).toEqual(["NTO"]);
  });
  it("accepts a full concert by an approved band on any official channel, but never a clip", () => {
    const base = {
      channelKind: "MIXED" as const,
      official: true,
      ownerApproved: true,
      classification: { isFullConcert: true, isRock: false, confidence: 0.5, genres: ["indie"], mainArtists: ["Ride"] },
      textGenres: [],
      artistGenres: null,
    };
    expect(decide(base, config).verdict).toBe("ACCEPTED");
    expect(decide({ ...base, classification: { ...base.classification, isFullConcert: false, confidence: 0.9 } }, config).verdict).toBe("NOT_A_CONCERT");
    expect(decide({ ...base, classification: { ...base.classification, genres: [] } }, config).verdict).toBe("UNCERTAIN");
  });
});

describe("artist profiles", () => {
  it("reads the JSON answer even with text around it", async () => {
    const { parseProfile } = await import("../src/lib/collector/profiles");
    const p = parseProfile(
      'Here it is: {"origin":"Antwerp, Belgium","bornYear":1990,"style":"techno DJ","bio":"Belgian techno DJ and producer known for fast, hard-hitting concerts and her own label.","confident":true,"sources":["https://example.org"]} done',
    );
    expect(p.origin).toBe("Antwerp, Belgium");
    expect(p.bornYear).toBe(1990);
  });
  it("rejects answers without a usable bio or with an impossible birth year", async () => {
    const { parseProfile } = await import("../src/lib/collector/profiles");
    expect(() => parseProfile("no json here")).toThrow();
    expect(() => parseProfile('{"origin":"","bornYear":1700,"style":"","bio":"Too short","confident":true,"sources":[]}')).toThrow();
  });
});

describe("channel names and catalogue artists", () => {
  it("matches channel names ignoring accents and punctuation", async () => {
    const { channelMatches } = await import("../src/lib/collector/rules");
    expect(channelMatches("Hï Ibiza", "hi ibiza")).toBe(true);
    expect(channelMatches("Be-At.TV", "be-at")).toBe(true);
    expect(channelMatches("Sónar Festival", "sonar")).toBe(true);
    expect(channelMatches("Tale Of Us", "afterlife")).toBe(false);
  });
  it("falls back to the artist's genres on the site when the classifier gives none of ours", async () => {
    const { genresWithFallback } = await import("../src/lib/collector/rules");
    expect(genresWithFallback(["metal"], ["punk"])).toEqual(["metal"]);
    expect(genresWithFallback([], ["punk", "metal", "grunge", "indie"])).toEqual(["punk", "metal", "grunge"]);
    expect(genresWithFallback([], [])).toEqual([]);
  });
});

describe("region check (ES, IT, GB, US, DE)", () => {
  it("reads YouTube's blocked and allowed lists", () => {
    expect(blockedRegions(undefined)).toEqual([]);
    expect(blockedRegions({ blocked: ["FR", "DE"] })).toEqual(["DE"]);
    expect(blockedRegions({ blocked: ["FR"] })).toEqual([]);
    // An allowed list that leaves a key country out blocks it there.
    expect(blockedRegions({ allowed: ["NL", "BE", "DE"] })).toEqual(["ES", "IT", "GB", "US"]);
    expect(blockedRegions({ allowed: ["ES", "IT", "GB", "US", "DE", "FR"] })).toEqual([]);
  });
  it("keeps a region-blocked video out, as something that can change", () => {
    const failures = checkRules(video({ blockedIn: ["GB"] }), DEFAULT_CONFIG);
    expect(failures).toContain("region-blocked");
    expect(worthRemembering(["region-blocked"])).toBe(true);
  });
  it("reads the restriction from a videos.list item", () => {
    const item = {
      id: "IA9xKr_Dmek",
      snippet: { title: "x", channelId: "c", channelTitle: "c", publishedAt: "2021-01-01T00:00:00Z" },
      contentDetails: { duration: "PT2H27M", regionRestriction: { blocked: ["IT"] } },
      statistics: { viewCount: "10" },
      status: { embeddable: true, privacyStatus: "public", madeForKids: false, uploadStatus: "processed" },
    };
    expect(toVideo(item)?.blockedIn).toEqual(["IT"]);
  });
});

describe("data/channels.json sources (26 Nov 2026: more festivals and band channels)", () => {
  type Entry = { name: string; id?: string; handle?: string; search: string; expect: string; kind: string; skipIds?: string[] };
  const load = async () => {
    const { readFileSync } = await import("node:fs");
    return {
      channels: (JSON.parse(readFileSync("data/channels.json", "utf8")) as { channels: Entry[] }).channels,
      fan: (JSON.parse(readFileSync("data/fan-channels.json", "utf8")) as { channels: { name: string }[] }).channels,
    };
  };
  it("every entry has a name, a search, an expect and a known kind; names and IDs are unique; IDs are well formed", async () => {
    const { channels } = await load();
    for (const c of channels) {
      expect(c.name.trim()).not.toBe("");
      expect(c.search.trim()).not.toBe("");
      expect(c.expect.trim()).not.toBe("");
      expect(["ARCHIVE", "ARTIST", "MIXED"]).toContain(c.kind);
      if (c.id !== undefined) expect(isYouTubeChannelId(c.id)).toBe(true);
      // The channel's name, as the API gives it, must pass its own expect check.
      if (c.id !== undefined) expect(channelMatches(c.name, c.expect)).toBe(true);
    }
    const names = channels.map((c) => c.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    const ids = channels.flatMap((c) => (c.id ? [c.id] : []));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("never lists a fan channel as an official source", async () => {
    const { channels, fan } = await load();
    const fanNames = new Set(fan.map((f) => f.name.toLowerCase()));
    expect(channels.filter((c) => fanNames.has(c.name.toLowerCase()))).toEqual([]);
  });
  it("finds Pol'and'Rock's channel by its Polish name, whatever the accents", async () => {
    const { channels } = await load();
    const krecio = channels.find((c) => c.name.startsWith("Kręcioła"))!;
    expect(channelMatches("KręciołaTV", krecio.expect)).toBe(true);
    expect(channelMatches("Kręcioła.TV", krecio.expect)).toBe(true);
  });
});

describe("ONLY_CHANNEL with several channels", () => {
  it("reads one name or several separated by |, ignoring case and spaces", () => {
    expect(onlyChannelNames(undefined)).toBeNull();
    expect(onlyChannelNames("  ")).toBeNull();
    expect(onlyChannelNames("Pinkpop Archive")).toEqual(new Set(["pinkpop archive"]));
    expect(onlyChannelNames(" Wacken Open Air | Hellfest Open Air Festival |")).toEqual(new Set(["wacken open air", "hellfest open air festival"]));
  });
  it("knows a YouTube channel ID", () => {
    expect(isYouTubeChannelId("UCi7TehIHH5f6DxS8UP6qPhA")).toBe(true);
    expect(isYouTubeChannelId("UCi7TehIHH5f6DxS8UP6qPh")).toBe(false);
    expect(isYouTubeChannelId("@Hellfest")).toBe(false);
  });
});

describe("uploaderCountsAsOfficial", () => {
  it("a channel of our list or an official channel is official", () => {
    expect(uploaderCountsAsOfficial("ARCHIVE", false, false)).toBe(true);
    expect(uploaderCountsAsOfficial("MIXED", false, false)).toBe(true);
  });
  it("an unknown channel is official only when the classifier says so", () => {
    expect(uploaderCountsAsOfficial("UNKNOWN", true, false)).toBe(true);
    expect(uploaderCountsAsOfficial("UNKNOWN", false, false)).toBe(false);
  });
  it("a channel held as not official (a fan source) stays not official, whatever the classifier says", () => {
    expect(uploaderCountsAsOfficial("UNKNOWN", true, true)).toBe(false);
  });
});

// The sitemap lists exactly the pages the pages themselves allow to be indexed (same rules as robotsFor).
import { describe, expect, it } from "vitest";
import { buildSitemap, FIXED_PAGES, type SitemapConcert } from "../src/lib/sitemap";

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const concert = (over: Partial<SitemapConcert>): SitemapConcert => ({
  slug: "c",
  updatedAt: day("2026-11-01"),
  hasSetlist: false,
  curated: false,
  writeUp: null,
  performedYear: null,
  venueSlug: null,
  tourSlug: null,
  artistSlugs: [],
  genreSlugs: [],
  ...over,
});

const concerts = [
  concert({ slug: "a", hasSetlist: true, performedYear: 1991, venueSlug: "pinkpop", tourSlug: "roam", artistSlugs: ["metallica"], genreSlugs: ["metal"], updatedAt: day("2026-11-10") }),
  concert({ slug: "b", performedYear: 1993, venueSlug: "pinkpop", tourSlug: "roam", artistSlugs: ["metallica", "guest"], genreSlugs: ["metal"] }),
  concert({ slug: "c", writeUp: "x".repeat(400), performedYear: 1955, venueSlug: "cbgb", artistSlugs: ["ramones"], genreSlugs: ["punk"] }),
  concert({ slug: "d", curated: true, performedYear: 2004, artistSlugs: ["pixies"], genreSlugs: ["indie"] }),
];
const bands = [
  { slug: "metallica", updatedAt: day("2026-10-01"), bio: null },
  { slug: "ramones", updatedAt: day("2026-10-01"), bio: "Punk from Queens." },
  { slug: "pixies", updatedAt: day("2026-10-01"), bio: null },
];

describe("sitemap", () => {
  const paths = buildSitemap(concerts, bands).map((e) => e.path);
  it("always lists the index pages", () => {
    for (const p of FIXED_PAGES) expect(paths).toContain(p.path);
  });
  it("lists only strong concerts", () => {
    expect(paths.filter((p) => p.startsWith("/concerts/"))).toEqual(["/concerts/a", "/concerts/c", "/concerts/d"]);
  });
  it("lists bands with two concerts or one and a bio, never guests without a page", () => {
    expect(paths.filter((p) => p.startsWith("/artists/"))).toEqual(["/artists/metallica", "/artists/ramones"]);
  });
  it("lists venues, genres, decades and tours only from two concerts, and only real decades", () => {
    expect(paths).toContain("/venues/pinkpop");
    expect(paths).not.toContain("/venues/cbgb");
    expect(paths).toContain("/genres/metal");
    expect(paths).not.toContain("/genres/punk");
    expect(paths).toContain("/tours/roam");
    expect(paths).toContain("/decades/1990s");
    expect(paths).not.toContain("/decades/1950s");
    expect(paths).not.toContain("/decades/2000s");
  });
  it("dates a hub by its newest concert change, a band by the later of its own and its concerts'", () => {
    const entries = buildSitemap(concerts, bands);
    expect(entries.find((e) => e.path === "/venues/pinkpop")!.lastModified).toEqual(day("2026-11-10"));
    expect(entries.find((e) => e.path === "/artists/metallica")!.lastModified).toEqual(day("2026-11-10"));
  });
});

describe("write-ups read by the sitemap (data transfer, 22 Nov 2026)", () => {
  it("only concerts without a setlist and not hand-picked need their write-up to be judged", async () => {
    const { WRITE_UP_DECIDES } = await import("../src/lib/sitemap");
    const { concertIsStrong } = await import("../src/lib/seo");
    expect(WRITE_UP_DECIDES).toEqual({ setlistSource: null, curated: false });
    const long = "x".repeat(1000);
    for (const [hasSetlist, curated] of [[true, false], [false, true], [true, true]])
      expect(concertIsStrong({ hasSetlist, curated, writeUp: null })).toBe(concertIsStrong({ hasSetlist, curated, writeUp: long }));
  });
});

// ---- The Google sitemap (owner, 4 Dec 2026): sitemap.xml lists the most searched pages, in stages ----
describe("Google sitemap", async () => {
  const s = await import("../src/lib/sitemap");
  const { concertIsStrong } = await import("../src/lib/seo");
  const { demandFromRows, demandPath, SITEMAP_DEMAND } = await import("../src/lib/sitemap-demand");
  const small: import("../src/lib/sitemap").SitemapLimits = {
    name: "test",
    caps: { artists: 2, concerts: 3, venues: 1, venueYears: 1, bandSongs: 1, songs: 1, bandNews: 0 },
    preferredOnly: ["concerts", "songs", "bandNews"],
  };
  // Band i has i+1 concerts (two venues, two years), the even ones with a setlist, band 3's a bootleg.
  const many: SitemapConcert[] = [];
  for (let i = 0; i < 6; i++)
    for (let j = 0; j <= i; j++)
      many.push(
        concert({
          slug: `b${i}-${j}`,
          hasSetlist: j % 2 === 0,
          bootleg: i === 3,
          views: 1000 * i + j,
          performedYear: 1990 + (j % 2),
          venueSlug: `v${i % 3}`,
          tourSlug: "t",
          artistSlugs: [`b${i}`],
          genreSlugs: ["rock"],
        }),
      );
  const manyBands = Array.from({ length: 6 }, (_, i) => ({ slug: `b${i}`, updatedAt: day("2026-10-01"), bio: "A band." }));
  const songBands = [0, 1, 2].map((i) => ({
    slug: `b${i + 3}`,
    setlists: 3,
    songs: Array.from({ length: 6 }, (_, k) => ({ slug: `s${k}`, versions: 2 + k, updatedAt: day("2026-11-01") })),
  }));
  const news = [1, 2, 3].map((k) => ({ slug: `n${k}`, updatedAt: day("2026-11-01"), lead: "x".repeat(300), body: "y ".repeat(400), topic: "tour", bandSlugs: ["b5"] }));
  const full = buildSitemap(many, manyBands, songBands, news);
  const google = (demand: Record<string, number> = {}, limits = small) => s.buildGoogleSitemap(many, manyBands, songBands, news, demand, limits).map((e) => e.path);
  const ofKind = (paths: string[], k: string) => paths.filter((p) => s.sitemapKind(p) === k);

  it("classifies paths by type; hubs and lists are never capped", () => {
    expect(s.sitemapKind("/artists/metallica")).toBe("artists");
    expect(s.sitemapKind("/artists/u2/news")).toBe("bandNews");
    expect(s.sitemapKind("/concerts/a")).toBe("concerts");
    expect(s.sitemapKind("/venues/pinkpop")).toBe("venues");
    expect(s.sitemapKind("/venues/pinkpop/1995")).toBe("venueYears");
    expect(s.sitemapKind("/songs/metallica")).toBe("bandSongs");
    expect(s.sitemapKind("/songs/metallica/one")).toBe("songs");
    for (const p of ["/", "/artists", "/concerts", "/venues", "/genres/metal", "/decades/1990s", "/tours/x", "/best", "/best/x", "/hd", "/stats", "/news", "/news/tours", "/news/x"])
      expect(s.sitemapKind(p)).toBeNull();
  });

  it("respects the limits of each type", () => {
    const paths = google();
    for (const [k, cap] of Object.entries(small.caps)) expect(ofKind(paths, k).length).toBeLessThanOrEqual(cap);
    expect(ofKind(paths, "artists")).toHaveLength(2);
    expect(ofKind(paths, "concerts")).toHaveLength(3);
  });

  it("always lists every hub, list, ranking and news page of the full list", () => {
    const paths = google();
    const always = full.map((e) => e.path).filter((p) => s.sitemapKind(p) === null);
    expect(always).toEqual(expect.arrayContaining(["/", "/genres/rock", "/tours/t", "/decades/1990s", "/news", "/news/n1"]));
    for (const p of always) expect(paths).toContain(p);
    for (const p of FIXED_PAGES) expect(paths).toContain(p.path);
  });

  it("ranks by impressions first, then our own figures", () => {
    // Without demand: the bands with most concerts.
    expect(ofKind(google(), "artists")).toEqual(["/artists/b4", "/artists/b5"]);
    // A searched band comes first even with fewer concerts.
    expect(ofKind(google({ "/artists/b1": 3 }), "artists")).toEqual(["/artists/b1", "/artists/b5"]);
    // Concerts: setlist required, official before bootleg, then views.
    const concerts = ofKind(google(), "concerts");
    expect(concerts).toEqual(["/concerts/b5-0", "/concerts/b5-2", "/concerts/b5-4"]);
    for (const c of concerts) expect(many.find((x) => `/concerts/${x.slug}` === c)!.hasSetlist).toBe(true);
    // Official before bootleg: band 3's concerts (bootlegs) come after band 2's despite more views.
    const nine = ofKind(google({}, { ...small, caps: { ...small.caps, concerts: 9 } }), "concerts");
    expect(nine).toContain("/concerts/b2-0");
    expect(nine).not.toContain("/concerts/b3-0");
    // Single songs only when searched for.
    expect(ofKind(google(), "songs")).toEqual([]);
    expect(ofKind(google({ "/songs/b3/s0": 1 }), "songs")).toEqual(["/songs/b3/s0"]);
  });

  it(`always lists pages with ${s.ALWAYS_FROM_IMPRESSIONS}+ impressions, beyond the limits, if strong`, () => {
    const demand = { "/artists/b0": 5, "/concerts/b0-0": 9, "/songs/b5/s2": 7, "/artists/b5/news": 5, "/concerts/nope": 50, "/artists/b0/news": 99 };
    const paths = google(demand);
    expect(paths).toEqual(expect.arrayContaining(["/artists/b0", "/concerts/b0-0", "/songs/b5/s2", "/artists/b5/news"]));
    // They take their type's room first; more of them than the limit are all listed.
    expect(ofKind(paths, "artists")).toEqual(["/artists/b0", "/artists/b5"]);
    expect(ofKind(google({ "/artists/b0": 5, "/artists/b1": 6, "/artists/b2": 7 }), "artists")).toEqual(["/artists/b0", "/artists/b1", "/artists/b2"]);
    // Pages that are not in the full (strong) list never are.
    expect(paths).not.toContain("/concerts/nope");
    expect(paths).not.toContain("/artists/b0/news");
    const none = { ...small, caps: { ...small.caps, artists: 0 } };
    expect(google({ "/artists/b0": 4 }, none)).not.toContain("/artists/b0");
    expect(google({ "/artists/b0": 5 }, none)).toContain("/artists/b0");
  });

  it("never lists a page the full list leaves out (noindex), and keeps its order", () => {
    const fullPaths = full.map((e) => e.path);
    for (const demand of [{}, { "/concerts/b1-1": 99 }, SITEMAP_DEMAND] as Readonly<Record<string, number>>[])
      for (const limits of [small, ...s.SITEMAP_STAGES]) {
        const paths = google(demand, limits);
        expect(paths.every((p) => fullPaths.includes(p))).toBe(true);
        expect(paths).toEqual(fullPaths.filter((p) => paths.includes(p)));
        for (const p of ofKind(paths, "concerts")) expect(concertIsStrong(many.find((c) => `/concerts/${c.slug}` === p)!)).toBe(true);
      }
    // A concert without setlist or write-up is not strong: not listed whatever its demand.
    expect(google({ "/concerts/b1-1": 99 }, s.SITEMAP_STAGES[3])).not.toContain("/concerts/b1-1");
  });

  it("stages: stage 1 is in use, each stage contains the previous one, the last is the full list", () => {
    expect(s.SITEMAP_STAGE).toBe(1);
    expect(s.SITEMAP_LIMITS).toBe(s.SITEMAP_STAGES[0]);
    expect(s.SITEMAP_LIMITS.caps).toEqual({ artists: 250, concerts: 250, venues: 80, venueYears: 30, bandSongs: 40, songs: 10, bandNews: 0 });
    const kinds = Object.keys(s.SITEMAP_LIMITS.caps) as (keyof typeof s.SITEMAP_LIMITS.caps)[];
    for (let i = 1; i < s.SITEMAP_STAGES.length; i++) {
      const [prev, next] = [s.SITEMAP_STAGES[i - 1], s.SITEMAP_STAGES[i]];
      for (const k of kinds) expect(next.caps[k]).toBeGreaterThanOrEqual(prev.caps[k]);
      for (const k of next.preferredOnly) expect(prev.preferredOnly).toContain(k);
      // On real-shaped data and on tight limits scaled up, the larger stage keeps every page of the smaller.
      for (const demand of [{}, { "/artists/b1": 3, "/songs/b3/s0": 1 }] as Record<string, number>[]) {
        const a = google(demand, prev);
        const b = google(demand, next);
        for (const p of a) expect(b).toContain(p);
      }
    }
    for (let n = 0; n < 3; n++) {
      const scaled = (m: number) => ({ ...small, caps: Object.fromEntries(kinds.map((k) => [k, small.caps[k] * m])) as typeof small.caps });
      const a = google({}, scaled(n + 1));
      for (const p of a) expect(google({}, scaled(n + 2))).toContain(p);
    }
    expect(google({}, s.SITEMAP_STAGES[s.SITEMAP_STAGES.length - 1])).toEqual(full.map((e) => e.path));
  });

  it("IndexNow keeps the full list", async () => {
    const { readFileSync } = await import("node:fs");
    const script = readFileSync("scripts/indexnow.ts", "utf8");
    expect(script).toContain("pagesToAnnounce(await sitemapEntries(), since)");
    expect(script).not.toContain("googleSitemapFiles");
    expect(readFileSync("src/app/sitemap.xml/route.ts", "utf8")).toContain("(await googleSitemapFiles()).google");
    // The full list is unchanged by the Google selection (same pages as before for the fixture above).
    expect(buildSitemap(concerts, bands).map((e) => e.path)).toEqual(paths0);
  });
  const paths0 = buildSitemap(concerts, bands).map((e) => e.path);

  it("reads the write-ups only of much searched concerts (lighter)", () => {
    expect(s.googleWriteUpSlugs({ "/concerts/a": 5, "/concerts/b": 4, "/artists/c": 9 })).toEqual(["a"]);
  });

  it("demand file: Search Console URLs become our paths, merged and sorted", () => {
    expect(demandPath("https://fullconcert.live/artists/x/", "fullconcert.live")).toBe("/artists/x");
    expect(demandPath("https://www.fullconcert.live/?q=1", "fullconcert.live")).toBe("/");
    expect(demandPath("https://other.site/x", "fullconcert.live")).toBeNull();
    expect(
      demandFromRows(
        [
          { keys: ["https://fullconcert.live/a"], impressions: 2 },
          { keys: ["https://fullconcert.live/a?x=1"], impressions: 3 },
          { keys: ["https://fullconcert.live/b"], impressions: 9 },
          { keys: ["https://fullconcert.live/c"], impressions: 0 },
        ],
        "fullconcert.live",
      ),
    ).toEqual({ "/b": 9, "/a": 5 });
    const entries = Object.entries(SITEMAP_DEMAND);
    expect(entries.length).toBeGreaterThan(0);
    for (const [p, n] of entries) {
      expect(p.startsWith("/")).toBe(true);
      expect(Number.isInteger(n) && n > 0).toBe(true);
    }
  });
});

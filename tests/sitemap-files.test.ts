// The sitemap files (src/lib/sitemap-files.ts): Google gets only the capped list (index, priority, per type);
// Bing gets every strong page in /sitemap-full.xml, which robots.txt and the index never mention.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSitemap, FIXED_PAGES, googleSignals, selectForGoogle, type SitemapConcert, type SitemapLimits } from "../src/lib/sitemap";
import { fileTypeOf, googleIndexFiles, rankEntries, selectPriority, SITEMAP_FILE_LIMITS, SITEMAP_FILE_TYPES, sitemapIndexXml, splitByType, urlsetXml } from "../src/lib/sitemap-files";

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const concert = (over: Partial<SitemapConcert>): SitemapConcert => ({
  slug: "c", updatedAt: day("2026-11-01"), hasSetlist: true, curated: false, writeUp: null, performedYear: 1990,
  venueSlug: null, tourSlug: "t", artistSlugs: [], genreSlugs: ["rock"], ...over,
});
const concerts: SitemapConcert[] = [];
for (let i = 0; i < 8; i++) for (let j = 0; j <= i; j++)
  concerts.push(concert({ slug: `b${i}-${j}`, views: 100 * i + j, venueSlug: `v${i % 3}`, performedYear: 1990 + (j % 2), artistSlugs: [`b${i}`] }));
const bands = Array.from({ length: 8 }, (_, i) => ({ slug: `b${i}`, updatedAt: day("2026-10-01"), bio: "A band." }));
const limits: SitemapLimits = { name: "t", caps: { artists: 4, concerts: 10, venues: 2, venueYears: 2, bandSongs: 1, songs: 1, bandNews: 0 }, preferredOnly: [] };
const demand = { "/concerts/b1-0": 9, "/artists/b2": 3 };
const signals = googleSignals(concerts, [], demand);
const full = buildSitemap(concerts, bands);
const google = selectForGoogle(full, demand, signals, limits);

describe("sitemap files", () => {
  it("keeps the limits in one constant", () => {
    expect(SITEMAP_FILE_LIMITS).toEqual({ priority: 300, perFile: 50_000, cacheSeconds: 3600 });
  });
  it("files every path under one type", () => {
    expect(fileTypeOf("/")).toBe("pages");
    expect(fileTypeOf("/concerts")).toBe("pages");
    expect(fileTypeOf("/genres/rock")).toBe("pages");
    expect(fileTypeOf("/best/x")).toBe("pages");
    expect(fileTypeOf("/artists/x")).toBe("artists");
    expect(fileTypeOf("/artists/x/news")).toBe("artists");
    expect(fileTypeOf("/concerts/x")).toBe("concerts");
    expect(fileTypeOf("/venues/x/1990")).toBe("venues");
    expect(fileTypeOf("/songs/x/y")).toBe("songs");
    expect(fileTypeOf("/news")).toBe("news");
    expect(fileTypeOf("/news/x")).toBe("news");
  });
  it("the type files split the Google list exactly, nothing more", () => {
    const byType = splitByType(google);
    expect(Object.keys(byType)).toEqual([...SITEMAP_FILE_TYPES]);
    const all = Object.values(byType).flat().map((e) => e.path).sort();
    expect(all).toEqual(google.map((e) => e.path).sort());
  });
  it("the priority file is the strongest pages of the Google list: index pages, then searched, then by priority and figures", () => {
    const pr = selectPriority(google, demand, signals, 10).map((e) => e.path);
    expect(pr).toHaveLength(10);
    for (const p of pr) expect(google.map((e) => e.path)).toContain(p);
    for (const p of FIXED_PAGES) expect(pr).toContain(p.path);
    expect(pr).toContain("/concerts/b1-0");
    expect(pr).toContain("/artists/b2");
    const ranked = rankEntries(full, demand, signals).map((e) => e.path);
    expect(ranked.indexOf("/concerts/b1-0")).toBeLessThan(ranked.indexOf("/artists/b2"));
    // Among unsearched bands, the one with most concerts first.
    expect(ranked.indexOf("/artists/b7")).toBeLessThan(ranked.indexOf("/artists/b6"));
  });
  it("every file holds only strong pages; the full list is every strong page", () => {
    const strong = new Set(full.map((e) => e.path));
    for (const e of [...google, ...selectPriority(google, demand, signals)]) expect(strong.has(e.path)).toBe(true);
    expect(rankEntries(full, demand, signals)).toHaveLength(full.length);
  });
  it("the Google index lists priority, type files and news, never the full sitemap", () => {
    const files = googleIndexFiles(selectPriority(google, demand, signals), splitByType(google)).map((f) => f.path);
    expect(files[0]).toBe("/sitemap-priority.xml");
    expect(files).toContain("/sitemaps/concerts.xml");
    expect(files).toContain("/news-sitemap.xml");
    expect(files).not.toContain("/sitemaps/songs.xml"); // empty here
    expect(files.join()).not.toContain("full");
  });
  it("writes valid sitemap XML with escaped, absolute URLs", () => {
    const x = urlsetXml([{ path: "/concerts/a&b", lastModified: day("2026-11-01"), priority: 0.7, changeFrequency: "monthly" }]);
    expect(x).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(x).toMatch(/<loc>https?:\/\/[^<]+\/concerts\/a&amp;b<\/loc><lastmod>2026-11-01T00:00:00.000Z<\/lastmod>/);
    const i = sitemapIndexXml([{ path: "/sitemap-priority.xml" }]);
    expect(i).toContain("<sitemapindex");
    expect(i).toMatch(/<sitemap><loc>https?:\/\/[^<]+\/sitemap-priority.xml<\/loc><\/sitemap>/);
  });
  it("robots.txt offers Google the capped sitemap, never the full one; the full one reads the full list", () => {
    const robots = readFileSync("src/lib/robots.ts", "utf8");
    expect(robots).toContain('abs("/sitemap.xml")');
    expect(robots).not.toContain("sitemap-full");
    expect(readFileSync("src/app/sitemap-full.xml/route.ts", "utf8")).toContain("(await fullSitemapRanked()).full");
    expect(readFileSync("src/app/sitemap-index.xml/route.ts", "utf8")).not.toContain("fullSitemapRanked");
  });
});

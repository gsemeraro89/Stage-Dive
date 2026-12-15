// One-off diagnosis (15 Dec 2026): how much JavaScript memory each whole-catalogue data set takes.
// The site server dies at its 256 MB heap limit a few minutes after each start since 11 Dec.
import { concertIndex, llmsData, latestConcerts, mostWatchedConcerts, songCatalogue, filterOptions, listArtists, listVenues, bestCatalogue, venueYearIndex, listTours, decadeIndex, mapArtistIndex } from "@/lib/queries";
import { homepageData, homeData } from "@/lib/home";
import { fullSitemapRanked, urlsetXml } from "@/lib/sitemap-files";
import { llmsFullTxt } from "@/lib/llms";
import { latestHeadlines, newsHubCounts } from "@/lib/news/queries";
import { siteStats } from "@/lib/stats-data";

const gc = (globalThis as { gc?: () => void }).gc!;
const heap = () => { gc(); return process.memoryUsage().heapUsed / 1e6; };
const keep: unknown[] = [];
async function probe(name: string, fn: () => Promise<unknown>) {
  const before = heap();
  let peak = before;
  const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed / 1e6); }, 20);
  const t0 = Date.now();
  try {
    const v = await fn();
    clearInterval(t);
    keep.push(v);
    const after = heap();
    let size = 0;
    try { size = typeof v === "string" ? v.length : JSON.stringify(v).length; } catch {}
    console.log(`PROBE ${name.padEnd(22)} kept=${(after - before).toFixed(1)}MB peak=${(peak - before).toFixed(1)}MB json=${(size / 1e6).toFixed(2)}MB ms=${Date.now() - t0}`);
  } catch (e) { clearInterval(t); console.log(`PROBE ${name} ERROR ${(e as Error).message.slice(0, 200)}`); }
}
async function main() {
  console.log("PROBE start heap", heap().toFixed(1));
  await probe("concertIndex", () => concertIndex());
  await probe("songCatalogue", () => songCatalogue());
  await probe("llmsData", () => llmsData());
  await probe("filterOptions", () => filterOptions());
  await probe("listArtists", () => listArtists());
  await probe("listVenues", () => listVenues());
  await probe("bestCatalogue", () => bestCatalogue());
  await probe("venueYearIndex", () => venueYearIndex());
  await probe("listTours", () => listTours());
  await probe("decadeIndex", () => decadeIndex());
  await probe("mapArtistIndex", () => mapArtistIndex());
  await probe("homepageData", () => (homepageData as () => Promise<unknown>)());
  await probe("homeData", () => (homeData as () => Promise<unknown>)());
  await probe("siteStats", () => siteStats());
  await probe("fullSitemapRanked", async () => urlsetXml((await fullSitemapRanked()).full));
  await probe("llms-full.txt", async () => {
    const [data, mw, latest, songs, news, hubs] = await Promise.all([llmsData(), mostWatchedConcerts(200), latestConcerts(200), songCatalogue(), latestHeadlines(50), newsHubCounts()]);
    return llmsFullTxt({ ...data, songs, mostWatched: mw, latest, news, newsHubs: hubs } as never);
  });
  console.log("PROBE all kept heap", heap().toFixed(1));
  process.exit(0);
}
main();

// /llms-full.txt: every band, venue, genre, decade and tour, the songs played live, the most watched and the most recently
// published concerts (src/lib/llms.ts). Rebuilt at most every hour.
import { oneAtATime } from "@/lib/memo";
import { latestHeadlines, newsHubCounts } from "@/lib/news/queries";
import { llmsFullTxt } from "@/lib/llms";
import { latestConcerts, llmsData, mostWatchedConcerts, songCatalogue } from "@/lib/queries";

export const revalidate = 3600;

const build = oneAtATime(async () => {
  const [data, mostWatched, latest, songs, news, newsHubs] = await Promise.all([llmsData(), mostWatchedConcerts(200), latestConcerts(200), songCatalogue(), latestHeadlines(50), newsHubCounts()]);
  return llmsFullTxt({ ...data, songs, mostWatched, latest, news, newsHubs });
});

export async function GET() {
  return new Response(await build(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

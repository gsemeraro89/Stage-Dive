// Health check. Plain /api/health (Render's check): the app is up and reaches the database, one cheap
// count. /api/health?deep=1 (UptimeRobot, owner's audit 4 Dec 2026): also builds the home page data and
// one concert page's data; 503 if either fails or takes more than 3 s (src/lib/health.ts).
import { getDb } from "@/lib/db";
import { VISIBLE } from "@/lib/filters";
import { deepHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const deep = new URL(request.url).searchParams.get("deep") === "1";
  try {
    const concerts = await getDb().concert.count({ where: { status: "PUBLISHED" } });
    if (!deep) return Response.json({ ok: true, concerts }, { headers: NO_STORE });
    const [{ homepageData }, { getConcertPage }] = await Promise.all([import("@/lib/home"), import("@/lib/queries")]);
    const result = await deepHealth({
      home: () => homepageData(),
      concert: async () => {
        const one = await getDb().concert.findFirst({ where: VISIBLE, select: { slug: true }, orderBy: { id: "desc" } });
        return one ? getConcertPage(one.slug) : null;
      },
    });
    if (!result.ok) console.error("Deep health check failed", JSON.stringify(result.checks));
    return Response.json({ concerts, ...result }, { status: result.ok ? 200 : 503, headers: NO_STORE });
  } catch (error) {
    console.error("Health check failed", error);
    return Response.json({ ok: false, error: "database unreachable" }, { status: 503, headers: NO_STORE });
  }
}

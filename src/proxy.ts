// Runs before the pages it matches (config.matcher), so those pages can be served ready-made (ISR):
// - "/?genre=..." (old list links on the home page) is sent to /concerts with the same filters.
// - "/artists/<slug>?sort=length" is rewritten to /artists/<slug>/sorted/length (the address stays).
// - Password protection for the admin pages (HTTP Basic auth). Any user name, password = ADMIN_PASSWORD.
//   Without ADMIN_PASSWORD set, the admin pages do not exist (404).
// - Versioned band and festival photos (/photos/bands/<slug>?v=...) are sent with a one-year immutable cache.
// - AI and search crawlers are counted (src/lib/crawler-hits.ts): in memory, written at most every 5 minutes.
// - Too many requests from one address (or from Meta's crawler as a whole) get 429 + Retry-After
//   (src/lib/rate-limit.ts, limits in RATE_LIMITS). The map (/map) has one small budget for everyone.
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { countCrawlerHit } from "@/lib/crawler-hits";
import { crawlerOf } from "@/lib/crawlers";
import { photoCacheControl } from "@/lib/photos/cache";
import { clientIp, exempt, hit, isMapPath, mapHit, newRateLimiter, type RateLimiter } from "@/lib/rate-limit";

// One limiter per server process (kept on globalThis so dev reloads do not reset it).
const g = globalThis as unknown as { sdRateLimiter?: RateLimiter };
const limiter = (g.sdRateLimiter ??= newRateLimiter());

function safeEqual(a: string, b: string): boolean {
  // Compare in constant time so the password cannot be guessed from response times.
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Diagnosis of the Dec 2026 out-of-memory crashes: when the heap is high, log which page was asked for and by
 * whom, so the server logs show what fills memory before a crash. At most one line per second.
 */
const HIGH_HEAP_MB = 170;
let lastMemLog = 0;
function logHighMemory(path: string, userAgent: string | null) {
  if (typeof process === "undefined" || typeof process.memoryUsage !== "function") return;
  const now = Date.now();
  if (now - lastMemLog < 1000) return;
  const heap = Math.round(process.memoryUsage().heapUsed / 1e6);
  if (heap < HIGH_HEAP_MB) return;
  lastMemLog = now;
  console.warn(`[mem] heap=${heap}MB path=${path} bot=${crawlerOf(userAgent) ?? "-"} ua=${(userAgent ?? "-").slice(0, 80)}`);
}

/** Old links to the list with filters on the home page ("/?genre=metal") now live at /concerts. */
const LIST_PARAMS = ["q", "genre", "artist", "venue", "venueKind", "source", "sort", "page"];
/** Band page orders other than the default (src/app/artists/[slug]/band-page.tsx). */
const BAND_SORTS = ["length", "watched"];

export function proxy(request: NextRequest, event?: NextFetchEvent) {
  const url = request.nextUrl;
  const userAgent = request.headers.get("user-agent");
  logHighMemory(url.pathname + url.search.slice(0, 60), userAgent);
  // Rate limit first: a request over the limit costs the server nothing more.
  const ip = clientIp(request.headers);
  if (ip && !exempt(url.pathname, userAgent)) {
    const now = Date.now();
    const wait = hit(limiter, ip, userAgent, now) ?? (isMapPath(url.pathname) ? mapHit(limiter, now, undefined, url.searchParams.has("genres")) : null);
    if (wait !== null) {
      return new NextResponse("Too many requests. Please slow down.", {
        status: 429,
        headers: { "Retry-After": String(wait), "Cache-Control": "no-store" },
      });
    }
  }
  // Which pages AI and search crawlers read (owner, 24 Nov 2026). Counted in memory; a due write runs
  // after the response (waitUntil), never delaying it.
  const bot = crawlerOf(userAgent);
  if (bot) {
    const write = countCrawlerHit(bot, url.pathname);
    if (write) event?.waitUntil(write);
  }
  // A versioned photo address never changes: kept a year by browsers (src/lib/photos/cache.ts).
  const photoCache = photoCacheControl(url.pathname, url.searchParams);
  if (photoCache) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", photoCache);
    return response;
  }
  if (url.pathname === "/") {
    if (!LIST_PARAMS.some((k) => url.searchParams.has(k))) return NextResponse.next();
    const to = url.clone();
    to.pathname = "/concerts";
    return NextResponse.redirect(to);
  }
  const band = /^\/artists\/([a-z0-9-]+)$/.exec(url.pathname);
  if (band) {
    const sort = url.searchParams.get("sort");
    if (!sort || !BAND_SORTS.includes(sort)) return NextResponse.next();
    const to = url.clone();
    to.pathname = `/artists/${band[1]}/sorted/${sort}`;
    to.searchParams.delete("sort");
    return NextResponse.rewrite(to);
  }
  // Anything else that is not the admin (e.g. /artists/<slug>.md) goes straight through.
  if (!url.pathname.startsWith("/admin")) return NextResponse.next();
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return new NextResponse("Not found", { status: 404 });
  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const [, given = ""] = atob(header.slice(6)).split(/:(.*)/s);
      if (safeEqual(given, password)) return NextResponse.next();
    } catch {
      // malformed header: ask again
    }
  }
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="STAGEDIVE admin", charset="UTF-8"' },
  });
}

// Every page and file a crawler may read (robots.txt, sitemaps, llms.txt, .md copies, feeds), not Next's
// own assets, the API, icons or the brand book's static files.
export const config = { matcher: ["/((?!_next/|api/|favicon|icon|apple-icon|brandbook/|share-card).*)"] };

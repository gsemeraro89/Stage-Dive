// Per-IP rate limit, run by src/proxy.ts on every page request (owner's audit, 4 Dec 2026).
// Why: Meta's crawler alone made ~53,000 requests in 7 days to a 512 MB server, in bursts. A fixed
// one-minute window per IP, counted in memory (one server process): generous for people and for the
// crawlers that send us readers, much stricter for Meta's address ranges, which share ONE budget
// (Meta spreads its crawl over many addresses, so a per-address limit would not hold it).
// Never limited: Googlebot, Bingbot, DuckDuckBot, Meta's link previews (facebookexternalhit: they make
// shared links show a picture), and images/static files. The map is capped, so memory cannot grow.
// Pure and tested (tests/rate-limit.test.ts).

/** Every limit in one place. */
export type RateLimits = { windowMs: number; perIp: number; meta: number; map: number; mapFiltered: number; maxIps: number };

export const RATE_LIMITS: Readonly<RateLimits> = {
  /** Length of a window. */
  windowMs: 60_000,
  /** Requests per window for one address (a person, or any crawler not listed below). */
  perIp: 300,
  /** Requests per window for ALL of Meta's ranges together. 53k a week is ~5 a minute on average. */
  meta: 60,
  /**
   * Requests per window to /map for EVERYONE together (15 Dec 2026). The map is built for each request and is
   * heavy; an unnamed crawler ignoring robots.txt hit it every second and crashed the 512 MB server. People
   * use it a few times a day.
   */
  map: 20,
  /**
   * Of those, requests with a genre filter (?genres=): the same scraper walks every genre combination, which
   * nobody does by hand. After it, the server was still killed for memory once in a day (15 Dec, 13:17).
   */
  mapFiltered: 5,
  /** Addresses held in memory at most (~100 bytes each: ~1 MB). */
  maxIps: 10_000,
};

/** Meta's crawler ranges (AS32934). IPv4 as [network, prefix length]. */
export const META_V4: [string, number][] = [
  ["57.141.0.0", 16],
  ["31.13.24.0", 21],
  ["66.220.144.0", 20],
  ["69.63.176.0", 20],
  ["173.252.64.0", 18],
];
/** Meta's IPv6 range 2a03:2880::/32: the first two groups. */
const META_V6_PREFIX = "2a03:2880:";

/** User agents never limited: search engines that send visitors, and Meta's link previews. */
const NEVER_LIMITED = /Googlebot|Google-InspectionTool|bingbot|DuckDuckBot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|WhatsApp|TelegramBot|Discordbot/i;
/** Images, icons, fonts and other files: never limited. */
const STATIC_FILE = /\.(png|jpe?g|webp|avif|gif|svg|ico|css|js|woff2?|ttf|mp4|webm)$/i;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

/** Whether an address belongs to Meta's crawler ranges. */
export function isMetaIp(ip: string): boolean {
  const addr = ip.trim().toLowerCase().replace(/^::ffff:/, "");
  if (addr.includes(":")) return addr.startsWith(META_V6_PREFIX) || addr === "2a03:2880::";
  const n = ipv4ToInt(addr);
  if (n === null) return false;
  return META_V4.some(([net, bits]) => {
    const base = ipv4ToInt(net)!;
    const size = 2 ** (32 - bits);
    return n >= base && n < base + size;
  });
}

/** The visitor's address: Cloudflare's header first, then the first proxy hop. */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const cf = headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (fwd) return fwd;
  return headers.get("x-real-ip")?.trim() || null;
}

/** Whether this request is outside the limit altogether. */
export function exempt(pathname: string, userAgent: string | null): boolean {
  if (STATIC_FILE.test(pathname) || pathname.startsWith("/photos/")) return true;
  return !!userAgent && NEVER_LIMITED.test(userAgent);
}

type Window = { start: number; count: number };
export type RateLimiter = { windows: Map<string, Window> };

export function newRateLimiter(): RateLimiter {
  return { windows: new Map() };
}

/** Frees room: drops ended windows, then (still full) the oldest addresses. */
function makeRoom(rl: RateLimiter, now: number, max: number, windowMs: number) {
  for (const [k, w] of rl.windows) if (now - w.start >= windowMs) rl.windows.delete(k);
  if (rl.windows.size < max) return;
  // Map keeps insertion order: the first keys are the oldest windows.
  let drop = rl.windows.size - max + Math.ceil(max / 10);
  for (const k of rl.windows.keys()) {
    if (drop-- <= 0) break;
    rl.windows.delete(k);
  }
}

/** Meta's crawler by its user agent (also when it comes from an address outside the listed ranges). */
const META_AGENT = /meta-externalagent|meta-externalfetcher|FacebookBot/i;

/** Whether the request counts against Meta's shared budget. */
export function isMeta(ip: string, userAgent: string | null): boolean {
  return (!!userAgent && META_AGENT.test(userAgent)) || isMetaIp(ip);
}

/**
 * Counts one request. Returns null when allowed, or the seconds to wait (for Retry-After) when over
 * the limit. Meta (by range or user agent) counts against one shared key.
 */
export function hit(rl: RateLimiter, ip: string, userAgent: string | null, now: number, limits: Readonly<RateLimits> = RATE_LIMITS): number | null {
  const meta = isMeta(ip, userAgent);
  const key = meta ? "meta" : ip;
  const max = meta ? limits.meta : limits.perIp;
  let w = rl.windows.get(key);
  if (!w || now - w.start >= limits.windowMs) {
    if (!w && rl.windows.size >= limits.maxIps) makeRoom(rl, now, limits.maxIps, limits.windowMs);
    if (w) rl.windows.delete(key); // re-insert so the order stays oldest first
    w = { start: now, count: 0 };
    rl.windows.set(key, w);
  }
  w.count++;
  if (w.count <= max) return null;
  return Math.max(1, Math.ceil((w.start + limits.windowMs - now) / 1000));
}

/** Whether the address is the map, which has one shared budget (RATE_LIMITS.map). */
export function isMapPath(pathname: string): boolean {
  return pathname === "/map" || pathname.startsWith("/map/");
}

/**
 * Counts one request to the map against the budget shared by every visitor. Null when allowed, or the
 * seconds to wait.
 */
export function mapHit(rl: RateLimiter, now: number, limits: Readonly<RateLimits> = RATE_LIMITS, filtered = false): number | null {
  if (filtered) {
    const wait = windowHit(rl, "map-filtered", limits.mapFiltered, now, limits.windowMs);
    if (wait !== null) return wait;
  }
  return windowHit(rl, "map", limits.map, now, limits.windowMs);
}

function windowHit(rl: RateLimiter, key: string, max: number, now: number, windowMs: number): number | null {
  let w = rl.windows.get(key);
  if (!w || now - w.start >= windowMs) {
    if (w) rl.windows.delete(key);
    w = { start: now, count: 0 };
    rl.windows.set(key, w);
  }
  w.count++;
  if (w.count <= max) return null;
  return Math.max(1, Math.ceil((w.start + windowMs - now) / 1000));
}

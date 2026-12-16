import { describe, expect, it } from "vitest";
import { RATE_LIMITS, clientIp, exempt, hit, isMeta, isMetaIp, newRateLimiter } from "../src/lib/rate-limit";

const limits = { ...RATE_LIMITS, perIp: 3, meta: 2, maxIps: 5 };
const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

describe("Meta's ranges", () => {
  it.each(["57.141.3.4", "31.13.31.255", "66.220.159.1", "69.63.191.9", "173.252.127.255", "2a03:2880:f12f::1", "::ffff:57.141.0.1"])(
    "%s is Meta",
    (ip) => expect(isMetaIp(ip)).toBe(true),
  );
  it.each(["57.142.0.1", "31.13.32.0", "173.252.128.0", "66.249.66.1", "2a03:2881::1", "1.2.3.4", "garbage", "2001:db8::1"])(
    "%s is not Meta",
    (ip) => expect(isMetaIp(ip)).toBe(false),
  );
  it("recognises Meta's crawler by user agent from any address", () => {
    expect(isMeta("1.2.3.4", "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)")).toBe(true);
    expect(isMeta("1.2.3.4", "Mozilla/5.0")).toBe(false);
  });
});

describe("clientIp", () => {
  it("prefers Cloudflare's header", () => {
    expect(clientIp(headers({ "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("9.9.9.9");
  });
  it("falls back to the first forwarded address", () => {
    expect(clientIp(headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(headers({}))).toBeNull();
  });
});

describe("exempt", () => {
  it("never limits search engines, link previews or files", () => {
    expect(exempt("/concerts/a", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toBe(true);
    expect(exempt("/concerts/a", "Mozilla/5.0 (compatible; bingbot/2.0)")).toBe(true);
    expect(exempt("/concerts/a", "facebookexternalhit/1.1")).toBe(true);
    expect(exempt("/photos/bands/x", "meta-externalagent/1.1")).toBe(true);
    expect(exempt("/logo.png", null)).toBe(true);
  });
  it("limits people and other crawlers on pages", () => {
    expect(exempt("/concerts/a", "Mozilla/5.0 (iPhone)")).toBe(false);
    expect(exempt("/concerts/a", "meta-externalagent/1.1")).toBe(false);
    expect(exempt("/concerts/a", null)).toBe(false);
  });
});

describe("hit", () => {
  it("allows up to the limit, then answers with the seconds left", () => {
    const rl = newRateLimiter();
    for (let i = 0; i < 3; i++) expect(hit(rl, "1.1.1.1", null, 1000, limits)).toBeNull();
    expect(hit(rl, "1.1.1.1", null, 31_000, limits)).toBe(30);
    expect(hit(rl, "2.2.2.2", null, 31_000, limits)).toBeNull();
  });
  it("starts a new window after a minute", () => {
    const rl = newRateLimiter();
    for (let i = 0; i < 4; i++) hit(rl, "1.1.1.1", null, 0, limits);
    expect(hit(rl, "1.1.1.1", null, 60_000, limits)).toBeNull();
  });
  it("gives all of Meta one shared, stricter budget", () => {
    const rl = newRateLimiter();
    expect(hit(rl, "57.141.0.1", null, 0, limits)).toBeNull();
    expect(hit(rl, "2a03:2880::5", null, 0, limits)).toBeNull();
    expect(hit(rl, "1.2.3.4", "meta-externalagent/1.1", 0, limits)).not.toBeNull();
    expect(hit(rl, "1.2.3.4", "Mozilla/5.0", 0, limits)).toBeNull();
  });
  it("never holds more addresses than the cap", () => {
    const rl = newRateLimiter();
    for (let i = 0; i < 1000; i++) hit(rl, `10.0.${i >> 8}.${i & 255}`, null, i, limits);
    expect(rl.windows.size).toBeLessThanOrEqual(limits.maxIps);
  });
  it("frees ended windows first when full", () => {
    const rl = newRateLimiter();
    for (let i = 0; i < 5; i++) hit(rl, `10.0.0.${i}`, null, 0, limits);
    hit(rl, "10.0.0.99", null, 60_000, limits);
    expect([...rl.windows.keys()]).toEqual(["10.0.0.99"]);
  });
  it("keeps the real limits sane", () => {
    expect(RATE_LIMITS.meta).toBeLessThan(RATE_LIMITS.perIp);
    expect(RATE_LIMITS.windowMs).toBe(60_000);
  });
});

describe("map budget", () => {
  it("is shared by every visitor and resets each window", async () => {
    const { isMapPath, mapHit } = await import("@/lib/rate-limit");
    const rl = newRateLimiter();
    const small = { ...limits, map: 2 };
    expect(isMapPath("/map")).toBe(true);
    expect(isMapPath("/mapping")).toBe(false);
    expect(mapHit(rl, 0, small)).toBeNull();
    expect(mapHit(rl, 1, small)).toBeNull();
    expect(mapHit(rl, 2, small)).toBeGreaterThanOrEqual(1);
    expect(mapHit(rl, small.windowMs + 5, small)).toBeNull();
  });
  it("has a smaller share for genre-filtered maps", async () => {
    const { mapHit } = await import("@/lib/rate-limit");
    const rl = newRateLimiter();
    const small = { ...limits, map: 3, mapFiltered: 1 };
    expect(mapHit(rl, 0, small, true)).toBeNull();
    expect(mapHit(rl, 1, small, true)).toBeGreaterThanOrEqual(1);
    expect(mapHit(rl, 2, small)).toBeNull();
    expect(mapHit(rl, 3, small)).toBeNull();
    expect(mapHit(rl, 4, small)).toBeGreaterThanOrEqual(1);
  });
  it("is much smaller than the per-address limit", () => {
    expect(RATE_LIMITS.mapFiltered).toBeLessThan(RATE_LIMITS.map);
    expect(RATE_LIMITS.map).toBeLessThan(RATE_LIMITS.perIp);
  });
});

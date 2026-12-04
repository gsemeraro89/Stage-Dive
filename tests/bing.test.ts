// Daily Bing URL submission (src/lib/bing.ts): strongest first, never more than the quota, a page again only after it changes.
import { describe, expect, it } from "vitest";
import { BING_DAILY_TARGET, dailyQuotaOf, pickForBing, sentFromRuns } from "../src/lib/bing";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const ranked = Array.from({ length: 250 }, (_, i) => ({ path: `/p${i}`, lastModified: d("2026-11-20") }));

describe("Bing submission", () => {
  it("sends the strongest pages not sent yet, at most 100 and at most the quota", () => {
    expect(pickForBing(ranked, new Map(), 500)).toHaveLength(BING_DAILY_TARGET);
    expect(pickForBing(ranked, new Map(), 500)[0].path).toBe("/p0");
    expect(pickForBing(ranked, new Map(), 17)).toHaveLength(17);
    expect(pickForBing(ranked, new Map(), 0)).toEqual([]);
  });
  it("skips pages already sent unless they changed since", () => {
    const sent = sentFromRuns([
      { startedAt: d("2026-12-01"), summary: { urls: ["/p0", "/p1"] } },
      { startedAt: d("2026-11-10"), summary: { urls: ["/p2"] } },
      { startedAt: d("2026-11-05"), summary: null },
    ]);
    expect(sent.get("/p0")).toEqual(d("2026-12-01"));
    const pick = pickForBing(ranked, sent, 3).map((e) => e.path);
    expect(pick).toEqual(["/p2", "/p3", "/p4"]);
  });
  it("keeps the latest send of a page", () => {
    const sent = sentFromRuns([
      { startedAt: d("2026-11-01"), summary: { urls: ["/a"] } },
      { startedAt: d("2026-12-01"), summary: { urls: ["/a"] } },
    ]);
    expect(sent.get("/a")).toEqual(d("2026-12-01"));
  });
  it("reads the daily quota from Bing's answer", () => {
    expect(dailyQuotaOf({ d: { __type: "UrlSubmissionQuota", DailyQuota: 83, MonthlyQuota: 2783 } })).toBe(83);
    expect(dailyQuotaOf({ d: null })).toBeNull();
    expect(dailyQuotaOf(null)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { deepHealth, timed } from "../src/lib/health";

describe("deep health check", () => {
  it("passes when every check returns data in time", async () => {
    const r = await deepHealth({ home: async () => ({}), concert: async () => ({ slug: "a" }) });
    expect(r.ok).toBe(true);
    expect(r.checks.map((c) => c.name)).toEqual(["home", "concert"]);
  });
  it("fails when a check throws", async () => {
    const r = await deepHealth({ home: async () => ({}), concert: async () => { throw new Error("db down"); } });
    expect(r.ok).toBe(false);
    expect(r.checks[1]).toMatchObject({ ok: false, error: "db down" });
  });
  it("fails when a check returns no data", async () => {
    expect((await timed("concert", async () => null)).ok).toBe(false);
  });
  it("fails when a check is too slow", async () => {
    const r = await timed("home", () => new Promise((res) => setTimeout(() => res({}), 200)), 50);
    expect(r).toMatchObject({ ok: false, error: "slower than 50 ms" });
  });
});

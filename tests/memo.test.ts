// The in-memory page cache stays small on the 512 MB server: least recently used entries go first.
import { beforeEach, describe, expect, it } from "vitest";
import { cacheSize, clearCache, recall, remember } from "../src/lib/memo";

beforeEach(() => clearCache());

describe("page cache", () => {
  it("keeps at most the cap, dropping the least recently used", async () => {
    const now = 1000;
    remember("a", Promise.resolve(1), now, 60_000, 2);
    remember("b", Promise.resolve(2), now, 60_000, 2);
    expect(await recall("a", now)).toBe(1); // "a" is now the most recently used
    remember("c", Promise.resolve(3), now, 60_000, 2);
    expect(cacheSize()).toBe(2);
    expect(recall("b", now)).toBeUndefined();
    expect(await recall("a", now)).toBe(1);
    expect(await recall("c", now)).toBe(3);
  });
  it("forgets expired entries", () => {
    remember("a", Promise.resolve(1), 0, 10, 5);
    expect(recall("a", 5)).toBeDefined();
    expect(recall("a", 10)).toBeUndefined();
  });
});

describe("oneAtATime", () => {
  it("runs heavy builds one after another, not together", async () => {
    const { oneAtATime } = await import("@/lib/memo");
    let running = 0;
    let most = 0;
    const build = oneAtATime(async (n: number) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return n * 2;
    });
    const results = await Promise.all([build(1), build(2), build(3)]);
    expect(results).toEqual([2, 4, 6]);
    expect(most).toBe(1);
  });

  it("keeps going after a build fails", async () => {
    const { oneAtATime } = await import("@/lib/memo");
    const build = oneAtATime(async (fail: boolean) => {
      if (fail) throw new Error("boom");
      return "ok";
    });
    await expect(build(true)).rejects.toThrow("boom");
    await expect(build(false)).resolves.toBe("ok");
  });

  it("runs a waiting build anyway after the longest wait", async () => {
    const { oneAtATime } = await import("@/lib/memo");
    let release!: () => void;
    const build = oneAtATime(async (slow: boolean) => {
      if (slow) await new Promise<void>((r) => (release = r));
      return slow ? "slow" : "fast";
    }, 20);
    const slow = build(true);
    await expect(build(false)).resolves.toBe("fast");
    release();
    await expect(slow).resolves.toBe("slow");
  });
});

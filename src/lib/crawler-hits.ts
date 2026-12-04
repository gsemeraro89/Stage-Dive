// Crawler visits, written to crawler_hits in batches (owner, 24 Nov 2026). src/proxy.ts calls
// countCrawlerHit() for each crawler request: the hit is counted in memory only, and the counts are
// written at most once every 5 minutes, one upsert for all (day, bot) rows, and only when there is
// something to write. Neon is billed by compute time, so no write per request. Never blocks or slows
// a response; database errors are swallowed (the counts of that batch are lost, nothing else).
// Counts not yet written are lost when the server restarts (at most 5 minutes' worth).
import { Prisma } from "../generated/prisma/client";
import { addHit, flushDue, msUntilFlush, newHitCounter, takeBatch, takeBuckets, type HitCounter, type PendingBucket, type PendingHit } from "./crawlers";

// One counter per server process (kept on globalThis so dev reloads do not reset it).
const g = globalThis as unknown as {
  sdCrawlerHits?: { counter: HitCounter; timer: ReturnType<typeof setTimeout> | null; writing: boolean; prunedAt?: number };
};
const state = (g.sdCrawlerHits ??= { counter: newHitCounter(), timer: null, writing: false });
// A counter kept from before the 15-minute slots existed (dev reload) gets its map.
state.counter.buckets ??= new Map();

/** 15-minute rows are kept this long (owner's audit, 4 Dec 2026: read by the daily review). */
export const BUCKET_KEEP_DAYS = 30;
/** Old 15-minute rows are deleted at most this often. */
const PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;

/** One statement for the 15-minute rows: adds the hits. */
export function bucketSql(rows: PendingBucket[]): Prisma.Sql {
  const values = rows.map((r) => Prisma.sql`(${r.bucket}::timestamp, ${r.bot}, ${r.hits})`);
  return Prisma.sql`
    INSERT INTO crawler_hits_15m (bucket, bot, hits) VALUES ${Prisma.join(values)}
    ON CONFLICT (bucket, bot) DO UPDATE SET hits = crawler_hits_15m.hits + EXCLUDED.hits`;
}

/** One statement for the whole batch: adds the hits, adds the page-type counts key by key, keeps the newest path. */
export function upsertSql(rows: PendingHit[]): Prisma.Sql {
  const values = rows.map(
    (r) => Prisma.sql`(${r.day}::date, ${r.bot}, ${r.hits}, ${JSON.stringify(r.kinds)}::jsonb, ${r.lastPath}, ${r.lastAt})`,
  );
  return Prisma.sql`
    INSERT INTO crawler_hits (day, bot, hits, kinds, last_path, last_at) VALUES ${Prisma.join(values)}
    ON CONFLICT (day, bot) DO UPDATE SET
      hits = crawler_hits.hits + EXCLUDED.hits,
      kinds = (
        SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb)
        FROM (
          SELECT k, SUM(v) AS n
          FROM (
            SELECT key AS k, value::int AS v FROM jsonb_each_text(crawler_hits.kinds)
            UNION ALL
            SELECT key AS k, value::int AS v FROM jsonb_each_text(EXCLUDED.kinds)
          ) AS both_kinds
          GROUP BY k
        ) AS summed
      ),
      last_path = CASE WHEN EXCLUDED.last_at >= crawler_hits.last_at THEN EXCLUDED.last_path ELSE crawler_hits.last_path END,
      last_at = GREATEST(crawler_hits.last_at, EXCLUDED.last_at)`;
}

/** Writes everything counted so far, in one statement. Errors are swallowed. */
export async function flushCrawlerHits(now = Date.now()): Promise<void> {
  if (state.writing || state.counter.pending.size === 0) return;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  const buckets = takeBuckets(state.counter);
  const rows = takeBatch(state.counter, now);
  state.writing = true;
  try {
    // Loaded only when there is something to write, so the proxy stays light.
    const { getDb } = await import("./db");
    const db = getDb();
    await db.$executeRaw(upsertSql(rows));
    if (buckets.length) await db.$executeRaw(bucketSql(buckets));
    if (now - (state.prunedAt ?? 0) >= PRUNE_EVERY_MS) {
      state.prunedAt = now;
      await db.$executeRaw`DELETE FROM crawler_hits_15m WHERE bucket < now() - make_interval(days => ${BUCKET_KEEP_DAYS})`;
    }
  } catch (error) {
    console.warn(`crawler_hits: ${rows.length} rows not written:`, error instanceof Error ? error.message : error);
  } finally {
    state.writing = false;
  }
}

/** Waits until the next write is allowed, then writes. One timer at a time; it never keeps the process alive. */
function scheduleFlush(now: number) {
  if (state.timer) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    void flushCrawlerHits().catch(() => {});
  }, msUntilFlush(state.counter, now) + 1000);
  state.timer.unref?.();
}

/**
 * Counts one crawler hit in memory. Returns the write when one is due (the proxy hands it to
 * waitUntil, after the response); otherwise null, and a timer writes when the interval has passed.
 */
export function countCrawlerHit(bot: string, pathname: string, now = new Date()): Promise<void> | null {
  try {
    addHit(state.counter, bot, pathname, now);
    const t = now.getTime();
    if (flushDue(state.counter, t) && !state.writing) return flushCrawlerHits(t).catch(() => {});
    scheduleFlush(t);
  } catch {
    // counting must never break a page
  }
  return null;
}

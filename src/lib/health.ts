// The deep health check behind /api/health?deep=1 (owner's audit, 4 Dec 2026): builds the data of the
// home page and of one concert page, as a visitor would get them, and fails when either breaks or takes
// longer than DEEP_TIMEOUT_MS. UptimeRobot calls it every few minutes and sends a phone alert on failure.
// Pure and tested (tests/health.test.ts); the route wires in the real loaders.

export const DEEP_TIMEOUT_MS = 3000;

export type CheckResult = { name: string; ok: boolean; ms: number; error?: string };

/** Runs one check with a time limit. Never throws. */
export async function timed(name: string, run: () => Promise<unknown>, timeoutMs = DEEP_TIMEOUT_MS): Promise<CheckResult> {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`slower than ${timeoutMs} ms`)), timeoutMs);
    });
    const value = await Promise.race([run(), timeout]);
    if (value === null || value === undefined) throw new Error("no data");
    return { name, ok: true, ms: Date.now() - start };
  } catch (error) {
    return { name, ok: false, ms: Date.now() - start, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Runs the checks side by side. ok only when all pass. */
export async function deepHealth(checks: Record<string, () => Promise<unknown>>, timeoutMs = DEEP_TIMEOUT_MS) {
  const results = await Promise.all(Object.entries(checks).map(([name, run]) => timed(name, run, timeoutMs)));
  return { ok: results.every((r) => r.ok), checks: results };
}

/**
 * The per-person minute budget of compiler runs for app code: a build (an app_code_* tool, a
 * definition save whose code pin went stale) and the trial check before a data-model save
 * (POST /:id/code/check-model) each start TypeScript in the pool every organisation shares
 * (STUDIO_APP_CODE_BUILD_CONCURRENCY), so one person cannot keep that pool busy.
 *
 *   STUDIO_APP_CODE_BUILDS_PER_MINUTE   default 30, 0 = no limit; per signed-in person
 *
 *   codeBuildBudget          route middleware: a 429 with Retry-After past the budget
 *   buildRefusal(userId)     the same bucket for work without a request: a sentence, or null
 *
 * Built on first use, so a test can set the env before it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const BUILDS_ENV = 'STUDIO_APP_CODE_BUILDS_PER_MINUTE';
export const BUILDS_DEFAULT = 30;
const NAME = 'studio-app-code-build';

type Middleware = (req: unknown, res: unknown, next: (err?: unknown) => void) => unknown;
type Limiter = Middleware & {
    take?: (key: string, cost?: number) => Promise<{ ok: true } | { ok: false; retryAfterSecs: number }>;
    max: number;
};
type SpendLimiter = (opts: { env: string; fallback: number; name: string }) => Limiter;

let limiter: Limiter | null = null;

function codeBuildLimiter(): Limiter {
    if (!limiter) {
        const { spendLimiter } = nodeRequire('../../utils/perUserRateLimit.js') as { spendLimiter: SpendLimiter };
        // Keyed by the signed-in person (the limiter's default key), the key buildRefusal takes.
        limiter = spendLimiter({ env: BUILDS_ENV, fallback: BUILDS_DEFAULT, name: NAME });
    }
    return limiter;
}

/** Route middleware: one compiler run from the person's budget. */
export function codeBuildBudget(req: unknown, res: unknown, next: (err?: unknown) => void): unknown {
    return codeBuildLimiter()(req, res, next);
}
// The name a route test reads off the chain (testUtils/routeHarness limitersOn).
codeBuildBudget.limiterName = NAME;

/** Charge one build to `userId`: null when it may run, else a sentence that says when it can. */
export async function buildRefusal(userId: string | null | undefined): Promise<string | null> {
    if (!userId) return null;
    const l = codeBuildLimiter();
    if (l.max === 0 || !l.take) return null;
    const out = await l.take(userId);
    if (out.ok) return null;
    return `The code was not built: one person may start ${l.max} builds a minute (${BUILDS_ENV}). Build it again with app_code_build in about ${out.retryAfterSecs} s.`;
}

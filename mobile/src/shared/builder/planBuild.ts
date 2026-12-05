/**
 * Which plan the builder is working through right now. The rules are the
 * web's own (generated copy in ./mirror, Builder/chat/planBuild.ts), pinned by
 * planBuild.lockstep.test.ts.
 *
 * After "Build this plan" every follow-up ("continue", "fix X", an answer to a
 * question) belongs to that plan until it is built; the server owns the
 * lifecycle (review, building, paused, built).
 */

import type { ReviewPlanLike } from './mirror/planBuild';

export * from './mirror/planBuild';

/** A plan waiting for the person: under review, or paused. The web opens its review then. */
export function awaitsReview(plan: ReviewPlanLike | null | undefined): boolean {
    return !!plan?.id && ['review', 'paused'].includes(plan.status || '');
}

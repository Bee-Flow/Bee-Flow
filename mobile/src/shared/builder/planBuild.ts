/**
 * Which plan the builder is working through right now — a port of the web's
 * Builder/chat/planBuild.ts, pinned by planBuild.lockstep.test.ts.
 *
 * After "Build this plan" every follow-up ("continue", "fix X", an answer to a
 * question) belongs to that plan until it is built; the server owns the
 * lifecycle (review, building, paused, built).
 */

export interface ReviewPlanLike {
    id?: string | null;
    version?: number | string | null;
    status?: string | null;
    pauseAfterStep?: boolean | null;
}

export function isPlanStatusInProgress(status: string | null | undefined): boolean {
    return status === 'building' || status === 'paused';
}

export function isPlanInProgress(plan: ReviewPlanLike | null | undefined): boolean {
    return !!plan?.id && isPlanStatusInProgress(plan.status);
}

/** The id to send as `approvedPlanId` with a follow-up message, or null. */
export function inProgressPlanId(plan: ReviewPlanLike | null | undefined): string | null {
    return isPlanInProgress(plan) ? (plan?.id ?? null) : null;
}

/**
 * The plan a message sent now belongs to, or null for a fresh turn: a
 * follow-up during an open build continues it, and so does the answer to a
 * question the build itself asked.
 */
export function followUpPlanId({ plan, questionsPlanId = null, answering = false }: {
    plan: ReviewPlanLike | null | undefined;
    questionsPlanId?: string | null;
    answering?: boolean;
}): string | null {
    if (isPlanInProgress(plan)) return plan?.id ?? null;
    if (answering && plan?.id && questionsPlanId === plan.id && plan.status !== 'built') return plan.id;
    return null;
}

/** A plan waiting for the person: under review, or paused. The web opens its review then. */
export function awaitsReview(plan: ReviewPlanLike | null | undefined): boolean {
    return !!plan?.id && ['review', 'paused'].includes(plan.status || '');
}

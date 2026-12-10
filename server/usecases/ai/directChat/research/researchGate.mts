/**
 * Who may start an Investigate turn, and how many at once.
 *
 *   assertResearchAllowed   the `swarm` beta must be on for the person: a 403 `research_not_enabled` with a
 *                           translated sentence otherwise, before anything of the turn runs
 *   acquireResearchSlot     at most RESEARCH_CONCURRENT_PER_USER runs per person on this replica (0 = no limit)
 *   openResearch            the slot, or the `research_busy` error on the open stream; then the run on the turn
 */

import { createRequire } from 'node:module';
import { researchLimits, type ResearchLimits } from './researchLimits.mts';
import { createResearchRun, type ResearchTurn } from './researchRun.mts';

const nodeRequire = createRequire(import.meta.url);

type Translate = (locale: string, key: string) => Promise<string>;
interface LocaleReq { acceptsLanguages(): string[] }

export interface GateDeps {
    hasBeta: (userId: string, session: unknown) => Promise<boolean>;
    translate: Translate;
    locale: (req: unknown, userId: string) => Promise<string>;
}

function defaultDeps(): GateDeps {
    const { userHasBetaFeature } = nodeRequire('../../../../core/entitlements/betaFeatures') as { userHasBetaFeature: (u: string, f: string, s: unknown) => Promise<boolean> };
    const { translate } = nodeRequire('../../../../i18n/translate') as { translate: Translate };
    const { personLocale } = nodeRequire('../../../../i18n/personLocale.mts') as { personLocale: (r: LocaleReq | null, u: string) => Promise<string> };
    return {
        hasBeta: (userId, session) => userHasBetaFeature(userId, 'swarm', session),
        translate,
        locale: (req, userId) => personLocale(req as LocaleReq | null, userId),
    };
}

/** A sentence from the chat_research namespace, in the person's language. */
export async function researchText(req: unknown, userId: string, key: string, deps: GateDeps = defaultDeps()): Promise<string> {
    return deps.translate(await deps.locale(req, userId), `chat_research.${key}`);
}

/** The beta gate: throws a 403 HttpError when Investigate is not switched on for the person. */
export async function assertResearchAllowed(req: { session?: unknown } | null | undefined, userId: string, deps: GateDeps = defaultDeps()): Promise<void> {
    const allowed = await deps.hasBeta(userId, req?.session ?? null).catch(() => false);
    if (allowed) return;
    const { HttpError } = nodeRequire('../../../../core/http/errors') as { HttpError: new (s: number, c: string, m: string) => Error };
    throw new HttpError(403, 'research_not_enabled', await researchText(req, userId, 'not_enabled', deps));
}

const running = new Map<string, number>();

/** A slot for one run, or null when the person already has `max` running here. The release is idempotent. */
export function acquireResearchSlot(userId: string, max: number): (() => void) | null {
    const now = running.get(userId) ?? 0;
    if (max > 0 && now >= max) return null;
    running.set(userId, now + 1);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const left = (running.get(userId) ?? 1) - 1;
        if (left > 0) running.set(userId, left);
        else running.delete(userId);
    };
}

/** Runs this person has open on this replica (tests). */
export function runningFor(userId: string): number {
    return running.get(userId) ?? 0;
}

/**
 * Take a slot and put the run on the turn. Returns false after it ended the response with `research_busy`;
 * nothing of the turn has run then (no conversation, no gate, no model call).
 */
export async function openResearch(turn: ResearchTurn, limits: ResearchLimits = researchLimits(), deps?: GateDeps): Promise<boolean> {
    const release = acquireResearchSlot(turn.userId, limits.concurrentPerUser);
    if (!release) {
        const error = await researchText(turn.req, turn.userId, 'busy', deps);
        turn.send('error', { error, code: 'research_busy', errorType: 'transient' });
        try { if (!turn.res.writableEnded) turn.res.end(); } catch { /* already gone */ }
        return false;
    }
    turn.research = createResearchRun(turn, limits, release);
    return true;
}

/**
 * Who may start an Investigate turn, and how many at once.
 *
 *   assertResearchAllowed   the `swarm` beta must be on for the person: a 403 `research_not_enabled` with a
 *                           translated sentence otherwise, before anything of the turn runs
 *   acquireResearchSlot     at most concurrentPerUser runs per person on this replica (0 = no limit; the
 *                           organisation's value, at most RESEARCH_CONCURRENT_PER_USER)
 *   acquireAppResearchSlot  at most concurrentPerApp runs per App Studio app on this replica (0 = no
 *                           limit): its own count, so an app used by many people never takes its owner's chat slots
 *   openResearch            the limits of the turn's organisation (researchOrgLimits.mts), the slot, or the
 *                           `research_busy` error on the open stream; then the run on the turn
 */

import { createRequire } from 'node:module';
import type { ResearchLimits } from './researchLimits.mts';
import { researchLimitsFor } from './researchOrgLimits.mts';
import { createResearchRun, type ResearchTurn } from './researchRun.mts';

const nodeRequire = createRequire(import.meta.url);

type Translate = (locale: string, key: string) => Promise<string>;
interface LocaleReq { acceptsLanguages(): string[] }

export interface GateDeps {
    hasBeta: (userId: string, session: unknown) => Promise<boolean>;
    translate: Translate;
    locale: (req: unknown, userId: string) => Promise<string>;
    /** The limits of an organisation's turn; default researchLimitsFor (a test seam). */
    limitsFor?: (orgId: string | null) => Promise<ResearchLimits>;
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
const runningApps = new Map<string, number>();

/** A slot in `counts` for `key`, or null when `max` are taken. The release is idempotent. */
function acquire(counts: Map<string, number>, key: string, max: number): (() => void) | null {
    const now = counts.get(key) ?? 0;
    if (max > 0 && now >= max) return null;
    counts.set(key, now + 1);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const left = (counts.get(key) ?? 1) - 1;
        if (left > 0) counts.set(key, left);
        else counts.delete(key);
    };
}

/** A slot for one run, or null when the person already has `max` running here. The release is idempotent. */
export function acquireResearchSlot(userId: string, max: number): (() => void) | null {
    return acquire(running, userId, max);
}

/** A slot for one run of an App Studio app, or null when the app already has `max` running here. */
export function acquireAppResearchSlot(appId: string, max: number): (() => void) | null {
    return acquire(runningApps, appId, max);
}

/** Runs this person has open on this replica (tests). */
export function runningFor(userId: string): number {
    return running.get(userId) ?? 0;
}

/** Runs this app has open on this replica (tests). */
export function runningForApp(appId: string): number {
    return runningApps.get(appId) ?? 0;
}

/** The organisation a turn runs in: the one its tiers come from (set by the turn's setup), else its own. */
function turnOrgId(turn: ResearchTurn): string | null {
    for (const v of [turn.userOrgForTiers, turn.userOrgId]) if (typeof v === 'string' && v) return v;
    return null;
}

/**
 * Take a slot and put the run on the turn. Returns false after it ended the response with `research_busy`;
 * nothing of the turn has run then (no conversation, no gate, no model call). Without `given` limits the run gets
 * those of the turn's organisation.
 */
export async function openResearch(turn: ResearchTurn, given?: ResearchLimits, deps?: GateDeps): Promise<boolean> {
    const limits = given ?? await (deps?.limitsFor ?? researchLimitsFor)(turnOrgId(turn));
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

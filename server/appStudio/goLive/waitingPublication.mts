/**
 * The publication that waits for its check (./gate.mts, answer 202 golive.pending), as a person can
 * follow it: while the round runs, and how it ended. A publication that the round refused (a red
 * test) or that its own second check refused (a stale code build) says why, so the person who closed
 * the dialog still hears of it.
 *
 *   set(appId, resume, asked) the newest publication that waits; replaces an older one
 *   take(appId)               the publication, once (the round's end runs it): its continuation, and
 *                             `settle(end)` for how it ended (published, or refused with the sentence
 *                             why), bound to the publication taken, never to a newer one
 *   endIfStopped(appId)       ends a publication that waits while no check runs for it (a round that
 *                             starts runs this first, so it never publishes an abandoned request)
 *   status(appId)             what the editor shows: waiting, or the end (kept KEEP_MS after it)
 *   resumeAndSettle           runs a taken publication and settles the end it answered
 *
 * The ends are sentences as a key with values (./say.mts, namespace studio_golive). The book lives
 * in the database (studio_app_golive_waiting), so it holds across server processes and a restart:
 * see makeWaitingBook.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { englishOf, msg } from './say.mts';
import type { Msg } from './say.mts';
import type { Taken, WaitingPublicationStore, WaitingRow } from '../../stores/studioApp/waitingPublications.mts';

const nodeRequire = createRequire(import.meta.url);

export type WaitingState = 'waiting' | 'published' | 'refused';

export type WaitingEnd = { state: Exclude<WaitingState, 'waiting'>; msg: Msg; publishedVersion?: number | null };

export type WaitingStatus = {
    state: WaitingState;
    /** When the publication was told to wait. */
    since: string;
    /** When it ended; null while it waits. */
    endedAt: string | null;
    msg: Msg;
    /** The same sentence in English (the tools, the logs). */
    text: string;
    publishedVersion?: number | null;
};

/** How long the end of a waiting publication stays readable (an editor polls every few seconds); then its row goes. */
export const KEEP_MS = 30 * 60 * 1000;

/** How long a publication may wait with no check running for it before it reads as interrupted. */
export const QUIET_MS = 60 * 1000;

/**
 * How long a publication may wait unread before any later write ends it as interrupted, whether a
 * check runs or not: longer than a full round can run (two budgets of 15 minutes), short enough that
 * the request of who asked does not stay for good.
 */
export const FORGET_MS = 24 * 60 * 60 * 1000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isMsg = (v: unknown): v is Msg => isObj(v) && typeof v.key === 'string';

/** The end of a round that did not go green: no publication follows. */
export function endOfRound(verdict: string): WaitingEnd {
    const failed = verdict === 'failed' || verdict === 'error';
    return { state: 'refused', msg: msg(failed ? 'studio_golive.waiting_tests_failed' : 'studio_golive.waiting_round_broken') };
}

/** The code build refusals of ../code/publishGate.mts, as the check's own sentence of that build. */
const BUILD_REFUSAL: Readonly<Record<string, string>> = Object.freeze({
    'code.build_stale': 'studio_golive.build_stale', 'code.build_failed': 'studio_golive.build_red', 'code.not_built': 'studio_golive.build_missing',
});

/**
 * Why publishing again refused, as a sentence: the check's own sentence, the sentence a refusal
 * carries as a key (`msgs`, the code build), the check's sentence of a code build refusal that
 * carries only its code, or null when the refusal says nothing a person can read.
 */
function reasonOf(body: Obj | null): Msg | null {
    if (!body) return null;
    const view = isObj(body.goLive) ? body.goLive : null;
    if (view && isMsg(view.sentenceMsg)) return view.sentenceMsg;
    const first = Array.isArray(body.msgs) ? body.msgs.find(isMsg) : undefined;
    if (first) return first;
    const code = typeof body.code === 'string' ? body.code : '';
    return Object.hasOwn(BUILD_REFUSAL, code) ? msg(BUILD_REFUSAL[code]) : null;
}

/** A refusal without a sentence of its own, by what it was: the app gone, the draft not valid, or anything else. */
function plainRefusal(out: unknown, body: Obj | null): Msg {
    if (body?.code === 'app_not_found' || (isObj(out) && out.status === 404)) return msg('studio_golive.waiting_app_gone');
    if (isObj(out) && out.status === 422) return msg('studio_golive.waiting_refused_invalid');
    return msg('studio_golive.waiting_refused_plain');
}

/**
 * The end of a continuation, from what publishing again answered: published, refused with the
 * sentence of the refusal, or null when it was told to wait once more (the draft changed and a new
 * round runs: the publication is still waiting).
 */
export function endOfResume(out: unknown): WaitingEnd | null {
    if (isObj(out) && out.ok === true) {
        const version = typeof out.publishedVersion === 'number' ? out.publishedVersion : null;
        return { state: 'published', msg: msg('studio_golive.waiting_published'), publishedVersion: version };
    }
    const body = isObj(out) && isObj(out.body) ? out.body : null;
    if (body?.code === 'golive.pending') return null;
    if (body?.code === 'golive.interrupted') return { state: 'refused', msg: msg('studio_golive.waiting_interrupted') };
    const reason = reasonOf(body);
    return { state: 'refused', msg: reason ? msg('studio_golive.waiting_refused', { reason }) : plainRefusal(out, body) };
}

type Resume = () => Promise<unknown>;

/** A waiting publication one process took: publish it again, then say how it ended (once). */
export type TakenPublication = { resume: Resume; settle(end: WaitingEnd): Promise<void> | void };

/** The publication that waits for the round of its app, as ./gate.mts uses it (see its header). */
export type WaitingPort = {
    set(appId: string, resume: Resume, asked?: Asked): Promise<void> | void;
    take(appId: string): Promise<TakenPublication | null> | TakenPublication | null;
    /** Ends the publication that waits while no check runs for it any more (before a round starts). */
    endIfStopped?(appId: string): Promise<void> | void;
};

export type WaitingBook = {
    /** A publication was told to wait; `asked` is who asked and what, so any process can publish it again. */
    set(appId: string, resume: Resume, asked?: Asked): Promise<void>;
    take(appId: string): Promise<TakenPublication | null>;
    endIfStopped(appId: string): Promise<void>;
    status(appId: string): Promise<WaitingStatus | null>;
};

/** Who asked for the publication, and the request itself (the publish body, plain data). */
export type Asked = { by: string | null; request: Obj | null };

/** Publishes the request of `userId` again (routes/studioApps/publish.js registers it). */
export type Resumer = (appId: string, userId: string, request: Obj) => Promise<unknown>;

/** What a continuation answers when no process can publish the request again: the check stopped. */
const INTERRUPTED = Object.freeze({ ok: false, body: Object.freeze({ code: 'golive.interrupted' }) });

export type BookDeps = {
    store: () => Pick<WaitingPublicationStore, 'put' | 'take' | 'settle' | 'read' | 'purge'>;
    now?: () => number;
    /** Whether a check of the app runs now, in any process (the job row of the round). */
    roundRunning?: (appId: string) => Promise<boolean>;
    /** How to publish a request again that another process took in (null: none here). */
    resumeOf?: () => Resumer | null;
    newTicket?: () => string;
};

/**
 * The waiting publications, one per app, kept in the database (stores/studioApp/waitingPublications.mts)
 * so every server process reads the same: the process that runs the check writes how it ended, and a
 * poll that another process answers reads it. The continuation the publish route handed over stays in
 * the process that holds it; a process that takes a publication it does not hold publishes the stored
 * request again (`resumeOf`). A publication that waits while no check runs for it any more (the server
 * that ran it stopped) ends as interrupted once it has been quiet for QUIET_MS, with the sentence that
 * says to publish again.
 */
export function makeWaitingBook(deps: BookDeps): WaitingBook {
    const now = deps.now ?? Date.now;
    const at = (): string => new Date(now()).toISOString();
    const roundRunning = deps.roundRunning ?? (async () => false);
    const newTicket = deps.newTicket ?? (() => `glwt_${randomUUID()}`);
    // The continuation this process holds per app, with the ticket of its publication.
    const held = new Map<string, { ticket: string; resume: Resume }>();
    const ago = (ms: number): string => new Date(now() - ms).toISOString();
    const interrupted = () => ({ state: 'refused' as const, msg: msg('studio_golive.waiting_interrupted'), at: at() });
    const purge = () => deps.store().purge(ago(KEEP_MS), { quietBefore: ago(FORGET_MS), end: interrupted() });

    /** A continuation for a publication this process took but does not hold: the stored request, or the end "interrupted". */
    function continuationOf(appId: string, t: Taken): Resume {
        const resumer = deps.resumeOf?.() ?? null;
        const { createdBy, request } = t;
        if (resumer && createdBy && request) return () => resumer(appId, createdBy, request);
        return async () => INTERRUPTED;
    }

    /** A publication that waits while nothing runs for it any more ends as interrupted. */
    async function stopped(row: WaitingRow): Promise<WaitingRow> {
        if (row.state !== 'waiting' || now() - Date.parse(row.updatedAt) <= QUIET_MS) return row;
        if (await roundRunning(row.appId)) return row;
        await deps.store().settle(row.appId, row.ticket, interrupted());
        return (await deps.store().read(row.appId)) ?? row;
    }

    /** How the publication of `ticket` ended; one a newer publication replaced keeps waiting. */
    async function settleTicket(appId: string, ticket: string, end: WaitingEnd): Promise<void> {
        await deps.store().settle(appId, ticket, { ...end, at: at() });
        await purge();
    }

    return {
        set: async (appId, resume, asked) => {
            const ticket = newTicket();
            held.set(appId, { ticket, resume });
            await deps.store().put(appId, { ticket, createdBy: asked?.by ?? null, request: asked?.request ?? null, at: at() });
            await purge();
        },
        take: async (appId) => {
            const t = await deps.store().take(appId, at());
            const mine = held.get(appId);
            held.delete(appId);
            if (!t) return null;
            const resume = mine?.ticket === t.ticket ? mine.resume : continuationOf(appId, t);
            // Its end is bound to this ticket: a later publication of the same app is never ended by it.
            return { resume, settle: (end) => settleTicket(appId, t.ticket, end) };
        },
        endIfStopped: async (appId) => {
            const row = await deps.store().read(appId);
            if (row) await stopped(row);
        },
        status: async (appId) => {
            const stored = await deps.store().read(appId);
            if (!stored) return null;
            const row = await stopped(stored);
            if (row.endedAt !== null && now() - Date.parse(row.endedAt) > KEEP_MS) return null;
            const m = row.state === 'waiting' ? msg('studio_golive.waiting_running') : (row.msg as Msg | null) ?? msg('studio_golive.waiting_refused_plain');
            return {
                state: row.state, since: row.since, endedAt: row.endedAt, msg: m, text: englishOf(m),
                ...(row.state === 'published' ? { publishedVersion: row.publishedVersion } : {}),
            };
        },
    };
}

/**
 * Runs the waiting publication that was taken and keeps how it ended: published, refused (and why),
 * or waiting again. Never throws (a caller may not wait for it): an end that cannot be written is logged.
 */
export async function resumeAndSettle(appId: string, taken: TakenPublication): Promise<void> {
    let end: WaitingEnd | null;
    try {
        end = endOfResume(await taken.resume());
    } catch {
        end = endOfResume(null);
    }
    if (!end) return;
    try {
        await taken.settle(end);
    } catch (e) {
        (nodeRequire('../../telemetry/log') as { warn(m: string): void }).warn(`[golive] the end of the waiting publication of app ${appId} could not be kept: ${(e as Error)?.message}`);
    }
}

let resumer: Resumer | null = null;

/** How this server publishes a stored request again (routes/studioApps/publish.js sets it when it loads). */
export function resumeWaitingWith(fn: Resumer | null): void {
    resumer = fn;
}

/** How this server publishes a stored request again, or null before publish.js loaded. */
export function waitingResumer(): Resumer | null {
    return resumer;
}

/** The waiting publications on the server's database, one per app, with how each ended (./gate.mts defaults). */
export const processWaiting: WaitingBook = makeWaitingBook({
    store: () => (nodeRequire('../../stores/studioApp/waitingPublications.mts') as typeof import('../../stores/studioApp/waitingPublications.mts')).waitingPublicationStore(),
    roundRunning: async (appId) => (await (nodeRequire('./report.mts') as typeof import('./report.mts')).runningRound(appId)).running,
    resumeOf: waitingResumer,
});

/** The publication of the app that waits for its check, or how it ended (GET /:id/golive/waiting). */
export function waitingPublication(appId: string): Promise<WaitingStatus | null> {
    return processWaiting.status(appId);
}

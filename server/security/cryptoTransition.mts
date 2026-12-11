/**
 * The crypto transition window: the period in which this installation still accepts the older
 * forms next to the new ones (a request without the transport seal, a legacy password sign-in, a
 * value in an older envelope format, ...), so that every client and every stored value can move
 * over without anyone noticing.
 *
 *   start({ notices })         boot calls this (boot/startupCryptoTransition.js startCryptoTransition): it
 *                              records the start once, in the config store, and arms the notices
 *   startedAt()                when the window started on this installation, or null while unknown
 *   fallbackEndsAt()           when the older forms stop being accepted, or null when never
 *   isFallbackOpen(now)        the one question every fallback asks
 *   noteLegacyUse(kind, detail) counts one use of an older form
 *   counters()                 what was counted, across replicas
 *
 * CRYPTO_FALLBACK_DAYS (default 60) is the length of the window; 0 means it never closes. The
 * start is written once (`crypto_transition_started_at`) and never overwritten, so a restart, an
 * upgrade or a second replica reads the same date.
 *
 * While the start is unknown (before boot read it, or in a script that never calls start()) the
 * window counts as open: nothing is refused on a date nobody has read yet.
 *
 * Counting never throws and never waits: noteLegacyUse() adds to a counter in memory, and once
 * start() ran the counters are added to the stored ones at most once a minute
 * (`crypto_transition_counters`, an atomic add, so replicas do not overwrite each other).
 *
 * Notices go to the administrators of every organisation through compliance/adminNotices.js,
 * once each: when the window starts, 14 days before it ends and when it has ended. Their text is
 * fixed sentences, dates and totals only.
 *
 * The counter arithmetic is cryptoTransitionCounters.mts, the notices' moments and text
 * cryptoTransitionNotices.mts; this file holds the state, the stores and the timers.
 */

import { createRequire } from 'node:module';
import { envInt } from '../utils/envNumber.mts';
import { addInto, addPending, detailText, isLegacyKind, readSnapshot } from './cryptoTransitionCounters.mts';
import type { CounterSnapshot, LegacyDetail, LegacyKind, PendingCounts } from './cryptoTransitionCounters.mts';
import { noticeText, noticesDueAt } from './cryptoTransitionNotices.mts';
import { remainingRows, remainingSentence } from './conversionProgress.mts';
import type { NoticeKind } from './cryptoTransitionNotices.mts';

export { LEGACY_KINDS } from './cryptoTransitionCounters.mts';
export type { CounterSnapshot, KindCounter, LegacyDetail, LegacyKind } from './cryptoTransitionCounters.mts';
export type { NoticeKind } from './cryptoTransitionNotices.mts';

const nodeRequire = createRequire(import.meta.url);

export const STARTED_AT_KEY = 'crypto_transition_started_at';
export const COUNTERS_KEY = 'crypto_transition_counters';

interface ConfigPort {
    getConfigFresh: (key: string) => Promise<unknown>;
    mutateConfig: (key: string, mutator: (current: unknown) => unknown) => Promise<unknown>;
}
export interface NoticePort {
    notify: (orgId: string, notice: { category: string; title: string; message: string; link?: string | null }) => Promise<number>;
}
interface ClaimPort {
    markNotified: (orgId: string, subjectKind: string, subjectId: string, offsetKey: string) => Promise<boolean>;
}
interface OrgPort {
    getAllOrganizations: () => Promise<Array<{ id?: string | null }> | null | undefined>;
}
interface LogPort { warn: (...args: unknown[]) => void; info: (...args: unknown[]) => void }

export interface CryptoTransitionDeps {
    config: ConfigPort;
    notices: NoticePort;
    claims: ClaimPort;
    orgs: OrgPort;
    log: LogPort;
    /** The sentence on the rows conversion jobs still have to go through (./conversionProgress.mts). */
    remaining: () => Promise<string>;
}

const DAY_MS = 86_400_000;
const FLUSH_INTERVAL_MS = 60_000;
const NOTICE_INTERVAL_MS = 6 * 60 * 60_000;
let overrides: Partial<CryptoTransitionDeps> | null = null;
/** The stores behind this module, each loaded when first asked for; a test hands in its own. */
const d = {
    get config(): ConfigPort { return overrides?.config ?? (nodeRequire('../stores/configStore.js') as ConfigPort); },
    /** Passed in by boot (start({ notices })): the notifier lives in a feature, a layer above this one. */
    get notices(): NoticePort | null { return overrides?.notices ?? notifier; },
    get claims(): ClaimPort { return overrides?.claims ?? (nodeRequire('../stores/complianceStore.js') as ClaimPort); },
    get orgs(): OrgPort { return overrides?.orgs ?? (nodeRequire('../stores/userStore.js') as OrgPort); },
    get log(): LogPort { return overrides?.log ?? (nodeRequire('../telemetry/log.js') as LogPort); },
    get remaining(): () => Promise<string> { return overrides?.remaining ?? (async () => remainingSentence(await remainingRows(d.config))); },
};

let notifier: NoticePort | null = null;
let clock: () => number = Date.now;
let started = false;
let startedAtMs: number | null = null;
let startPromise: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let noticeTimer: ReturnType<typeof setInterval> | null = null;
let flushing: Promise<void> | null = null;
/** Counted since the last flush. */
let pending: PendingCounts = new Map();

/** The length of the window in days; 0 means the older forms stay accepted. */
export function fallbackDays(): number {
    return envInt('CRYPTO_FALLBACK_DAYS', 60, { min: 0 });
}

/** When the window started on this installation; null until start() has read (or written) it. */
export function startedAt(): Date | null {
    return startedAtMs === null ? null : new Date(startedAtMs);
}

/** When the older forms stop being accepted; null when never, or while the start is unknown. */
export function fallbackEndsAt(): Date | null {
    const days = fallbackDays();
    if (days === 0 || startedAtMs === null) return null;
    return new Date(startedAtMs + days * DAY_MS);
}

/** May an older form still be accepted at `now` (milliseconds)? */
export function isFallbackOpen(now: number = clock()): boolean {
    const end = fallbackEndsAt();
    return end === null || now < end.getTime();
}

function scheduleFlush(): void {
    if (!started || flushTimer) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        void flush();
    }, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
}

/**
 * Count one use of an older form. Never throws, never waits. `detail` says where: a route id with
 * the client and its version, a purpose, a key name. No personal data belongs in it.
 */
export function noteLegacyUse(kind: LegacyKind, detail?: LegacyDetail): void {
    try {
        if (!isLegacyKind(kind)) return;
        addPending(pending, kind, detailText(detail), 1);
        scheduleFlush();
    } catch {
        // Counting is never the reason a request fails.
    }
}

/**
 * Add what was counted in memory to the stored counters. Runs by itself at most once a minute
 * once start() ran; a caller that is about to stop (or a test) may call it directly.
 */
export function flush(): Promise<void> {
    flushing ??= flushOnce().finally(() => {
        flushing = null;
        if (pending.size > 0) scheduleFlush();
    });
    return flushing;
}

async function flushOnce(): Promise<void> {
    if (pending.size === 0) return;
    const delta = pending;
    pending = new Map();
    try {
        // The mutator may run more than once: it reads `delta` and never changes it.
        await d.config.mutateConfig(COUNTERS_KEY, (current) => addInto(readSnapshot(current), delta));
    } catch (err) {
        // Put the counts back under whatever was counted meanwhile: the next flush carries both.
        const newer = pending;
        pending = delta;
        for (const [kind, byDetail] of newer) {
            for (const [detail, n] of byDetail) addPending(pending, kind, detail, n);
        }
        d.log.warn('[CryptoTransition] counters not stored, kept for the next flush:', (err as Error)?.message || err);
    }
}

/** The counters of every replica as stored, plus what this process has not flushed yet. */
export async function counters(): Promise<CounterSnapshot> {
    let stored: unknown = null;
    try {
        stored = await d.config.getConfigFresh(COUNTERS_KEY);
    } catch (err) {
        d.log.warn('[CryptoTransition] stored counters unreadable:', (err as Error)?.message || err);
    }
    return addInto(readSnapshot(stored), pending);
}

/** The notices that are due at `now`, in the order they are sent (cryptoTransitionNotices.mts). */
export function dueNotices(now: number = clock()): NoticeKind[] {
    if (startedAtMs === null) return [];
    return noticesDueAt(now, { startedAtMs, endsAtMs: fallbackEndsAt()?.getTime() ?? null, days: fallbackDays() });
}

async function organisationIds(): Promise<string[]> {
    // 'default' is where a single-organisation install keeps its people (compliance/adminNotices.js).
    const ids = new Set<string>(['default']);
    try {
        for (const org of (await d.orgs.getAllOrganizations()) ?? []) if (org?.id) ids.add(String(org.id));
    } catch (err) {
        d.log.warn('[CryptoTransition] could not list organisations:', (err as Error)?.message || err);
    }
    return [...ids];
}

/**
 * Send the notices that are due and were not sent yet. Each notice goes out once per organisation
 * and per window: the claim is a primary-key insert, so replicas do not send it twice.
 * @returns how many notifications were created
 */
export async function sendDueNotices(now: number = clock()): Promise<number> {
    const due = dueNotices(now);
    const notices = d.notices;
    if (due.length === 0 || startedAtMs === null || !notices) return 0;
    const windowKey = new Date(startedAtMs).toISOString();
    const endsAtMs = fallbackEndsAt()?.getTime() ?? null;
    let sent = 0;
    let snapshot: CounterSnapshot | null = null;
    let remaining: string | null = null;
    const orgIds = await organisationIds();
    for (const kind of due) {
        for (const orgId of orgIds) {
            try {
                if (!(await d.claims.markNotified(orgId, 'crypto_transition', kind, windowKey))) continue;
                snapshot ??= await counters();
                remaining ??= await d.remaining();
                sent += await notices.notify(orgId, { ...noticeText(kind, endsAtMs, snapshot, remaining), link: null });
            } catch (err) {
                d.log.warn(`[CryptoTransition] notice ${kind} not sent:`, (err as Error)?.message || err);
            }
        }
    }
    return sent;
}

/**
 * One notice to the administrators of every organisation, sent once per installation for `key`
 * (the same claim the window's own notices use). For a single thing an administrator can act on,
 * such as a module that still runs on an older form. Never throws.
 * @returns how many notifications were created
 */
export async function notifyOnce(key: string, notice: { category: string; title: string; message: string }): Promise<number> {
    const notices = d.notices;
    if (!notices) return 0;
    let sent = 0;
    for (const orgId of await organisationIds()) {
        try {
            if (!(await d.claims.markNotified(orgId, 'crypto_transition', key, 'once'))) continue;
            sent += await notices.notify(orgId, { ...notice, link: null });
        } catch (err) {
            d.log.warn(`[CryptoTransition] notice ${key} not sent:`, (err as Error)?.message || err);
        }
    }
    return sent;
}

async function loadStart(): Promise<void> {
    const proposed = new Date(clock()).toISOString();
    // An atomic "set when absent": the first replica to boot writes the date, everyone reads it.
    const stored = await d.config.mutateConfig(STARTED_AT_KEY, (current) => {
        const known = typeof current === 'string' ? Date.parse(current) : NaN;
        return Number.isFinite(known) ? current : proposed;
    });
    const ms = typeof stored === 'string' ? Date.parse(stored) : NaN;
    if (!Number.isFinite(ms)) throw new Error('the stored start of the transition window is not a date');
    startedAtMs = ms;
}

/**
 * Record the start of the window (once per installation), then arm the counter flush and the
 * notices. Boot calls it; requiring this module starts nothing. The promise resolves when the
 * start is known; it never rejects (a failure is logged and retried with the next notice pass).
 *
 * `notices` is compliance/adminNotices.js, handed in by boot; without it the window and the
 * counters work and no notice is sent.
 */
export function start(options: { notices?: NoticePort } = {}): Promise<void> {
    if (startPromise) return startPromise;
    if (options.notices) notifier = options.notices;
    started = true;
    const pass = async (): Promise<void> => {
        try {
            if (startedAtMs === null) await loadStart();
            await sendDueNotices();
        } catch (err) {
            d.log.warn('[CryptoTransition] pass failed, retried later:', (err as Error)?.message || err);
        }
    };
    startPromise = pass();
    noticeTimer = setInterval(() => { void pass(); }, NOTICE_INTERVAL_MS);
    noticeTimer.unref?.();
    if (pending.size > 0) scheduleFlush();
    return startPromise;
}

/** Stop the timers and store what is still in memory (shutdown, tests). */
export async function stop(): Promise<void> {
    if (noticeTimer) clearInterval(noticeTimer);
    if (flushTimer) clearTimeout(flushTimer);
    noticeTimer = null;
    flushTimer = null;
    if (started) await flush();
    started = false;
    startPromise = null;
}

/** Tests: the clock every default `now` reads. */
export function __setClockForTests(fn: (() => number) | null): void {
    clock = fn ?? Date.now;
}

/** Tests: other stores, and a clean slate (no start, no counts, no timers). */
export function __resetForTests(next: Partial<CryptoTransitionDeps> | null = null): void {
    if (noticeTimer) clearInterval(noticeTimer);
    if (flushTimer) clearTimeout(flushTimer);
    noticeTimer = null;
    flushTimer = null;
    flushing = null;
    notifier = null;
    started = false;
    startedAtMs = null;
    startPromise = null;
    pending = new Map();
    clock = Date.now;
    overrides = next;
}

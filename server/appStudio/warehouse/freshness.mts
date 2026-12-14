/**
 * HOW FRESH A RAW TABLE IS, measured, and the goal the owner sets for it.
 *
 * THE LAG. How far behind the source the table is, in seconds, as the plan words it: now minus the
 * newest cursor value the source gave (read in the zone of the source, `load.cursor.timezone`),
 * and for a source without a time cursor now minus the START of the last finished, complete run.
 * A run that fetched nothing from a stuck source therefore does not count as fresh: the cursor
 * does not move. A push source is behind by the age of its oldest event that is still waiting.
 * The lag at the end of a run is kept in the run log (`lag_seconds`), and the lag now is that
 * plus the time since the run ended, so reading it costs one row of the run log.
 *
 * THE WORDS. A table loaded by a schedule or a database poll is never called live: "live" is only
 * for a push source, which is behind by seconds. The screens say "4 min behind".
 *
 * THE GOAL. `load.freshness: { targetMinutes }` on the source: the table should never be more
 * minutes behind than that. `late` (behind the goal) and `fresh` (inside it) are a state the pass
 * keeps per source (studio_app_wh_sources.fresh_state); a CHANGE of state is one notice in the app
 * and one mail to the owner. The notice and the mail say the name of the table and how far behind
 * it is, nothing else (no app, no source, no value of a row).
 *
 * A model table has the same words (fresh, behind, late) and the same clock: its age is the lag of
 * the stalest raw table it reads, and, when one of those tables changed since its last refresh
 * began, at least the time since that refresh (modelChecks.mts `freshnessOf`, modelTables.mts), so a
 * table follows its sources and a source that loads but changes nothing keeps it fresh.
 *
 * The pass that keeps the state and sends the notices is freshnessPass.mts (words in freshnessNotice.mts);
 * the go-live watch reads the same state as a signal (freshnessSignal.mts). This file is the pure part:
 * it is read by the clock of the sources (sourceState.mts) and the run log, so it imports no store.
 */

import { createRequire } from 'node:module';

import { isoOfNaive } from './timeZones.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The least seconds between two loads of a source by its schedule (STUDIO_WH_MIN_POLL_SECONDS, default 60; 0: no floor). */
export function minPollSeconds(): number {
    return envInt('STUDIO_WH_MIN_POLL_SECONDS', 60, { min: 0 });
}

/** The instant of a cursor value: an ISO text with a zone as it is; a time without a zone in the zone of the source. */
export function instantOf(value: string, zone: string | undefined): number | null {
    const text = value.trim();
    if (!text) return null;
    const naive = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(text);
    const t = Date.parse(naive ? isoOfNaive(text, zone || 'UTC') : text);
    return Number.isFinite(t) ? t : null;
}

/** The goal of a source in minutes, or null without one. */
export function freshnessTargetOf(source: unknown): number | null {
    const load = isObject(source) && isObject(source.load) ? source.load : null;
    const f = load && isObject(load.freshness) ? Number(load.freshness.targetMinutes) : NaN;
    return Number.isInteger(f) && f > 0 ? f : null;
}

/**
 * The lag at the end of a run, in seconds: from the newest cursor value of a source with a time
 * cursor, else from the start of the run. `null` when it cannot be told (a cursor that is no time).
 */
export function lagAtEnd(o: { now: number; startedAt: number; cursor: string | null; load: Obj; push: boolean }): number | null {
    if (o.push) return 0;
    const c = isObject(o.load.cursor) ? o.load.cursor : null;
    if (c && c.kind === 'timestamp') {
        if (o.cursor === null) return null;
        const at = instantOf(o.cursor, typeof c.timezone === 'string' ? c.timezone : undefined);
        return at === null ? null : Math.max(0, Math.round((o.now - at) / 1000));
    }
    return Math.max(0, Math.round((o.now - o.startedAt) / 1000));
}

export type FreshnessState = 'fresh' | 'late' | 'unknown';
export type Freshness = { lagSeconds: number | null; targetMinutes: number | null; state: FreshnessState | 'none' };

/** An instant as milliseconds: a Date, a number or an ISO text (NaN when it is none). */
const millisOf = (v: string | number | Date): number => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

/** The lag now, from the lag a run ended with and when it ended. */
export function lagNow(run: { lagSeconds: number | null; endedAt: string | number | Date | null }, now: number): number | null {
    if (run.lagSeconds === null || run.endedAt === null) return null;
    const ended = millisOf(run.endedAt);
    return Number.isFinite(ended) ? Math.max(0, run.lagSeconds + Math.round((now - ended) / 1000)) : null;
}

/**
 * THE lag of a source now, the one source of truth for the Sources tab, the model tables, the pass
 * that keeps the state and sends the notices, and the go-live watch:
 *
 *   - a push source is behind by the age of its oldest event that still waits (0 when none waits:
 *     a quiet push source is not behind); null when the inbox could not be read
 *   - any other source by its last complete run: the lag it ended with plus the time since
 */
export function sourceLagNow(o: { push: boolean; lastDone: { lagSeconds: number | null; endedAt: string | number | Date | null } | null; oldestWaitingSeconds?: number | null }, now: number): number | null {
    if (o.push) return o.oldestWaitingSeconds ?? null;
    return o.lastDone ? lagNow(o.lastDone, now) : null;
}

/** The state against the goal: `none` without one, `unknown` before the first lag. */
export function freshnessOf(lagSeconds: number | null, targetMinutes: number | null): Freshness {
    if (!targetMinutes) return { lagSeconds, targetMinutes: null, state: 'none' };
    if (lagSeconds === null) return { lagSeconds, targetMinutes, state: 'unknown' };
    return { lagSeconds, targetMinutes, state: lagSeconds > targetMinutes * 60 ? 'late' : 'fresh' };
}

/** Whole minutes behind, rounded up: "behind by 4 minutes" is never said of a lag of 3 min 10 s. */
export const minutesBehind = (lagSeconds: number): number => Math.max(1, Math.ceil(lagSeconds / 60));

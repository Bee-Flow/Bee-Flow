/**
 * The error counter of code components: how often each component of an app failed, per build
 * and per class of error, over a sliding window. The signal the watch after going live reads to
 * say "this component fails since the last publication". Counts only: a class from a fixed list,
 * never a message, a stack or a value, so nothing of a viewer's data lands here.
 *
 *   const counter = makeCodeErrorCounter({ windowMs: 48 * 3_600_000 });
 *   counter.record({ appId, buildId, component: 'OrderTimeline', kind: 'render', reporter });
 *   counter.counts(appId)                  -> [{ component, buildId, kind, count }], most first
 *   counter.counts(appId, at, from, until) -> only the errors in [from, until)
 *
 * Errors are kept per minute (`bucketMs`), so a window as long as the watch (twice its hours: the
 * span since the go-live and the same span before it) stays small. One `reporter` (a viewer, as a
 * hash: never a person) counts at most once per key and minute, so one page that keeps reporting
 * is one error a minute, not hundreds.
 *
 * In memory, per server process, bounded (`maxKeys`, `maxBuckets` per key): the oldest key goes
 * when a new one would pass it. `startedAt` says from when the counter knows anything: before
 * that it has no baseline. `codeErrorCounter()` is the process's own.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** What went wrong, as a class: the frame failed to load or draw, or a call of the code was refused. */
export const CODE_ERROR_KINDS = Object.freeze(['load', 'render', 'call', 'too_large', 'rate', 'busy', 'timeout'] as const);
export type CodeErrorKind = typeof CODE_ERROR_KINDS[number];

export type CodeErrorEvent = { appId: string; buildId: string | null; component: string; kind: CodeErrorKind; reporter?: string | null };
export type CodeErrorCount = { component: string; buildId: string | null; kind: CodeErrorKind; count: number };

export interface CodeErrorCounter {
    /** When the counter started: it knows nothing of the time before. */
    readonly startedAt: number;
    /** Count one error; false when the event is not one this counter takes (an unknown class, an empty name). */
    record(e: CodeErrorEvent, at?: number): boolean;
    /** The counts of one app inside the window, most first; with `from` / `until`, only the errors in [from, until). */
    counts(appId: string, at?: number, from?: number, until?: number): CodeErrorCount[];
}

export type CounterOptions = { windowMs?: number; bucketMs?: number; maxKeys?: number; maxBuckets?: number; maxSeen?: number; startedAt?: number };

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const isKind = (k: unknown): k is CodeErrorKind => typeof k === 'string' && (CODE_ERROR_KINDS as readonly string[]).includes(k);

/** A reporter as the counter keeps it: a short hash, never the id itself. */
export function reporterKey(id: string): string {
    return createHash('sha256').update(`code-error-reporter:${id}`).digest('hex').slice(0, 16);
}

/** One key: its errors per bucket ([start, count, start, count, …], oldest first). */
type Entry = { series: number[] };

function addTo(series: number[], bucket: number): void {
    let i = series.length - 2;
    while (i >= 0 && series[i] > bucket) i -= 2;
    if (i >= 0 && series[i] === bucket) series[i + 1] += 1;
    else series.splice(i + 2, 0, bucket, 1);
}

function isTaken(e: CodeErrorEvent): boolean {
    if (!e || typeof e.appId !== 'string' || !e.appId || typeof e.component !== 'string' || !NAME.test(e.component) || !isKind(e.kind)) return false;
    return e.buildId === null || typeof e.buildId === 'string';
}

export function makeCodeErrorCounter(opts: CounterOptions = {}): CodeErrorCounter {
    const { windowMs = 15 * 60_000, bucketMs = 60_000, maxKeys = 10_000, maxBuckets = 3_000, maxSeen = 20_000, startedAt = Date.now() } = opts;
    const entries = new Map<string, Entry>();
    /** key + reporter -> the bucket that reporter last counted in for that key. */
    const seen = new Map<string, number>();
    const keyOf = (e: CodeErrorEvent): string => JSON.stringify([e.appId, e.component, e.buildId, e.kind]);
    const prune = (entry: Entry, at: number): Entry => {
        const from = at - windowMs;
        let i = 0;
        while (i < entry.series.length && entry.series[i] + bucketMs <= from) i += 2;
        if (i) entry.series = entry.series.slice(i);
        return entry;
    };
    return {
        startedAt,
        record(e, at = Date.now()) {
            if (!isTaken(e)) return false;
            const key = keyOf(e);
            const bucket = at - (at % bucketMs);
            if (typeof e.reporter === 'string' && e.reporter) {
                const who = `${key}\u0000${e.reporter}`;
                if (seen.get(who) === bucket) return true;
                seen.delete(who);
                seen.set(who, bucket);
                while (seen.size > maxSeen) seen.delete(seen.keys().next().value as string);
            }
            const entry = prune(entries.get(key) ?? { series: [] }, at);
            addTo(entry.series, bucket);
            if (entry.series.length > 2 * maxBuckets) entry.series = entry.series.slice(-2 * maxBuckets);
            entries.delete(key); // re-inserted last: the map's order is the order of last use
            entries.set(key, entry);
            while (entries.size > maxKeys) entries.delete(entries.keys().next().value as string);
            return true;
        },
        counts(appId, at = Date.now(), from = -Infinity, until = Infinity) {
            const out: CodeErrorCount[] = [];
            for (const [key, raw] of entries) {
                const [app, component, buildId, kind] = JSON.parse(key) as [string, string, string | null, CodeErrorKind];
                if (app !== appId) continue;
                const { series } = prune(raw, at);
                let count = 0;
                for (let i = 0; i < series.length; i += 2) if (series[i] >= from && series[i] < until) count += series[i + 1];
                if (count) out.push({ component, buildId, kind, count });
            }
            return out.sort((a, b) => b.count - a.count || a.component.localeCompare(b.component));
        },
    };
}

let processCounter: CodeErrorCounter | null = null;

/**
 * The counter of this server process. Its window is twice the watch after going live
 * (STUDIO_APP_WATCH_HOURS): the span since a go-live and the same span before it, which the watch
 * compares. At least 15 minutes.
 */
export function codeErrorCounter(): CodeErrorCounter {
    if (!processCounter) {
        const { watchLimits } = nodeRequire('../goLive/watch.mts') as typeof import('../goLive/watch.mts');
        processCounter = makeCodeErrorCounter({ windowMs: Math.max(15 * 60_000, 2 * watchLimits().hours * 3_600_000) });
    }
    return processCounter;
}

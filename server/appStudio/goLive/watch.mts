/**
 * The watch after a version goes live: does version N do worse than version N-1 that it replaced?
 *
 * A publication and a rollback start a watch (startGoLiveWatch) of STUDIO_APP_WATCH_HOURS (24, 0 =
 * none, a fraction allowed). Each pass of the job (jobs/studioAppGoLiveWatch.mts) compares, per
 * action and origin (click, public, trigger, background, ...), the finished runs of N since it went live with those
 * of N-1 in the same span before:
 *
 *   error_rate       the share of runs that end in an error at least doubled
 *   slower           the p95 duration at least doubled
 *   trigger_runs     a trigger runs at least twice as often per hour (a trigger that now fires on
 *                    its own writes, say)
 *   new_error_code   an error code N-1 never ended with (all its kept runs): reported from the
 *                    first run, so an action that runs once a month is caught too
 *
 * The rates need STUDIO_APP_WATCH_MIN_RUNS (20, 0 = no minimum) runs on both sides; a new error code
 * needs none. More signals join through `signals` (WatchSignal): boot adds the errors per code
 * component (code/watchSignal.mts); the freshness per table (warehouse/freshnessSignal.mts) is one: a table
 * behind the goal its owner set is a finding that names the table.
 *
 * A finding gives ONE notice in the app and ONE mail to the owner, which name only the app, the
 * actions and the code components (by their label); the watch then closes as alerted. A watch whose window ends without a finding closes
 * green: watchIsGreen() tells a later change (retiring a field the old version read) that it may go
 * on. A watch whose app now runs another live version closes as superseded.
 */

import { createRequire } from 'node:module';
import type { ActionCodes, ActionStats, GoLiveWatchStore, OpenWatch, TriggerRuns, WatchRow } from '../../stores/studioApp/goLiveWatch.mts';

const nodeRequire = createRequire(import.meta.url);

export type FindingCode = 'error_rate' | 'slower' | 'trigger_runs' | 'new_error_code';

/** One thing that got worse: codes, ids and counts, never a row value or an error text. */
export type WatchFinding = {
    code: FindingCode | string;
    actionId?: string; origin?: string; triggerId?: string; component?: string; table?: string;
    now?: number; before?: number; codes?: string[];
};

export type WatchContext = { appId: string; version: number; previousVersion: number; since: string; until: string };

/** A further signal of the watch: answers its findings for the window. */
export type WatchSignal = { name: string; read(ctx: WatchContext): Promise<WatchFinding[]> };

export type WatchSide = { stats: ActionStats[]; codes: ActionCodes[]; triggers: TriggerRuns[]; hours: number };

export type CompareInput = { now: WatchSide; before: WatchSide; beforeCodes: ActionCodes[]; minRuns: number };

const FACTOR = 2;

const keyOf = (x: { actionId: string; origin: string }): string => `${x.actionId}\u0000${x.origin}`;

function enough(runs: number, minRuns: number): boolean {
    return runs > 0 && runs >= minRuns;
}

function rateFindings(now: ActionStats, before: ActionStats | undefined, minRuns: number): WatchFinding[] {
    if (!before || !enough(now.runs, minRuns) || !enough(before.runs, minRuns)) return [];
    const out: WatchFinding[] = [];
    const rate = now.errors / now.runs;
    const was = before.errors / before.runs;
    if (rate > 0 && rate >= FACTOR * was) out.push({ code: 'error_rate', actionId: now.actionId, origin: now.origin, now: rate, before: was });
    if (now.p95Ms !== null && before.p95Ms !== null && before.p95Ms > 0 && now.p95Ms >= FACTOR * before.p95Ms) {
        out.push({ code: 'slower', actionId: now.actionId, origin: now.origin, now: now.p95Ms, before: before.p95Ms });
    }
    return out;
}

function codeFindings(now: ActionCodes[], before: ActionCodes[]): WatchFinding[] {
    const known = new Map(before.map((c) => [keyOf(c), new Set(c.codes)]));
    const out: WatchFinding[] = [];
    for (const c of now) {
        const seen = known.get(keyOf(c)) ?? new Set<string>();
        const fresh = c.codes.filter((code) => !seen.has(code));
        if (fresh.length) out.push({ code: 'new_error_code', actionId: c.actionId, origin: c.origin, codes: fresh });
    }
    return out;
}

function triggerFindings(now: WatchSide, before: WatchSide, minRuns: number): WatchFinding[] {
    const was = new Map(before.triggers.map((t) => [t.triggerId, t.runs]));
    const out: WatchFinding[] = [];
    for (const t of now.triggers) {
        const prev = was.get(t.triggerId) ?? 0;
        if (!enough(t.runs, minRuns) || !enough(prev, minRuns)) continue;
        const rate = t.runs / Math.max(now.hours, 1 / 60);
        const prevRate = prev / Math.max(before.hours, 1 / 60);
        if (rate >= FACTOR * prevRate) out.push({ code: 'trigger_runs', triggerId: t.triggerId, now: rate, before: prevRate });
    }
    return out;
}

/** What got worse from N-1 to N (see the header). Pure. */
export function compareVersions(input: CompareInput): WatchFinding[] {
    const before = new Map(input.before.stats.map((s) => [keyOf(s), s]));
    return [
        ...input.now.stats.flatMap((s) => rateFindings(s, before.get(keyOf(s)), input.minRuns)),
        ...codeFindings(input.now.codes, input.beforeCodes),
        ...triggerFindings(input.now, input.before, input.minRuns),
    ];
}

// ── Limits ──────────────────────────────────────────────────────────────────

export type WatchLimits = { hours: number; minRuns: number; passLimit?: number };

/**
 * STUDIO_APP_WATCH_HOURS (24, 0 = no watch; a fraction is allowed, so a test stack can watch for
 * minutes: 0.1 is six), STUDIO_APP_WATCH_MIN_RUNS (20, 0 = no minimum) and
 * STUDIO_APP_WATCH_PASS_LIMIT (500 watches per pass, 0 = every open one; the ones looked at longest
 * ago go first, so a pass that cannot take all of them still reaches each in turn).
 */
export function watchLimits(): Required<WatchLimits> {
    const { envInt, envNumber } = nodeRequire('../../utils/envNumber.mts') as typeof import('../../utils/envNumber.mts');
    return {
        hours: envNumber('STUDIO_APP_WATCH_HOURS', 24, { min: 0 }), minRuns: envInt('STUDIO_APP_WATCH_MIN_RUNS', 20, { min: 0 }),
        passLimit: envInt('STUDIO_APP_WATCH_PASS_LIMIT', 500, { min: 0 }),
    };
}

// ── The pass ────────────────────────────────────────────────────────────────

export type Notice = { appId: string; appName: string; ownerId: string; version: number | null; actions: string[]; components?: string[]; tables?: string[] };

export type WatchDeps = {
    store: () => Pick<GoLiveWatchStore, 'openWatches' | 'closeWatch' | 'actionStats' | 'errorCodes' | 'triggerRuns' | 'startWatch' | 'latestWatch'>;
    limits: () => WatchLimits;
    signals: WatchSignal[];
    notify: (notice: Notice) => Promise<void>;
    now: () => number;
    log: { warn(m: string): void };
};

const HOUR = 3_600_000;

/** The two windows: N since it went live, N-1 in the same span before (from when it went live). */
function windowsOf(w: OpenWatch, nowMs: number, hours: number): { now: { from: string; to: string; hours: number }; before: { from: string; to: string; hours: number } } {
    const start = Date.parse(w.startedAt);
    const end = Math.min(nowMs, Date.parse(w.endsAt));
    const prevStart = Math.max(w.previousLiveAt ? Date.parse(w.previousLiveAt) : -Infinity, start - hours * HOUR);
    return {
        now: { from: new Date(start).toISOString(), to: new Date(end).toISOString(), hours: (end - start) / HOUR },
        before: { from: new Date(prevStart).toISOString(), to: new Date(start).toISOString(), hours: (start - prevStart) / HOUR },
    };
}

async function findingsOf(w: OpenWatch & { version: number; previousVersion: number }, deps: WatchDeps): Promise<WatchFinding[]> {
    const store = deps.store();
    const { hours, minRuns } = deps.limits();
    const win = windowsOf(w, deps.now(), hours);
    const side = async (version: number, range: { from: string; to: string; hours: number }): Promise<WatchSide> => ({
        stats: await store.actionStats(w.appId, version, range), codes: await store.errorCodes(w.appId, version, range),
        triggers: await store.triggerRuns(w.appId, version, range), hours: range.hours,
    });
    const found = compareVersions({
        now: await side(w.version, win.now), before: await side(w.previousVersion, win.before),
        beforeCodes: await store.errorCodes(w.appId, w.previousVersion, { from: null, to: null }), minRuns,
    });
    const ctx: WatchContext = { appId: w.appId, version: w.version, previousVersion: w.previousVersion, since: win.now.from, until: win.now.to };
    for (const signal of deps.signals) {
        try { found.push(...await signal.read(ctx)); } catch (e) { deps.log.warn(`[golive-watch] signal ${signal.name} failed for ${w.appId}: ${(e as Error)?.message}`); }
    }
    return found;
}

/** The action ids a notice names: those of the findings, in the order found. */
export function actionsOfFindings(findings: WatchFinding[], def: Record<string, unknown> | null): string[] {
    const triggers = Array.isArray(def?.triggers) ? def.triggers as Array<Record<string, unknown>> : [];
    const out = new Set<string>();
    for (const f of findings) {
        if (f.actionId) out.add(f.actionId);
        const t = f.triggerId ? triggers.find((x) => x.id === f.triggerId) : null;
        if (t && typeof t.actionId === 'string') out.add(t.actionId);
    }
    return [...out];
}

/** The code components a notice names: those of the findings, by the label the live definition gives them. */
export function componentsOfFindings(findings: WatchFinding[], def: Record<string, unknown> | null): string[] {
    const decls = def?.codeComponents && typeof def.codeComponents === 'object' ? def.codeComponents as Record<string, { label?: unknown } | null> : {};
    const out = new Set<string>();
    for (const f of findings) {
        if (!f.component) continue;
        const label = Object.hasOwn(decls, f.component) ? decls[f.component]?.label : null;
        out.add(typeof label === 'string' && label ? label : f.component);
    }
    return [...out];
}

/** The names of the tables a notice names: those behind their goal (warehouse/freshnessSignal.mts). */
export function tablesOfFindings(findings: WatchFinding[]): string[] {
    return [...new Set(findings.flatMap((f) => (f.code === 'table_late' && f.table ? [f.table] : [])))];
}

async function watchOne(w: OpenWatch, deps: WatchDeps): Promise<'green' | 'alerted' | 'superseded' | 'watching'> {
    const store = deps.store();
    if (!w.isPublished || w.liveVersion !== w.version || w.version === null || w.previousVersion === null) {
        await store.closeWatch(w.id, 'superseded');
        return 'superseded';
    }
    const findings = await findingsOf({ ...w, version: w.version, previousVersion: w.previousVersion }, deps);
    if (findings.length) {
        // Closed first: a second replica that looks at the same time finds it closed and sends nothing.
        if (await store.closeWatch(w.id, 'alerted', findings)) {
            await deps.notify({
                appId: w.appId, appName: w.appName, ownerId: w.ownerId, version: w.version,
                actions: actionsOfFindings(findings, w.publishedDefinition), components: componentsOfFindings(findings, w.publishedDefinition), tables: tablesOfFindings(findings),
            });
        }
        return 'alerted';
    }
    if (deps.now() >= Date.parse(w.endsAt)) {
        await store.closeWatch(w.id, 'green');
        return 'green';
    }
    return 'watching';
}

/** One pass over the open watches; answers how many ended which way. */
export async function watchPass(deps: WatchDeps = defaultWatchDeps()): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const w of await deps.store().openWatches(deps.limits().passLimit ?? 0)) {
        try {
            const end = await watchOne(w, deps);
            counts[end] = (counts[end] ?? 0) + 1;
        } catch (e) {
            deps.log.warn(`[golive-watch] the watch of ${w.appId} failed: ${(e as Error)?.message}`);
        }
    }
    return counts;
}

/**
 * A go-live: starts the watch of `version` against `previousVersion` (what was live before, since
 * `previousLiveAt`). Nothing to compare (a first publication, the same version) starts nothing.
 */
export async function startGoLiveWatch(appId: string, live: { version: number | null; previousVersion: number | null; previousLiveAt: string | null }, deps: Pick<WatchDeps, 'store' | 'limits' | 'log'> = defaultWatchDeps()): Promise<WatchRow | null> {
    if (live.version === null || live.previousVersion === null || live.version === live.previousVersion) return null;
    const hours = deps.limits().hours;
    if (hours <= 0) return null;
    try {
        return await deps.store().startWatch(appId, { ...live, hours });
    } catch (e) {
        deps.log.warn(`[golive-watch] the watch of ${appId} did not start: ${(e as Error)?.message}`);
        return null;
    }
}

/** Whether the newest watch of the app is green for `version`: it went live and nothing got worse. */
export async function watchIsGreen(appId: string, version: number, deps: Pick<WatchDeps, 'store'> = defaultWatchDeps()): Promise<boolean> {
    const w = await deps.store().latestWatch(appId);
    return !!w && w.status === 'green' && w.version === version;
}

// ── Defaults ────────────────────────────────────────────────────────────────

export function defaultWatchDeps(): WatchDeps {
    return {
        store: () => (nodeRequire('../../stores/studioApp/goLiveWatch.mts') as typeof import('../../stores/studioApp/goLiveWatch.mts')).goLiveWatchStore(),
        limits: watchLimits,
        // The pass boot hands to the job adds the errors per code component (code/watchSignal.mts
        // watchPassWithCodeErrors); the freshness per table is a signal of its own.
        signals: [(nodeRequire('../warehouse/freshnessSignal.mts') as typeof import('../warehouse/freshnessSignal.mts')).freshnessSignal()],
        notify: (notice) => (nodeRequire('./watchNotice.mts') as typeof import('./watchNotice.mts')).sendWatchNotice(notice),
        now: () => Date.now(),
        log: nodeRequire('../../telemetry/log') as { warn(m: string): void },
    };
}

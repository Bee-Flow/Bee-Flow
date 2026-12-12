/**
 * The errors of code components as a signal of the watch after going live (goLive/watch.mts
 * WatchSignal): the errors the live build of an app had since it went live, from the process's
 * error counter (./errorCounter.mts), compared with the span of the same length before it, the
 * way the watch compares the runs of actions.
 *
 *   counted        only components the live definition declares, only errors of the live build
 *   baseline       before the go-live: the errors of the build the replaced version pinned, and
 *                  those of the live build itself (a preview of the same code)
 *   no signal      the replaced version pinned the same build (nothing of the code changed), or
 *                  the counter started after the go-live (a restart: it has no baseline)
 *   a finding      a class of error with at least STUDIO_APP_WATCH_MIN_RUNS errors since the
 *                  go-live (0 = one is enough) that the baseline never had, or that now comes at
 *                  least twice as often per hour
 *
 * One finding per component: `{ code: 'code_errors', component: '<Name>', codes: ['<Name>.<class>', …],
 * now, before }`, names, classes and counts only, never a message or a value. The notice names the
 * component by its label (goLive/watch.mts componentsOfFindings). The counter is per server
 * process, so the signal sees what this process heard; each pass of the watch asks again until the
 * watch ends.
 *
 * withCodeErrors(deps) adds the signal to the watch's dependencies; boot hands the pass
 * watchPassWithCodeErrors to the job (jobs/studioAppGoLiveWatch.mts).
 */

import { createRequire } from 'node:module';
import type { WatchContext, WatchDeps, WatchFinding, WatchSignal } from '../goLive/watch.mts';
import type { LiveCode } from '../../stores/studioAppCode/codeStore.mts';
import { codeErrorCounter, type CodeErrorCount, type CodeErrorCounter } from './errorCounter.mts';

const nodeRequire = createRequire(import.meta.url);

export const CODE_ERRORS_FINDING = 'code_errors';
const FACTOR = 2;

export type CodeSignalDeps = {
    counter: () => CodeErrorCounter;
    /** The published code of the app and the build publication `previousVersion` pinned; null when not published. */
    liveCode: (appId: string, previousVersion: number) => Promise<LiveCode | null>;
    /** The errors a class needs since the go-live before it is a finding (STUDIO_APP_WATCH_MIN_RUNS). */
    minErrors: () => number;
    now: () => number;
};

export function defaultCodeSignalDeps(): CodeSignalDeps {
    return {
        counter: codeErrorCounter,
        liveCode: (appId, previousVersion) => (nodeRequire('../../stores/studioAppCode/index.mts') as typeof import('../../stores/studioAppCode/index.mts')).codeStore().liveCode(appId, previousVersion),
        minErrors: () => (nodeRequire('../goLive/watch.mts') as typeof import('../goLive/watch.mts')).watchLimits().minRuns,
        now: () => Date.now(),
    };
}

const keyOf = (c: CodeErrorCount): string => `${c.component}.${c.kind}`;

export type FindingInput = { now: CodeErrorCount[]; before: CodeErrorCount[]; nowMs: number; beforeMs: number; minErrors: number };

/** What got worse since the go-live, per component (see the header). Pure. */
export function codeErrorFindings({ now, before, nowMs, beforeMs, minErrors }: FindingInput): WatchFinding[] {
    const was = new Map<string, number>();
    for (const c of before) was.set(keyOf(c), (was.get(keyOf(c)) ?? 0) + c.count);
    const byComponent = new Map<string, { codes: string[]; now: number; before: number }>();
    for (const c of now) {
        if (c.count < Math.max(1, minErrors)) continue;
        const prior = was.get(keyOf(c)) ?? 0;
        if (prior > 0 && c.count / Math.max(nowMs, 1) < FACTOR * (prior / Math.max(beforeMs, 1))) continue;
        const entry = byComponent.get(c.component) ?? { codes: [], now: 0, before: 0 };
        entry.codes.push(keyOf(c));
        entry.now += c.count;
        entry.before += prior;
        byComponent.set(c.component, entry);
    }
    return [...byComponent.entries()].map(([component, e]) => ({ code: CODE_ERRORS_FINDING, component, codes: e.codes.sort(), now: e.now, before: e.before }));
}

export function codeErrorSignal(deps: CodeSignalDeps = defaultCodeSignalDeps()): WatchSignal {
    return {
        name: CODE_ERRORS_FINDING,
        async read(ctx: WatchContext) {
            const at = deps.now();
            const since = Date.parse(ctx.since);
            const counter = deps.counter();
            if (counter.startedAt > since) return [];
            // The counter first: most open watches heard no error at all, and then nothing is read.
            const recent = counter.counts(ctx.appId, at, since);
            if (!recent.length) return [];
            const live = await deps.liveCode(ctx.appId, ctx.previousVersion);
            if (!live?.build || live.build === live.previousBuild) return [];
            const nowCounts = recent.filter((c) => c.buildId === live.build && Object.hasOwn(live.components, c.component));
            if (!nowCounts.length) return [];
            const from = Math.max(since - (at - since), counter.startedAt);
            if (from >= since) return [];
            const baseline = new Set([live.build, ...(live.previousBuild ? [live.previousBuild] : [])]);
            const before = counter.counts(ctx.appId, at, from, since).filter((c) => c.buildId !== null && baseline.has(c.buildId));
            return codeErrorFindings({ now: nowCounts, before, nowMs: at - since, beforeMs: since - from, minErrors: deps.minErrors() });
        },
    };
}

/** The watch's dependencies with the code error signal added after the ones it has. */
export function withCodeErrors(deps: WatchDeps, signal: WatchSignal = codeErrorSignal()): WatchDeps {
    return { ...deps, signals: [...deps.signals, signal] };
}

/**
 * One pass of the go-live work with the errors of code components in its watch (boot hands this to
 * the job): the watch, then the expired restore points go (goLive/goLivePass.mts).
 */
export function watchPassWithCodeErrors(): Promise<Record<string, number>> {
    const watch = nodeRequire('../goLive/watch.mts') as typeof import('../goLive/watch.mts');
    const { goLivePass } = nodeRequire('../goLive/goLivePass.mts') as typeof import('../goLive/goLivePass.mts');
    const { purgeRestorePoints } = nodeRequire('../goLive/restorePoints.mts') as typeof import('../goLive/restorePoints.mts');
    return goLivePass({ watch: () => watch.watchPass(withCodeErrors(watch.defaultWatchDeps())), purge: () => purgeRestorePoints() });
}

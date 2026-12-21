/**
 * A test as lists show it (./runTests.mts: the list, a save, a read), and how many of the app's
 * actions a test covers (./coverage.mts says which tests count).
 */

import { isObject } from '../mcpRunActionPolicy.mts';
import { testKindOf } from './kinds.mts';
import { COVERAGE_KEYS, COVERAGE_LABELS, coverageOf, coverageSummary } from './coverage.mts';
import type { Obj } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

/** Selection and the editor must agree on whether a stored result still applies. */
export function currentStatus(t: TestRow, releaseId?: string | null): string {
    if (t.lastRelease?.revision !== t.revision || (releaseId !== undefined && t.lastRelease?.fingerprint !== releaseId)) return 'not_run';
    return t.lastStatus ?? 'not_run';
}

/**
 * A test as lists show it: status, revision and what it counts for. `label` and `coverageLabel`
 * are English (tools and logs); the editor shows `labelKey` / `labelValues` and `coverageKey`.
 */
export function testSummary(t: TestRow, def: Obj, releaseId?: string | null): Obj {
    const kind = testKindOf(t.kind);
    const status = currentStatus(t, releaseId);
    const stale = !!t.lastStatus && status !== t.lastStatus;
    const coverage = coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke: kind ? kind.isSmoke(t.spec) : false });
    const about = kind ? kind.describe(t.target, def) : { text: t.targetKey, key: 'studio_tests.label_unknown_kind', values: {} };
    return {
        id: t.id, kind: t.kind, target: t.target, label: about.text, labelKey: about.key, labelValues: about.values, name: t.name,
        status, revision: t.revision, origin: t.origin, intent: t.intent,
        ...(stale ? { stale: true, previousStatus: t.lastStatus } : {}),
        confirmed: !!t.confirmedBy, coverage, coverageLabel: COVERAGE_LABELS[coverage], coverageKey: COVERAGE_KEYS[coverage],
        ...(!stale && t.lastRelease?.result ? { lastResult: t.lastRelease.result } : {}),
        ...(t.lastRelease?.result ? { lastRoundId: t.lastRelease.result.roundId } : {}),
        lastRunAt: t.lastRunAt, lastRunId: t.lastRunId, updatedAt: t.updatedAt,
    };
}

const actionIdsOf = (def: Obj): string[] => (isObject(def.actions) ? Object.keys(def.actions) : []);

/** How many actions a confirmed test covers, over every test of the app. */
export function actionCoverageOf(def: Obj, all: TestRow[]): { total: number; covered: number; uncovered: string[] } {
    const summary = coverageSummary(actionIdsOf(def), all.filter((t) => t.kind === 'action').map((t) => ({ targetKey: t.targetKey, coverage: testSummary(t, def).coverage as never })));
    return { ...summary, uncovered: summary.uncovered.slice(0, 50) };
}

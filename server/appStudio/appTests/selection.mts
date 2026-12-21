/** A filter always narrows a round. A bad or empty filter must never start the entire suite. */
import { testKindOf, TEST_KIND_NAMES } from './kinds.mts';
import type { TestTarget } from './testRelease.mts';
import { touchedTests } from './roundTier.mts';
import { currentStatus } from './testSummary.mts';
import { MAX_FILTER, TEST_STATUSES } from './testTypes.mts';
import type { Obj, TestStatus } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

export { MAX_FILTER };
type ListFilter = 'only' | 'actionIds' | 'names';
type StatusFilter = TestStatus | 'issues';
type ListArgs = { appId: string; kind?: string; status?: StatusFilter; compact?: boolean; offset?: number };
export type RunArgs = {
    appId: string; tier: 'fast' | 'full'; kind?: string; status?: StatusFilter;
    only?: string[]; actionIds?: string[]; names?: string[];
    expectVersion?: number; expectReleaseId?: string; compact?: boolean;
};
type Problem = { error: string };
const filters: ListFilter[] = ['only', 'actionIds', 'names'];
const common = ['appId', 'kind', 'status', 'compact'];
const keys = [...common, 'tier', 'expectVersion', 'expectReleaseId', ...filters];

function readFilter(raw: unknown, name: string): string[] | Problem {
    if (!Array.isArray(raw) || !raw.length || raw.some(v => typeof v !== 'string' || !v.trim())) {
        return { error: `${name} must be a non-empty list of strings.` };
    }
    if (raw.length > MAX_FILTER) return { error: `${name} has ${raw.length} entries, at most ${MAX_FILTER}.` };
    return [...new Set(raw.map(v => v.trim()))];
}

function readArgs(a: Obj, tool: string, allowed: string[]): ListArgs | Problem {
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: `${tool} needs an appId.` };
    const extra = Object.keys(a).find(k => !allowed.includes(k));
    if (extra) return { error: `Unknown ${tool} argument "${extra}". Use ${allowed.join(', ')}.` };
    if (a.compact !== undefined && typeof a.compact !== 'boolean') return { error: 'compact must be true or false.' };
    if (a.kind !== undefined && !testKindOf(a.kind)) return { error: `kind must be one of ${TEST_KIND_NAMES.join(', ')}.` };
    if (a.status !== undefined && a.status !== 'issues' && !TEST_STATUSES.includes(a.status as TestStatus)) {
        return { error: `status must be one of ${TEST_STATUSES.join(', ')}, issues.` };
    }
    return { ...a, appId } as ListArgs;
}

export function readListArgs(a: Obj): ListArgs | Problem {
    if (a.offset !== undefined && (!a.compact || !Number.isSafeInteger(a.offset) || Number(a.offset) < 0)) {
        return { error: 'offset must be a non-negative integer with compact set to true.' };
    }
    return readArgs(a, 'app_list_tests', [...common, 'offset']);
}

export function readRunArgs(a: Obj): RunArgs | Problem {
    const parsed = readArgs(a, 'app_run_tests', keys);
    if ('error' in parsed) return parsed;
    const tier = a.tier === undefined ? 'fast' : a.tier;
    if (tier !== 'fast' && tier !== 'full') return { error: 'tier must be one of fast, full.' };
    if (a.expectVersion !== undefined && (!Number.isSafeInteger(a.expectVersion) || Number(a.expectVersion) < 0)) {
        return { error: 'expectVersion must be a non-negative integer.' };
    }
    if (a.expectReleaseId !== undefined && (typeof a.expectReleaseId !== 'string' || !a.expectReleaseId.trim())) {
        return { error: 'expectReleaseId must be the releaseId from app_list_tests.' };
    }
    const out: RunArgs = { ...parsed, tier };
    for (const name of filters) {
        if (a[name] === undefined) continue;
        const f = readFilter(a[name], name);
        if ('error' in f) return f;
        out[name] = f;
    }
    return out;
}

export function filtered(r: RunArgs): boolean {
    return !!(r.kind || r.status || r.only || r.actionIds || r.names);
}

/** Retry by the last unsuccessful result even after editing the app. Specific statuses use the current release. */
function matchesStatus(t: TestRow, status: StatusFilter | undefined, releaseId: string): boolean {
    if (!status) return true;
    if (status === 'issues') return t.lastStatus === 'failed' || t.lastStatus === 'error' || t.lastStatus === 'infra';
    return currentStatus(t, releaseId) === status;
}

/** Ids take precedence over names. A saved test named after another test's id must never join an exact rerun. */
export function selectTests(all: TestRow[], r: RunArgs, releaseId: string) {
    const ids = new Set(all.map(t => t.id));
    const matches = (t: TestRow, value: string) => ids.has(value) ? t.id === value : t.name === value;
    const list = all.filter(t =>
        (!r.kind || r.kind === t.kind) &&
        (!r.actionIds || (t.kind === 'action' && r.actionIds.includes(t.targetKey))) &&
        (!r.names || r.names.includes(t.name)) &&
        (!r.only || r.only.some(value => matches(t, value))) &&
        matchesStatus(t, r.status, releaseId));
    const missing = r.only?.filter(value => !list.some(t => matches(t, value))) ?? [];
    return { list, missing };
}

// The save gate pins exact revisions, independent of public name filters and their length cap.
export type CheckSelection = (Pick<TestRow, 'id' | 'revision'> & { kind?: string }) | { revisions: ReadonlyMap<string, number> };
export type Selected = { list: TestRow[]; untouched: number; mode: 'pinned' | 'filtered' | 'fast' | 'full' };

/** A filter always overrides fast impact selection. The save gate selects exact revisions only. */
export async function testsOfRound(all: TestRow[], target: TestTarget, r: RunArgs, pinned?: CheckSelection): Promise<Selected | Obj & { error: string }> {
    if (pinned) {
        const list = 'revisions' in pinned
            ? all.filter(t => pinned.revisions.get(t.id) === t.revision)
            : all.filter(t => t.kind === (pinned.kind ?? 'component') && t.id === pinned.id && t.revision === pinned.revision);
        if (list.length !== ('revisions' in pinned ? pinned.revisions.size : 1)) return testsChanged();
        return { list, untouched: 0, mode: 'pinned' };
    }
    if (filtered(r)) {
        const { list, missing } = selectTests(all, r, target.releaseId);
        if (missing.length && list.length) {
            return { error: 'Some of the requested tests do not match. No tests were run.', code: 'selection_changed', missing, _fixHint: 'Check the ids and filters with app_list_tests.' };
        }
        return { list, untouched: 0, mode: 'filtered' };
    }
    if (r.tier === 'full') return { list: all, untouched: 0, mode: 'full' };
    const list = await touchedTests(target, all);
    return { list, untouched: all.length - list.length, mode: 'fast' };
}

export function testsChanged() {
    return { ok: false, verdict: 'not_run', error: 'The selected tests changed. Read the tests and run again.', code: 'tests_changed', status: 409 };
}

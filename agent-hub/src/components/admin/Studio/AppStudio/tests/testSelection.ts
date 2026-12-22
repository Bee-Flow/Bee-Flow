import type { TranslateFn } from '@/hooks/useTranslation';
import type { RunOptions, TestOutcome, TestRunRequest, TestsRun, TestSummary } from './testsApi';
import { testAbout } from './actionWords';
import { shownStatus } from './testsModel';

export type TestGroup = 'all' | 'issues' | 'not_run' | 'passed';
export type TestFilter = { group: TestGroup; kind: string; query: string };
export const allTests: TestFilter = { group: 'all', kind: '', query: '' };

const KIND_WORD = {
    action: ['studio_tests.kind_action', 'Action'],
    trigger: ['studio_tests.kind_trigger', 'Trigger'],
    public: ['studio_tests.kind_public', 'Public'],
    access: ['studio_tests.kind_access', 'Access'],
    component: ['studio_tests.kind_component', 'Code component'],
    screen: ['studio_tests.kind_screen', 'Screen'],
    load: ['studio_tests.kind_load', 'Load of a source'],
    recipe: ['studio_tests.kind_recipe', 'Recipe of a table'],
    measure: ['studio_tests.kind_measure', 'Measure'],
} satisfies Record<NonNullable<RunOptions['kind']>, [string, string]>;

const knownKind = (kind: string): kind is keyof typeof KIND_WORD => Object.hasOwn(KIND_WORD, kind);
export const kindWord = (kind: string, t: TranslateFn) => knownKind(kind) ? t(...KIND_WORD[kind]) : kind;

/** An explicit search can only run the ids it actually matched. Server-side filters work at any suite size. */
function requestFor(filters: TestFilter, visible: TestSummary[]): TestRunRequest | null {
    if (!visible.length) return null;
    if (visible.length <= 50) return visible.map(t => t.id);
    const { kind, group, query } = filters;
    if (query.trim() || (kind && !knownKind(kind))) return null;
    return { ...(knownKind(kind) ? { kind } : {}), ...(group !== 'all' ? { status: group } : {}) };
}

export function selectForView(tests: TestSummary[], filters: TestFilter, outcomes: Record<string, TestOutcome>, words: Record<string, string>, t: TranslateFn) {
    const { kind, group } = filters;
    const query = filters.query.trim().toLocaleLowerCase();
    const counts = { all: 0, issues: 0, not_run: 0, passed: 0 };
    const filtered = !!kind || !!query || group !== 'all';
    const kinds = [...new Set(tests.map(test => test.kind))];
    if (kind && !kinds.includes(kind)) kinds.push(kind);
    const visible = tests.filter(test => {
        if (kind && kind !== test.kind) return false;
        if (query) {
            const values = [test.name, test.intent, testAbout(test, words, t), test.id, ...Object.values(test.target)];
            if (!values.some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(query))) return false;
        }
        const status = shownStatus(test, outcomes);
        const last = test.stale ? test.previousStatus : status;
        const issues = last === 'failed' || last === 'error' || last === 'infra';
        counts.all++;
        if (issues) counts.issues++;
        if (status === 'not_run' || status === 'passed') counts[status]++;
        return group === 'all' || (group === 'issues' ? issues : status === group);
    });
    return { visible, kinds, filtered, counts, request: filtered ? requestFor(filters, visible) : null };
}

export type TestSelection = ReturnType<typeof selectForView>;

/** Stop showing a round as soon as the draft, a selected revision or its last run changes. */
export function roundIsCurrent(round: TestsRun, tests: TestSummary[], releaseId?: string): boolean {
    if (round.releaseId !== releaseId) return false;
    if (round.selection && round.selection.total !== tests.length) return false;
    const byId = new Map(tests.map(test => [test.id, test]));
    return round.tests.every(out => {
        const test = byId.get(out.id);
        if (!test || (out.revision !== undefined && out.revision !== test.revision)) return false;
        if (out.status === 'not_run') return true;
        return !test.stale && (!test.lastResult || test.lastResult.roundId === round.roundId);
    });
}

/**
 * The Tests view of the editor (a header segment, in place of the canvas): the app's saved tests
 * with their status, kind and coverage, Run all, a new test, and a test's detail on the right
 * (TestDetail); next to them, as a tab, the test data the tests start from (TestDataTab). A run
 * opens in the view itself (RunDetail), with the way back to the tests. What the draft's record
 * triggers say about each other shows above the tests. The apis are injectable (tests).
 */
import TableChecks from './TableChecks';
import { FlaskConical, Loader2, Play, Plus } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { ListRow } from '@/ui/ListRow';
import { StatusPill } from '@/ui/StatusPill';
import { Tag } from '@/ui/Tag';
import RunDetail from '../runs/RunDetail';
import { runsApi } from '../runs/runsApi';
import type { RunsApi } from '../runs/runsApi';
import TestDetail, { NEW_TEST } from './TestDetail';
import { whatCanBeTested } from './ComponentTestDrawer';
import type { RowsApi } from './RowPicker';
import type { TestOutcome, TestsApi, TestsList, TestSummary } from './testsApi';
import { testsApi, useAppTests, useRunTests } from './testsApi';
import { currentOutcomes, indexOutcomes, metaLine, outcomeLines, pillOf, runAllSentence, runOwnerOnly, shownStatus, statusWord } from './testsModel';
import { actionsOfList, testAbout, testErrorText } from './actionWords';
import { useMayDo } from '../collab/buildRights';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { visualComponentName, visualKind } from '../editor/visualIdentity';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import TestDataTab from './TestDataTab';
import type { TestDataApi } from './testDataApi';
import type { TriggerFinding } from './testsApi';
import OwnerPart from '../collab/OwnerPart';

export interface TestsViewProps {
    appId: string;
    /** The actions of the app a new test can run. */
    actionIds: string[];
    /** While the AI builder streams: nothing is written or run. */
    disabled?: boolean;
    api?: TestsApi;
    runs?: RunsApi;
    /** The rows a test can start from (injectable, tests). */
    rows?: RowsApi;
    /** The test data (injectable, tests). */
    testData?: TestDataApi;
}

type Pane = 'tests' | 'data';

export default function TestsView(props: TestsViewProps) {
    const { t } = useTranslation();
    const [pane, setPane] = useState<Pane>('tests');
    const items = [
        { id: 'tests' as const, label: t('studio_tests.tab_tests', 'Tests') },
        { id: 'data' as const, label: t('studio_tests.tab_data', 'Test data') },
    ];
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="tests">
            <Tabs items={items} value={pane} onChange={setPane} label={t('studio_tests.tabs', 'Tests and test data')} idPrefix="tests-pane" className="px-2 pt-2" />
            <div id={tabPanelId('tests-pane', pane)} role="tabpanel" aria-labelledby={tabId('tests-pane', pane)} className="flex min-h-0 flex-1 flex-col">
                {pane === 'tests' ? <TestsPane {...props} /> : <TestDataTab appId={props.appId} disabled={props.disabled} api={props.testData} />}
            </div>
        </div>
    );
}

/** Opening a test's run: the run log is the owner's (collab/buildRights.ts), so a builder gets none. */
function useOpenRun(open: (runId: string) => void): ((runId: string) => void) | undefined {
    return useMayDo('run_log') ? open : undefined;
}

/** What the list area shows: loading, the failure to load, the triggers and checks beside the tests, the empty state or the list. */
function TestsBody({ q, tests, words, outcomes, openTest, canAdd, disabled, onOpen, onNew }: {
    q: ReturnType<typeof useAppTests>; tests: TestSummary[]; words: Record<string, string>; outcomes: Record<string, TestOutcome>;
    openTest: string | null; canAdd: boolean; disabled: boolean; onOpen: (id: string) => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    return (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {q.isLoading ? <p className="p-2 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.loading', 'Loading…')}</p> : null}
            {q.isError ? <p className="p-2 text-sm text-[var(--ui-danger)]" role="alert">{t('studio_tests.load_failed', 'The tests could not be loaded.')}</p> : null}
            <TriggerFindings data={q.data} />
            <TableChecks lines={q.data?.checks} />
            {q.isSuccess && !tests.length ? <TestsEmpty canAdd={canAdd} disabled={disabled} onNew={onNew} /> : null}
            {tests.length ? <TestsList tests={tests} words={words} outcomes={outcomes} openTest={openTest} onOpen={onOpen} /> : null}
        </div>
    );
}

function TestsPane({ appId, actionIds, disabled = false, api = testsApi, runs = runsApi, rows }: TestsViewProps) {
    const { t } = useTranslation();
    const q = useAppTests(api, appId);
    const run = useRunTests(api, appId);
    const [openTest, setOpenTest] = useState<string | null>(null);
    // The run that is open, and the test it was opened from: its failed checks show above the run.
    const [openRun, setOpenRun] = useState<{ runId: string; testId: string | null } | null>(null);
    const [cache, setOutcomes] = useState<Record<string, TestOutcome>>({});
    const outcomes = currentOutcomes(q.data, cache);
    const runTests = (only?: string[]) => run.mutate(only, {
        onSuccess: (out) => {
            setOutcomes((prev) => ({ ...prev, ...indexOutcomes(out.tests, out.releaseId) }));
            // Run all says how it ended; the list shows when each test last ran.
            if (!only) (out.summary.passed === out.summary.total ? toast.success : toast.error)(runAllSentence(out.summary, t));
        },
        onError: (e) => toast.error(testErrorText(e, t, t('studio_tests.run_failed', 'The tests could not be run.'))),
    });
    const definition = useOptionalAppEditor()?.definition;
    const { actions, words } = actionsOfList(q.data, t);
    const onOpenRun = useOpenRun((runId) => { setOpenRun({ runId, testId: openTest === NEW_TEST ? null : openTest }); setOpenTest(null); });
    const tests = q.data?.tests ?? [];
    const { components: targets, screens, personas, data, kinds, canAdd } = whatCanBeTested(q.data, actionIds);
    const components = targets.map(c => {
        const label = visualComponentName(definition, c.name, t);
        if (!label) return c;
        words[`component:${c.name}`] = label;
        return { ...c, label };
    });

    if (openRun) return <OpenRun appId={appId} runs={runs} openRun={openRun} tests={tests} outcomes={outcomes} words={words} onBack={() => setOpenRun(null)} />;
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            {tests.length ? (
                <TestsHeader data={q.data} outcomes={outcomes} running={run.isPending} disabled={disabled} canAdd={canAdd} onRunAll={() => runTests()} onNew={() => setOpenTest(NEW_TEST)} />
            ) : null}
            <TestsBody
                q={q} tests={tests} words={words} outcomes={outcomes} openTest={openTest} canAdd={canAdd} disabled={disabled}
                onOpen={setOpenTest} onNew={() => setOpenTest(NEW_TEST)}
            />
            <TestDetail
                api={api} appId={appId} testId={openTest} actionIds={actionIds} actions={actions} words={words} rows={rows} components={components} screens={screens} personas={personas} data={data} kinds={kinds}
                outcome={openTest ? outcomes[openTest] ?? null : null} running={run.isPending} disabled={disabled}
                onRun={(id) => runTests([id])} onClose={() => setOpenTest(null)}
                onOpenRun={onOpenRun} onCreated={setOpenTest}
            />
        </div>
    );
}

/** A run a test opened, in the view itself, with the test's failed checks above it. */
function OpenRun({ appId, runs, openRun, tests, outcomes, words, onBack }: {
    appId: string; runs: RunsApi; openRun: { runId: string; testId: string | null }; tests: TestSummary[];
    outcomes: Record<string, TestOutcome>; words: ReturnType<typeof actionsOfList>['words']; onBack: () => void;
}) {
    const { t } = useTranslation();
    const from = tests.find((x) => x.id === openRun.testId) ?? null;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            {from ? <RunOfTest test={from} outcome={outcomes[from.id] ?? null} /> : null}
            <RunDetail api={runs} appId={appId} runId={openRun.runId} onBack={onBack} backLabel={t('studio_tests.back_to_tests', 'Back to the tests')} actionWords={words} />
        </div>
    );
}

/** What the draft's record triggers say about each other and their actions: one line each, in words. */
function TriggerFindings({ data }: { data: TestsList | undefined }) {
    const { t } = useTranslation();
    const findings: TriggerFinding[] = data?.triggerFindings ?? [];
    if (!findings.length) return null;
    return (
        <section className="mb-2 flex flex-col gap-1 rounded-md border border-[var(--border-default)] px-3 py-2 text-xs" data-testid="trigger-findings">
            <p className="font-medium text-[var(--text-primary)]">{t('studio_tests.trigger_findings', 'About the triggers of this app')}</p>
            <ul className="flex flex-col gap-0.5 text-[var(--text-secondary)]">
                {findings.map((f, i) => <li key={i} className="break-words">{t(f.key, f.text, f.values)}</li>)}
            </ul>
        </section>
    );
}

/**
 * Above the run a test opened: whether the test held on it. A run can end well while a check of the
 * test did not hold; then this says so, with each check that failed in words.
 */
function RunOfTest({ test, outcome }: { test: TestSummary; outcome: TestOutcome | null }) {
    const { t } = useTranslation();
    const status = outcome?.status ?? test.status;
    if (status === 'passed' || status === 'not_run') return null;
    const lines = outcomeLines(outcome, t);
    return (
        <section className="mx-4 mt-3 flex flex-col gap-1 rounded-md border border-[var(--border-default)] px-3 py-2 text-xs" data-testid="run-of-test">
            <p className="text-[var(--text-primary)]">
                {status === 'failed'
                    ? t('studio_tests.run_of_failed_test', 'The test “{name}” failed on this run: the run itself may end well, but what the test expects did not hold.', { name: test.name })
                    : t('studio_tests.run_of_broken_test', 'The test “{name}” did not run to its checks on this run.', { name: test.name })}
            </p>
            {lines.length ? (
                <ul className="flex flex-col gap-0.5 text-[var(--ui-danger)]">{lines.map((line, i) => <li key={i} className="break-words">{line}</li>)}</ul>
            ) : <p className="text-[var(--text-secondary)]">{t('studio_tests.run_of_test_rerun', 'Run the test again to see which check failed.')}</p>}
        </section>
    );
}

/** How many sources, recipes and measures have a confirmed test: one line each, for those the app has. */
function DataCoverage({ coverage }: { coverage: NonNullable<TestsList['coverage']['data']> | undefined }) {
    const { t } = useTranslation();
    if (!coverage) return null;
    const lines = [
        { id: 'sources', count: coverage.sources, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_sources', '{covered} of {total} sources covered by a confirmed test', c) },
        { id: 'recipes', count: coverage.recipes, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_recipes', '{covered} of {total} recipes covered by a confirmed test', c) },
        { id: 'measures', count: coverage.measures, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_measures', '{covered} of {total} measures covered by a confirmed test', c) },
    ].filter((l) => l.count.total > 0);
    return <>{lines.map((l) => <span key={l.id} className="text-xs text-[var(--text-tertiary)]" data-testid={`tests-coverage-${l.id}`}>{l.text(l.count)}</span>)}</>;
}

function TestsHeader({ data, outcomes, running, disabled, canAdd, onRunAll, onNew }: {
    data: TestsList | undefined; outcomes: Record<string, TestOutcome>; running: boolean; disabled: boolean; canAdd: boolean; onRunAll: () => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    const mayRun = useMayDo('tests_run');
    const tests = data?.tests ?? [];
    const passed = tests.filter((x) => shownStatus(x, outcomes) === 'passed').length;
    const ran = tests.filter((x) => shownStatus(x, outcomes) !== 'not_run').length;
    const actions = data?.coverage.actions;
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-default)] px-4 py-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_tests.title', 'Tests')}</h2>
            {running ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]" role="status" data-testid="tests-running">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    {t('studio_tests.running_all', 'The tests run…')}
                </span>
            ) : (
                <span className="text-xs text-[var(--text-secondary)]" data-testid="tests-summary">
                    {ran || tests.some(x => x.stale) ? t('studio_tests.summary', '{passed} of {total} pass', { passed, total: tests.length }) : t('studio_tests.summary_none_ran', 'Not run yet')}
                </span>
            )}
            {actions?.total ? (
                <span className="text-xs text-[var(--text-tertiary)]" data-testid="tests-coverage">
                    {t('studio_tests.coverage_line', '{covered} of {total} actions covered by a confirmed test', { covered: actions.covered, total: actions.total })}
                </span>
            ) : null}
            <DataCoverage coverage={data?.coverage.data} />
            <div className="ml-auto flex items-center gap-2">
                <Button size="sm" icon={Plus} onClick={onNew} disabled={disabled || !canAdd}>{t('studio_tests.add', 'New test')}</Button>
                {mayRun
                    ? <Button size="sm" variant="primary" icon={Play} onClick={onRunAll} busy={running} disabled={disabled}>{t('studio_tests.run_all', 'Run all')}</Button>
                    : <OwnerPart text={runOwnerOnly(t)} />}
            </div>
        </div>
    );
}

function TestsEmpty({ canAdd, disabled, onNew }: { canAdd: boolean; disabled: boolean; onNew: () => void }) {
    const { t } = useTranslation();
    if (!canAdd) {
        return <EmptyState icon={FlaskConical} title={t('studio_tests.empty_title', 'No tests yet')} message={t('studio_tests.no_actions', 'This app has no actions yet. Add an action first; a test runs one.')} />;
    }
    return (
        <EmptyState
            icon={FlaskConical}
            title={t('studio_tests.empty_title', 'No tests yet')}
            message={t('studio_tests.empty_desc', 'A test runs an action in a test copy of the app: it starts from your test data, rows are written only in that copy, nothing is sent, and outside services answer with the mock you give. Save one to keep a check you can repeat.')}
            action={<Button variant="primary" icon={Plus} onClick={onNew} disabled={disabled}>{t('studio_tests.add', 'New test')}</Button>}
        />
    );
}

const KIND_WORD: Record<string, [string, string]> = {
    action: ['studio_tests.kind_action', 'Action'],
    trigger: ['studio_tests.kind_trigger', 'Trigger'],
    public: ['studio_tests.kind_public', 'Public'],
    access: ['studio_tests.kind_access', 'Access'],
    component: ['studio_tests.kind_component', 'Code component'],
    screen: ['studio_tests.kind_screen', 'Screen'],
    load: ['studio_tests.kind_load', 'Load of a source'],
    recipe: ['studio_tests.kind_recipe', 'Recipe of a table'],
    measure: ['studio_tests.kind_measure', 'Measure'],
};

function TestsList({ tests, words, outcomes, openTest, onOpen }: {
    tests: TestSummary[]; words: Record<string, string>; outcomes: Record<string, TestOutcome>; openTest: string | null; onOpen: (id: string) => void;
}) {
    const { t, locale } = useTranslation();
    return (
        <div role="list" aria-label={t('studio_tests.list_aria', 'Tests of this app')} className="flex flex-col">
            {tests.map((test) => {
                const status = shownStatus(test, outcomes);
                const [kindKey, kindEnglish] = KIND_WORD[test.kind] ?? [null, test.kind];
                const visual = test.kind === 'component' && words[`component:${test.target.component}`];
                return (
                    <div role="listitem" key={test.id} data-testid="test-row" data-status={status}>
                        <ListRow
                            icon={FlaskConical}
                            title={test.name}
                            meta={metaLine(test, t, testAbout(test, words, t), locale)}
                            selected={openTest === test.id}
                            onOpen={() => onOpen(test.id)}
                            trailing={(
                                <>
                                    <Tag label={visual ? visualKind(t) : kindKey ? t(kindKey, kindEnglish) : kindEnglish} />
                                    <StatusPill status={pillOf(status)} label={statusWord(status, t, test.stale)} />
                                </>
                            )}
                        />
                    </div>
                );
            })}
        </div>
    );
}

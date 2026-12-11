/**
 * The Tests view of the editor (a header segment, in place of the canvas): the app's saved tests
 * with their status, kind and coverage, Run all, a new test, and a test's detail on the right
 * (TestDetail). A run opens in the view itself (RunDetail), with the way back to the tests. The
 * apis are injectable (tests).
 */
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
import type { RowsApi } from './RowPicker';
import type { TestOutcome, TestsApi, TestsList, TestSummary } from './testsApi';
import { testsApi, useAppTests, useRunTests } from './testsApi';
import { indexOutcomes, metaLine, outcomeLines, pillOf, runAllSentence, runOwnerOnly, shownStatus, statusWord } from './testsModel';
import { actionsOfList, testAbout, testErrorText } from './actionWords';
import { useMayDo } from '../collab/buildRights';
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
}

/** Opening a test's run: the run log is the owner's (collab/buildRights.ts), so a builder gets none. */
function useOpenRun(open: (runId: string) => void): ((runId: string) => void) | undefined {
    return useMayDo('run_log') ? open : undefined;
}

export default function TestsView({ appId, actionIds, disabled = false, api = testsApi, runs = runsApi, rows }: TestsViewProps) {
    const { t } = useTranslation();
    const q = useAppTests(api, appId);
    const run = useRunTests(api, appId);
    const [openTest, setOpenTest] = useState<string | null>(null);
    // The run that is open, and the test it was opened from: its failed checks show above the run.
    const [openRun, setOpenRun] = useState<{ runId: string; testId: string | null } | null>(null);
    const [outcomes, setOutcomes] = useState<Record<string, TestOutcome>>({});
    const runTests = (only?: string[]) => run.mutate(only, {
        onSuccess: (out) => {
            setOutcomes((prev) => ({ ...prev, ...indexOutcomes(out.tests) }));
            // Run all says how it ended; the list shows when each test last ran.
            if (!only) (out.summary.passed === out.summary.total ? toast.success : toast.error)(runAllSentence(out.summary, t));
        },
        onError: (e) => toast.error(testErrorText(e, t, t('studio_tests.run_failed', 'The tests could not be run.'))),
    });
    const { actions, words } = actionsOfList(q.data, t);
    const onOpenRun = useOpenRun((runId) => { setOpenRun({ runId, testId: openTest === NEW_TEST ? null : openTest }); setOpenTest(null); });
    const tests = q.data?.tests ?? [];

    if (openRun) return <OpenRun runs={runs} appId={appId} open={openRun} tests={tests} outcomes={outcomes} words={words} onBack={() => setOpenRun(null)} />;
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="tests">
            {tests.length ? (
                <TestsHeader data={q.data} outcomes={outcomes} running={run.isPending} disabled={disabled} canAdd={actionIds.length > 0} onRunAll={() => runTests()} onNew={() => setOpenTest(NEW_TEST)} />
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {q.isLoading ? <p className="p-2 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.loading', 'Loading…')}</p> : null}
                {q.isError ? <p className="p-2 text-sm text-[var(--ui-danger)]" role="alert">{t('studio_tests.load_failed', 'The tests could not be loaded.')}</p> : null}
                {q.isSuccess && !tests.length ? <TestsEmpty canAdd={actionIds.length > 0} disabled={disabled} onNew={() => setOpenTest(NEW_TEST)} /> : null}
                {tests.length ? <TestsList tests={tests} words={words} outcomes={outcomes} openTest={openTest} onOpen={setOpenTest} /> : null}
            </div>
            <TestDetail
                api={api} appId={appId} testId={openTest} actionIds={actionIds} actions={actions} words={words} rows={rows}
                outcome={openTest ? outcomes[openTest] ?? null : null} running={run.isPending} disabled={disabled}
                onRun={(id) => runTests([id])} onClose={() => setOpenTest(null)}
                onOpenRun={onOpenRun} onCreated={setOpenTest}
            />
        </div>
    );
}

/** The run a test opened, and above it whether the test held on that run. */
function OpenRun({ runs, appId, open, tests, outcomes, words, onBack }: {
    runs: NonNullable<TestsViewProps['runs']>; appId: string; open: { runId: string; testId: string | null }; tests: TestSummary[];
    outcomes: Record<string, TestOutcome>; words: Record<string, string>; onBack: () => void;
}) {
    const { t } = useTranslation();
    const from = tests.find((x) => x.id === open.testId) ?? null;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto" data-editor-view="tests">
            {from ? <RunOfTest test={from} outcome={outcomes[from.id] ?? null} /> : null}
            <RunDetail api={runs} appId={appId} runId={open.runId} onBack={onBack} backLabel={t('studio_tests.back_to_tests', 'Back to the tests')} actionWords={words} />
        </div>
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
                    {ran ? t('studio_tests.summary', '{passed} of {total} pass', { passed, total: tests.length }) : t('studio_tests.summary_none_ran', 'Not run yet')}
                </span>
            )}
            {actions?.total ? (
                <span className="text-xs text-[var(--text-tertiary)]" data-testid="tests-coverage">
                    {t('studio_tests.coverage_line', '{covered} of {total} actions covered by a confirmed test', { covered: actions.covered, total: actions.total })}
                </span>
            ) : null}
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
            message={t('studio_tests.empty_desc', 'A test runs an action in a closed world: nothing is sent, nothing is written, and outside services answer with the mock you give. Save one to keep a check you can repeat.')}
            action={<Button variant="primary" icon={Plus} onClick={onNew} disabled={disabled}>{t('studio_tests.add', 'New test')}</Button>}
        />
    );
}

const KIND_WORD: Record<string, [string, string]> = { action: ['studio_tests.kind_action', 'Action'] };

function TestsList({ tests, words, outcomes, openTest, onOpen }: {
    tests: TestSummary[]; words: Record<string, string>; outcomes: Record<string, TestOutcome>; openTest: string | null; onOpen: (id: string) => void;
}) {
    const { t, locale } = useTranslation();
    return (
        <div role="list" aria-label={t('studio_tests.list_aria', 'Tests of this app')} className="flex flex-col">
            {tests.map((test) => {
                const status = shownStatus(test, outcomes);
                const [kindKey, kindEnglish] = KIND_WORD[test.kind] ?? [null, test.kind];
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
                                    <Tag label={kindKey ? t(kindKey, kindEnglish) : kindEnglish} />
                                    <StatusPill status={pillOf(status)} label={statusWord(status, t)} />
                                </>
                            )}
                        />
                    </div>
                );
            })}
        </div>
    );
}

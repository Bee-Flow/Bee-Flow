/**
 * The Tests view of the editor (a header segment, in place of the canvas): the app's saved tests
 * with their status, kind and coverage, Run all, a new test, and a test's detail on the right
 * (TestDetail); next to them, as a tab, the test data the tests start from (TestDataTab). A run
 * opens in the view itself (RunDetail), with the way back to the tests. What the draft's record
 * triggers say about each other shows above the tests. The apis are injectable (tests).
 */
import TableChecks from './TableChecks';
import { FlaskConical, Plus, RefreshCw, SearchX } from 'lucide-react';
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
import type { TestOutcome, TestRunRequest, TestsApi, TestsList, TestsRun, TestSummary } from './testsApi';
import { runBody, testsApi, useAppTests, useRefreshTests, useRunTests } from './testsApi';
import { currentOutcomes, indexOutcomes, metaLine, outcomeLines, pillOf, runAllSentence, shownStatus, statusWord, storedIssue } from './testsModel';
import { actionsOfList, testAbout, testErrorText } from './actionWords';
import AskAiButton from '../inspector/AskAiButton';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { useMayDo } from '../collab/buildRights';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { visualComponentName, visualKind } from '../editor/visualIdentity';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import TestDataTab from './TestDataTab';
import type { TestDataApi } from './testDataApi';
import type { TriggerFinding } from './testsApi';
import { IconButton } from '@/ui/IconButton';
import { TestsHeader } from './TestsHeader';
import { TestFilters, RoundNotice } from './TestFilters';
import { allTests, kindWord, roundIsCurrent, selectForView } from './testSelection';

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
    const refresh = useRefreshTests(props.appId);
    const items = [
        { id: 'tests' as const, label: t('studio_tests.tab_tests', 'Tests') },
        { id: 'data' as const, label: t('studio_tests.tab_data', 'Test data') },
    ];
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="tests">
            <div className="flex items-center gap-2 px-2 pt-2">
                <Tabs items={items} value={pane} onChange={setPane} label={t('studio_tests.tabs', 'Tests and test data')} idPrefix="tests-pane" className="min-w-0 flex-1" />
                {pane === 'tests' ? <IconButton icon={RefreshCw} label={t('studio_tests.refresh', 'Refresh tests and results')} onClick={() => void refresh()} disabled={props.disabled} /> : null}
            </div>
            <div id={tabPanelId('tests-pane', pane)} role="tabpanel" aria-labelledby={tabId('tests-pane', pane)} className="flex min-h-0 flex-1 flex-col">
                {pane === 'tests' ? <TestsPane key={props.appId} {...props} /> : <TestDataTab appId={props.appId} disabled={props.disabled} api={props.testData} />}
            </div>
        </div>
    );
}

/** Opening a test's run: the run log is the owner's (collab/buildRights.ts), so a builder gets none. */
type OpenLog = (runId: string, outcome?: TestOutcome) => void;
type OpenedLog = { runId: string; testId: string | null; outcome?: TestOutcome };
function useOpenRun(open: OpenLog): OpenLog | undefined {
    return useMayDo('run_log') ? open : undefined;
}

/** What the list area shows: loading, the failure to load, the triggers and checks beside the tests, the empty state or the list. */
function TestsBody({ q, tests, words, outcomes, openTest, canAdd, disabled, onOpen, onNew }: {
    q: ReturnType<typeof useAppTests>; tests: TestSummary[]; words: Record<string, string>; outcomes: Record<string, TestOutcome>;
    openTest: string | null; canAdd: boolean; disabled: boolean; onOpen: (id: string) => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    return (
        <div className="p-2">
            {q.isLoading ? <p className="p-2 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.loading', 'Loading…')}</p> : null}
            {q.isError ? <p className="p-2 text-sm text-[var(--ui-danger)]" role="alert">{t('studio_tests.load_failed', 'The tests could not be loaded.')}</p> : null}
            <TriggerFindings data={q.data} />
            <TableChecks lines={q.data?.checks} />
            {q.isSuccess && !q.data.tests.length ? <TestsEmpty canAdd={canAdd} disabled={disabled} onNew={onNew} /> : null}
            {q.data?.tests.length && !tests.length ? (
                <EmptyState icon={SearchX} title={t('studio_tests.no_matches', 'No matching tests')} message={t('studio_tests.no_matches_hint', 'Change the filters or clear your search to see more tests.')} />
            ) : null}
            {tests.length ? <TestsList tests={tests} words={words} outcomes={outcomes} openTest={openTest} onOpen={onOpen} /> : null}
        </div>
    );
}

function useRounds(api: TestsApi, appId: string, data?: TestsList) {
    const { t } = useTranslation();
    const run = useRunTests(api, appId);
    const [cache, setOutcomes] = useState<Record<string, TestOutcome>>({});
    const [last, setLast] = useState<TestsRun | null>(null);
    const notice = last && roundIsCurrent(last, data?.tests ?? [], data?.releaseId) ? last : null;
    const runTests = (request?: TestRunRequest, selection = false) => {
        setLast(null);
        const guarded = data?.releaseId ? runBody(request, data) : request;
        run.mutate(guarded, {
            onSuccess: out => {
                setOutcomes(prev => ({ ...prev, ...indexOutcomes(out.tests, out.releaseId, out.roundId) }));
                if (!request && out.ok && out.verdict === 'passed' && out.summary.total) toast.success(runAllSentence(out.summary, t));
                else if (selection || !Array.isArray(request)) setLast(out);
            },
            onError: e => toast.error(testErrorText(e, t, t('studio_tests.run_failed', 'The tests could not be run.'))),
        });
    };
    return { run, outcomes: currentOutcomes(data, cache), runTests, notice, dismiss: () => setLast(null) };
}

function TestsPane({ appId, actionIds, disabled = false, api = testsApi, runs = runsApi, rows }: TestsViewProps) {
    const { t } = useTranslation();
    const q = useAppTests(api, appId, true);
    const [filters, setFilters] = useState(allTests);
    const { run, outcomes, runTests, notice, dismiss } = useRounds(api, appId, q.data);
    const [openTest, setOpenTest] = useState<string | null>(null);
    // The run that is open, and the test it was opened from: its failed checks show above the run.
    const [openRun, setOpenRun] = useState<OpenedLog | null>(null);
    const definition = useOptionalAppEditor()?.definition;
    const { actions, words } = actionsOfList(q.data, t);
    const onOpenRun = useOpenRun((runId, outcome) => { setOpenRun({ runId, outcome, testId: openTest === NEW_TEST ? null : openTest }); setOpenTest(null); });
    const tests = q.data?.tests ?? [];
    const { components: targets, screens, personas, data, kinds, canAdd } = whatCanBeTested(q.data, actionIds);
    const components = targets.map(c => {
        const label = visualComponentName(definition, c.name, t);
        if (!label) return c;
        words[`component:${c.name}`] = label;
        return { ...c, label };
    });

    const selection = selectForView(tests, filters, outcomes, words, t);
    if (openRun) return <OpenRun appId={appId} runs={runs} openRun={openRun} tests={tests} outcomes={outcomes} words={words} onBack={() => setOpenRun(null)} />;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            {tests.length ? (
                <>
                    <TestsHeader data={q.data} outcomes={outcomes} running={run.isPending} disabled={disabled} canAdd={canAdd}
                        onRunAll={() => runTests()} onQuick={() => runTests({ tier: 'fast' })} onNew={() => setOpenTest(NEW_TEST)} />
                    <TestFilters selection={selection} filters={filters} onChange={setFilters} disabled={disabled || run.isPending} onRun={request => runTests(request, true)} />
                    {notice ? <RoundNotice round={notice} onDismiss={dismiss} onIssues={() => setFilters({ ...allTests, group: 'issues' })} /> : null}
                </>
            ) : null}
            <TestsBody
                q={q} tests={selection.visible} words={words} outcomes={outcomes} openTest={openTest} canAdd={canAdd} disabled={disabled}
                onOpen={setOpenTest} onNew={() => setOpenTest(NEW_TEST)}
            />
            <TestDetail
                api={api} appId={appId} testId={openTest} actionIds={actionIds} actions={actions} words={words} rows={rows} components={components} screens={screens} personas={personas} data={data} kinds={kinds} scenarios={q.data?.scenarios}
                outcome={openTest ? outcomes[openTest] ?? null : null} running={run.isPending} disabled={disabled}
                onRun={(id) => runTests([id])} onClose={() => setOpenTest(null)}
                onOpenRun={onOpenRun} onCreated={setOpenTest}
            />
        </div>
    );
}

/** A run a test opened, in the view itself, with the test's failed checks above it. */
function OpenRun({ appId, runs, openRun, tests, outcomes, words, onBack }: {
    appId: string; runs: RunsApi; openRun: OpenedLog; tests: TestSummary[];
    outcomes: Record<string, TestOutcome>; words: ReturnType<typeof actionsOfList>['words']; onBack: () => void;
}) {
    const { t } = useTranslation();
    const from = tests.find((x) => x.id === openRun.testId) ?? null;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            {from ? <RunOfTest test={from} outcome={openRun.outcome ?? outcomes[from.id] ?? null} /> : null}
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

function TestsEmpty({ canAdd, disabled, onNew }: { canAdd: boolean; disabled: boolean; onNew: () => void }) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const ask = chrome?.hasAssistant === false ? undefined : chrome?.askAi;
    const draft = () => ask?.(t('studio_tests.first_draft', 'Suggest a test for the main task in this app and one for when something goes wrong. Use fictional examples. Explain what each test checks and what the app still needs. Wait for my approval before making changes.'));
    const controls = canAdd || ask ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
            {canAdd && <Button variant="primary" icon={Plus} onClick={onNew} disabled={disabled}>{t('studio_tests.add', 'New test')}</Button>}
            {ask && <AskAiButton disabled={disabled} onClick={draft}>{t('studio_tests.first_ai', 'Suggest tests')}</AskAiButton>}
        </div>
    ) : undefined;
    return (
        <EmptyState
            icon={FlaskConical}
            title={t('studio_tests.empty_title', 'No tests yet')}
            message={canAdd
                ? t('studio_tests.first_choices', 'Check a user journey, a calculation or a permission with repeatable examples. Use test data to keep real records unchanged.')
                : t('studio_tests.first_missing', 'Start by adding something to check, such as a screen, an action or a calculation. You can then save a test and repeat it after each change.')}
            action={controls}
        />
    );
}

function TestsList({ tests, words, outcomes, openTest, onOpen }: {
    tests: TestSummary[]; words: Record<string, string>; outcomes: Record<string, TestOutcome>; openTest: string | null; onOpen: (id: string) => void;
}) {
    const { t, locale } = useTranslation();
    return (
        <div role="list" aria-label={t('studio_tests.list_aria', 'Tests of this app')} className="flex flex-col">
            {tests.map((test) => {
                const status = shownStatus(test, outcomes);
                const issue = outcomeLines(outcomes[test.id], t)[0] ?? storedIssue(test, t);
                const visual = test.kind === 'component' && words[`component:${test.target.component}`];
                return (
                    <div role="listitem" key={test.id} data-testid="test-row" data-status={status}>
                        <ListRow
                            icon={FlaskConical}
                            title={test.name} wrapTitle
                            meta={metaLine(test, t, testAbout(test, words, t), locale)}
                            selected={openTest === test.id}
                            onOpen={() => onOpen(test.id)}
                            trailing={(
                                <span className="flex flex-col-reverse items-end gap-x-2 gap-y-1 sm:flex-row sm:items-center">
                                    <Tag label={visual ? visualKind(t) : kindWord(test.kind, t)} />
                                    <StatusPill status={pillOf(status)} label={statusWord(status, t, test.stale)} />
                                </span>
                            )}
                        />
                        {issue ? <p className="mb-1 line-clamp-3 break-words pr-3 pl-11 text-xs text-[var(--ui-danger)]" title={issue}>{issue}</p> : null}
                    </div>
                );
            })}
        </div>
    );
}

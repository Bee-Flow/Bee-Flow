import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import { StatusPill } from '@/ui/StatusPill';
import { useMayDo } from '../collab/buildRights';
import { stepLabel } from '../runs/runsModel';
import { isObject } from '../state/actionSteps';
import { outcomeLines, pillOf, statusWord, issueText } from './testsModel';
import type { PastOutcome, PastRun, TestOutcome, TestsApi } from './testsApi';
import { refreshWhenReturning } from './testsApi';

type Open = { onOpenRun?: (runId: string, outcome?: TestOutcome) => void };
type Props = Open & { api: TestsApi; appId: string; testId: string };
const hidden = (value: unknown) => isObject(value) && value.redacted === true;

function visibleOutcome(test: PastOutcome, t: TranslateFn): TestOutcome {
    const visible = (v: unknown) => hidden(v) ? t('studio_tests.history_private', 'private value') : v;
    const failures = test.failures.map(f => ({ ...f, expected: visible(f.expected), actual: visible(f.actual) }));
    const issue = issueText(test.code, t);
    return { ...test, name: t('studio_tests.history_title', 'Test run history'), _fixHint: undefined, error: issue ?? undefined, failures };
}

function stepStatus(status: string, t: TranslateFn) {
    if (status === 'not_run') return statusWord('not_run', t);
    if (status === 'ok') return t('studio_tests.step_done', 'Completed');
    if (status === 'skipped') return t('studio_tests.step_skip', 'Skipped');
    if (status === 'refused') return t('studio_tests.step_refused', 'Refused');
    if (status === 'deferred') return t('studio_tests.step_wait', 'Deferred');
    return statusWord('error', t);
}

function RunNotes({ result }: { result: PastOutcome }) {
    const { t } = useTranslation();
    const { currentRevision, wasStatus, captured } = result;
    const privateValues = result.failures.some(f => hidden(f.actual) || hidden(f.expected));
    const simulated = captured && (captured.sent || captured.effects || captured.wouldWrite);
    return (
        <>
            {currentRevision && currentRevision !== result.revision && (
                <p>{t('studio_tests.history_newer', 'This test has since changed. The current version is {revision}.', { revision: currentRevision })}</p>
            )}
            {wasStatus && wasStatus !== result.status && (
                <p>{t('studio_tests.history_previous', 'Previous result · {status}', { status: statusWord(wasStatus, t) })}</p>
            )}
            {result.retried && <p>{t('studio_tests.history_retried', 'The test was retried after reaching a limit.')}</p>}
            {!!simulated && captured && (
                <p>{t('studio_tests.history_simulated', 'Simulated · Emails ({sent}) · Data changes ({wouldWrite}) · Other actions ({effects})', captured)}</p>
            )}
            {privateValues && <p>{t('studio_tests.history_hidden', 'Some values are hidden for privacy. Run the test again to check the current values.')}</p>}
        </>
    );
}

function stepText(step: PastOutcome['steps'][number], t: TranslateFn) {
    return [
        stepStatus(step.status, t),
        step.mocked && t('studio_tests.history_mocked', 'Simulated'),
        step.handled && t('studio_tests.history_handled', 'Error handled'),
        step.attempts && step.attempts > 1 && t('studio_tests.history_attempts', '{n} attempts', { n: step.attempts }),
        step.ms !== undefined && t('studio_tests.elapsed', '{ms} ms', { ms: step.ms }),
    ].filter(Boolean).join(' · ');
}

function Result({ result, run, onOpenRun }: Open & { result: PastOutcome; run: PastRun }) {
    const { t } = useTranslation();
    const outcome = visibleOutcome(result, t);
    const lines = outcomeLines(outcome, t);
    const { runId } = result;
    return (
        <div className="flex flex-col gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={pillOf(result.status)} label={statusWord(result.status, t)} />
                <span>{t('studio_tests.history_revision', 'Test revision {revision} · {ms} ms', { revision: result.revision, ms: result.ms })}</span>
                {run.definitionVersion !== undefined && <span>{t('studio_tests.history_draft', 'App version {version}', { version: run.definitionVersion })}</span>}
            </div>
            {lines.length > 0 && <ul className="space-y-1 text-[var(--ui-danger)]">
                {lines.map((text, i) => <li key={i} className="break-words">{text}</li>)}
            </ul>}
            <RunNotes result={result} />
            {result.steps.length > 0 && (
                <ol className="divide-y divide-[var(--ui-border)]">
                    {result.steps.map((step, i) => (
                        <li key={i} className="flex flex-wrap items-baseline justify-between gap-1 py-1">
                            <span className="break-words" title={step.path}>{stepLabel({ ...step, iteration: step.iteration ?? null }, t)}</span>
                            <span>{stepText(step, t)}</span>
                        </li>
                    ))}
                </ol>
            )}
            {(result.stepsTruncated || result.failuresOmitted > 0) && <span>{t('studio_tests.history_truncated', 'Only part of this long result was saved.')}</span>}
            {runId && onOpenRun && <Button size="sm" className="self-start" onClick={() => onOpenRun(runId, outcome)}>{t('studio_tests.history_action', 'View action log')}</Button>}
        </div>
    );
}

function PastRuns({ api, appId, testId, onOpenRun }: Props) {
    const { t, locale } = useTranslation();
    const { client, attached } = useOptionalQueryClient();
    const [selected, choose] = useState('');
    const key = ['studio-test-history', appId, testId];
    const list = useQuery({
        queryKey: key, queryFn: () => api.history!(appId, testId), enabled: attached, retry: false, ...refreshWhenReturning,
    }, client);
    const runs = list.data?.runs ?? [];
    const run = runs.find(r => r.roundId === selected) ?? runs[0];
    const detail = useQuery({
        queryKey: [...key, run?.roundId], queryFn: () => api.result!(appId, testId, run.roundId),
        enabled: attached && !!run, retry: false, ...refreshWhenReturning,
    }, client);
    const failed = t('studio_tests.history_failed', 'Could not load the saved result. Reopen the history to try again.');
    const loading = t('studio_tests.loading', 'Loading…');
    if (list.isError) return <p role="alert">{failed}</p>;
    if (list.isPending) return <p role="status">{loading}</p>;
    if (!run) return <p>{t('studio_tests.history_empty', 'There are no saved results for this test yet.')}</p>;
    const item = detail.data?.tests[0];
    return (
        <div className="mt-2 flex flex-col gap-3">
            <Select aria-label={t('studio_tests.history_pick', 'Choose a test run')} value={run.roundId} onChange={event => choose(event.target.value)}>
                {runs.map((r, i) => <option key={r.roundId} value={r.roundId}>
                    {runs.length - i} · {new Date(r.finishedAt).toLocaleString(locale)} · {statusWord(r.status, t)}
                </option>)}
            </Select>
            {item ? <Result result={item} run={run} onOpenRun={onOpenRun} />
                : <p role={detail.isPending ? 'status' : 'alert'}>{detail.isPending ? loading : failed}</p>}
        </div>
    );
}

/** Only an owner who opens this panel requests the retained results. */
export function TestHistory(props: Props) {
    const { t } = useTranslation();
    const [open, show] = useState(false);
    const allowed = useMayDo('run_log');
    if (!allowed || !props.api.history || !props.api.result) return null;
    return (
        <details className="text-xs text-[var(--ui-text-muted)]" onToggle={e => show(e.currentTarget.open)}>
            <summary className="cursor-pointer font-medium">{t('studio_tests.history_title', 'Test run history')}</summary>
            {open && <PastRuns {...props} />}
        </details>
    );
}

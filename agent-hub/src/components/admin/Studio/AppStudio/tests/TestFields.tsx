/**
 * The parts of a test's form in the detail panel (TestDetail): the action it runs, its name, the
 * sentence that says what it protects (with the inline Confirm), the test itself as JSON, and its
 * last run with the way to the run's steps.
 */
import { Check } from 'lucide-react';
import { useId } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { StatusPill } from '@/ui/StatusPill';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { FIELD, Select, TextField } from '@/ui/fields';
import type { TestOutcome, TestSummary } from './testsApi';
import { storedIssue, lookWaits, outcomeLines, pillOf, statusWord } from './testsModel';

const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const HELP = 'text-xs text-[var(--ui-text-subtle)]';
const AREA = cx(
    'min-h-[14rem] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-2 font-mono text-[var(--ui-text)]',
    'disabled:cursor-not-allowed disabled:opacity-50',
    TEXT_XS, FOCUS_RING,
);

/** The action a new test runs, each by the words a person knows it by (./actionWords.ts), never its id. */
export function ActionField({ value, actionIds, words, onChange, disabled }: { value: string; actionIds: string[]; words: Record<string, string>; onChange: (v: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const id = useId();
    const unnamed = t('studio_tests.label_action', 'An action without a name');
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.field_action', 'Action')}</label>
            <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                {actionIds.map((a) => <option key={a} value={a}>{words[a] ?? unnamed}</option>)}
            </Select>
        </div>
    );
}

export function NameField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.field_name', 'Name')}</label>
            <TextField id={id} value={value} maxLength={80} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        </div>
    );
}

interface IntentFieldProps {
    value: string;
    onChange: (v: string) => void;
    disabled?: boolean;
    /** The saved test is confirmed with the sentence it has now. */
    confirmed?: boolean;
    /** Confirm the sentence (a saved test); absent for a new test, whose save confirms it. */
    onConfirm?: () => void;
    confirming?: boolean;
}

/** What the test protects, in one sentence: until a person confirms it, the test does not count as coverage. */
export function IntentField({ value, onChange, disabled, confirmed = false, onConfirm, confirming = false }: IntentFieldProps) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.field_intent', 'What it protects')}</label>
            <div className="flex items-start gap-2">
                <textarea id={id} rows={2} className={cx(FIELD, '!h-auto min-h-[var(--ui-height-control)] flex-1 resize-y py-2 field-sizing-content')}
                    value={value} maxLength={300} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, ' '))} />
                {onConfirm && !confirmed ? (
                    <Button size="sm" onClick={onConfirm} busy={confirming} disabled={disabled || !value.trim()}>{t('studio_tests.confirm', 'Confirm')}</Button>
                ) : null}
                {confirmed ? (
                    <span className="inline-flex shrink-0 items-center gap-1 pt-2 text-xs text-[var(--ui-text-muted)]" data-testid="test-confirmed">
                        <Check className="size-3.5" aria-hidden="true" />
                        {t('studio_tests.confirmed', 'Confirmed')}
                    </span>
                ) : null}
            </div>
            {/* The ask is gone once the sentence is there: confirmed, or written in a new test (its save confirms it).
                A saved test whose sentence nobody confirmed yet (AI-made, imported) asks to read it and confirm. */}
            {confirmed || (!onConfirm && value.trim()) ? null : (
                <p className={HELP} data-testid="intent-hint">
                    {onConfirm && value.trim()
                        ? t('studio_tests.confirm_read_hint', 'Read the sentence and confirm it: until then this test does not count as coverage.')
                        : t('studio_tests.confirm_hint', 'Say in one sentence what this test protects. Until you do, it does not count as coverage.')}
                </p>
            )}
        </div>
    );
}

export function SpecField({ value, onChange, disabled, help }: { value: string; onChange: (v: string) => void; disabled?: boolean; help?: string }) {
    const { t } = useTranslation();
    const id = useId();
    const helpId = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.field_spec', 'Test (JSON)')}</label>
            <textarea id={id} className={AREA} rows={14} spellCheck={false} value={value} disabled={disabled} aria-describedby={helpId} onChange={(e) => onChange(e.target.value)} />
            <p id={helpId} className={HELP}>
                {help ?? t('studio_tests.expect_help', 'scope is what the run starts with, mock answers a step that would reach outside Bee Flow, and expect is a list of { path, op, value }. A path starts at ok, stopped, vars, result, sent, wouldWrite or effects, or at a step (steps[0].result).')}
            </p>
        </div>
    );
}

/** The error of the form, under its fields. */
export function FormError({ message }: { message: string | null }) {
    if (!message) return null;
    return <p role="alert" className="text-xs text-[var(--ui-danger)]">{message}</p>;
}

/** What the last run says: a look that waits for approval (a waiting state), else what went wrong. */
function lastRunLines(test: TestSummary, outcome: TestOutcome | null, status: string, lookWaiting: boolean, t: TranslateFn): { waits: boolean; lines: string[] } {
    const waits = lookWaits(outcome) || (status === 'error' && lookWaiting && !outcome);
    const lines = outcomeLines(waits ? { id: test.id, name: test.name, status: 'error', code: 'no_baseline', failures: [] } : outcome, t);
    const issue = !lines.length && storedIssue(test, t);
    if (issue) lines.push(issue);
    return { waits, lines };
}

/** The last run of a saved test: its status, when, the way to its steps, and what went wrong. */
export function LastRun({ test, outcome, onOpenRun, lookWaiting = false }: {
    test: TestSummary; outcome: TestOutcome | null; onOpenRun?: (runId: string) => void;
    /** A screen test whose drawn look waits for a person's approval (read from its baseline): a waiting state, no error. */
    lookWaiting?: boolean;
}) {
    const { t, locale } = useTranslation();
    const status = outcome?.status ?? test.status;
    const runId = outcome?.runId ?? test.lastRunId;
    const { waits, lines } = lastRunLines(test, outcome, status, lookWaiting, t);
    return (
        <section className="flex flex-col gap-1" data-testid="test-last-run">
            <h3 className={LABEL}>{t('studio_tests.last_run', 'Last run')}</h3>
            <div className="flex flex-wrap items-center gap-2">
                {waits
                    ? <StatusPill status="waiting" label={t('studio_tests.status_look_waits', 'Waits for your approval')} />
                    : <StatusPill status={pillOf(status)} label={statusWord(status, t, test.stale)} />}
                <span className="text-xs text-[var(--ui-text-muted)]">
                    {test.lastRunAt ? new Date(test.lastRunAt).toLocaleString(locale) : t('studio_tests.never_run', 'Not run yet')}
                </span>
                {test.lastResult ? <span className={HELP}>{t('studio_tests.elapsed', '{ms} ms', { ms: test.lastResult.ms })}</span> : null}
                {runId && onOpenRun ? (
                    <button type="button" className="text-xs text-[var(--accent-primary)]" onClick={() => onOpenRun(runId)}>{t('studio_tests.open_run', 'Open the run')}</button>
                ) : null}
            </div>
            {test.stale ? (
                <p className={HELP}>{t('studio_release.stale_hint', 'This result does not cover the current app version. Run the test again to check it.')}</p>
            ) : null}
            {lines.length ? (
                <ul className={`flex flex-col gap-1 text-xs ${waits ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-danger)]'}`} data-testid="test-outcome-lines">
                    {lines.map((line, i) => <li key={i} className="break-words">{line}</li>)}
                </ul>
            ) : null}
        </section>
    );
}

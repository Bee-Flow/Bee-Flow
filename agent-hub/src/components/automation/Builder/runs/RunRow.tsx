import React from 'react';
import { offersFullRetry } from './retryPrompt';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunRowData } from '@/api/queries/automation/runs';
import {
    clockTime, formatSeconds, formatWaited, howStartedText, runSentence, runSubject, runTone, stepBars, stepsText, testLabel,
} from './runOutcome';
import RunStatusIcon, { StepBars } from './RunStatusIcon';
import { mayEditRun, mayStartRun, viewOnlyRunHint } from '@/api/queries/automation/runAccess';

interface RunRowProps {
    run: RunRowData;
    selected: boolean;
    first: boolean;
    onOpen: (runId: string) => void;
    onFix: (run: RunRowData) => void;
    onRetry: (run: RunRowData) => void;
    onRemind: (run: RunRowData) => void;
    busy?: boolean;
}

const LINK = 'underline underline-offset-2 hover:text-[var(--text-primary)] disabled:opacity-50';

/** One run in the list: what it did in a sentence, and what you can do next. */
export default function RunRow({ run, selected, first, onOpen, onFix, onRetry, onRemind, busy = false }: RunRowProps) {
    const { t, locale } = useTranslation();
    const tone = runTone(run);
    const sentence = runSentence(t, run);
    const steps = stepsText(t, run);
    const test = testLabel(t, run, true);

    const { actions, factText } = rowActions({ run, busy, onFix, onRetry, onRemind }, t, steps);

    return (
        <div
            role="listitem"
            data-run-id={run.id}
            aria-current={selected || undefined}
            onClick={() => onOpen(run.id)}
            className={`px-4 py-3 grid grid-cols-[22px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 cursor-pointer text-xs ${
                first ? '' : 'border-t border-[var(--border-default)]'
            } ${selected
                ? 'bg-[color-mix(in_srgb,var(--type-ai)_7%,transparent)] shadow-[inset_3px_0_0_var(--accent-primary)]'
                : 'hover:bg-[var(--bg-secondary)]'}`}
        >
            <span className="mt-px"><RunStatusIcon tone={tone} /></span>
            <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(run.id); }} aria-current={selected ? "true" : undefined} className="min-w-0 text-left text-[13px] leading-[18px] font-semibold text-[var(--text-primary)] line-clamp-2 [overflow-wrap:anywhere]" title={sentence}>
                {sentence}
            </button>
            <span className="text-[var(--text-tertiary)] tabular-nums">{clockTime(run.startedAt, locale)}</span>
            <span />
            <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-secondary)]">
                <StepBars statuses={stepBars(run)} />
                <span className="min-w-0 flex-1 flex items-center gap-x-1.5 gap-y-1 flex-wrap">
                    <span className="min-w-0 max-w-full truncate" title={factText}>{factText}</span>
                    {actions.length > 0 && (
                        <span className="shrink-0 whitespace-nowrap">
                            {actions.map((a, i) => (
                                // Separators sit between parts whose identity is their position.
                                <React.Fragment key={i}>{i > 0 && '\u00a0· '}{a}</React.Fragment>
                            ))}
                        </span>
                    )}
                </span>
                {test && (
                    <span title={testLabel(t, run)} className="px-1.5 rounded bg-[var(--bg-tertiary)] text-[11px] leading-4 font-semibold shrink-0">
                        {test}
                    </span>
                )}
            </div>
            <span className="text-[var(--text-tertiary)]">{run.version != null ? `v${run.version}` : ''}</span>
        </div>
    );
}

function rowActions({ run, busy, onFix, onRetry, onRemind }: Pick<RunRowProps, 'run' | 'busy' | 'onFix' | 'onRetry' | 'onRemind'>,
    t: ReturnType<typeof useTranslation>['t'], steps: string) {
    const tone = runTone(run);
    // Facts may truncate; the next moves never do, so a long file name cannot
    // push "Fix" or "send reminder" out of the row.
    let facts: string[];
    let actions: React.ReactNode[] = [];
    if (tone === 'error') {
        facts = [runSubject(run) || steps];
        actions = [
            !run.dataHidden && mayEditRun(run) && <button key="fix" type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); onFix(run); }} className={`${LINK} font-semibold text-[var(--text-primary)]`}>
                {t('runs.tab.fix', 'Fix')}
            </button>,
            offersFullRetry(run) && <button
                key="retry"
                type="button"
                disabled={busy || !mayStartRun(run)}
                title={mayStartRun(run) ? undefined : viewOnlyRunHint(t)}
                onClick={(e) => { e.stopPropagation(); onRetry(run); }}
                className={LINK}
            >
                {t('runs.tab.try_again', 'try again')}
            </button>,
        ].filter(Boolean);
    } else if (tone === 'waiting') {
        facts = [steps, t('runs.tab.waited', 'already {time}', { time: formatWaited(t, run.startedAt) })];
        if (run.status === 'awaiting_approval' && !run.isTest && run.mode !== 'dry_run' && run.approvalId) {
            actions = [
                <button key="remind" type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); onRemind(run); }} className={LINK}>
                    {t('runs.tab.send_reminder', 'send reminder')}
                </button>,
            ];
        }
    } else {
        facts = [steps, formatSeconds(t, run.durationMs), howStartedText(t, run)];
    }
    const factText = withQueueTime(run, t, facts).filter(Boolean).join(' · ');

    return { actions, factText };
}

function withQueueTime(run: RunRowData, t: ReturnType<typeof useTranslation>['t'], facts: string[]) {
    if (run.status === 'queued') {
        const queuedAt = Date.parse(run.queuedAt || run.startedAt || '');
        const delay = Number.isFinite(queuedAt) ? Math.max(Date.now() - queuedAt, 0) : null;
        return [delay == null ? '' : t('automation_control.queue_delay', 'In queue for {time}', { time: formatSeconds(t, delay) }), howStartedText(t, run)];
    }
    if ((run.queueWaitMs ?? 0) < 1000) return facts;
    return [...facts, t('automation_control.waited', 'Queued for {time}', { time: formatSeconds(t, run.queueWaitMs) })];
}

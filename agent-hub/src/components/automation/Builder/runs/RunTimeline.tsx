import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, TriangleAlert, Search, FlaskConical, Hourglass, Loader2, Minus, RotateCcw, SearchX, Workflow, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunRowData, RunStepRecord } from '@/api/queries/automation/runs';
import { buildRunStepLabelMap, runStepLabel } from '../flow/displayHelpers';
import { clockTime, formatSeconds, howStartedText } from './runOutcome';
import { latestSteps, stepDuration, stepResult } from './runIo';
import { simulatedResultText, simulatedWriteKind } from '../flow/simulatedStep';
import { STATUS_BADGE } from '../flow/nodeTypeColors';
import { skippedAction } from './stepSkip';
import { stepBindingWarnings } from './bindingMisses';

interface RunTimelineProps {
    run: RunRowData;
    steps: RunStepRecord[];
    definition: unknown;
    selectedStepId: string | null;
    onSelectStep: (stepId: string | null) => void;
    onViewCanvas: () => void;
    /**
     * Run this step and what follows with the data of THIS run. Offered on the
     * picked step of a run that has finished; omitted where it is not allowed.
     */
    onRerunFromStep?: (stepId: string) => void;
    /** The step a re-run is starting from, while it works. */
    rerunBusyStepId?: string | null;
    /** Why the last re-run did not start, in a sentence. */
    rerunError?: string | null;
}

const RUNNING = new Set(['running', 'queued']);

const DOTS = {
    error: { Icon: X, tone: 'bg-[color-mix(in_srgb,var(--error)_13%,var(--bg-card))] text-[var(--error-ink)]' },
    handled_error: { Icon: TriangleAlert, tone: 'bg-[color-mix(in_srgb,var(--warning)_15%,var(--bg-card))] text-[var(--warning-ink)]' },
    waiting: { Icon: Hourglass, tone: 'bg-[color-mix(in_srgb,var(--warning)_15%,var(--bg-card))] text-[var(--warning-ink)]' },
    success: { Icon: Check, tone: 'bg-[color-mix(in_srgb,var(--success)_14%,var(--bg-card))] text-[var(--success-ink)]' },
    running: { Icon: Loader2, tone: 'bg-[var(--bg-tertiary)] text-[var(--accent-primary)] motion-safe:animate-spin' },
    simulated: { Icon: FlaskConical, tone: 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]' },
    other: { Icon: Minus, tone: 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]' },
};

function dotFor(status: string) {
    if (status.startsWith('awaiting')) return DOTS.waiting;
    if (RUNNING.has(status)) return DOTS.running;
    if (status === 'partial') return DOTS.handled_error;
    if (status === 'pinned') return DOTS.success;
    if (status === 'failed') return DOTS.error;
    return Object.hasOwn(DOTS, status) ? DOTS[status as keyof typeof DOTS] : DOTS.other;
}

function Dot({ status }: { status: string }) {
    const { Icon, tone } = dotFor(status);
    return (
        <span aria-hidden className={`size-[22px] rounded-full grid place-items-center shrink-0 ${tone}`}>
            <Icon size={13} strokeWidth={2.25} />
        </span>
    );
}

function navigateSteps(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const steps = Array.from(event.currentTarget.closest('ol')?.querySelectorAll<HTMLButtonElement>('[data-timeline-step]') || []);
    const index = steps.indexOf(event.currentTarget);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: steps.length - 1 }[event.key];
    if (next != null && steps[next]) {
        steps[next].focus({ preventScroll: true });
        steps[next].click();
    }
}

/** One step on the timeline: its name, what it produced, and how long it took. */
function StepCard({ label, result, failed, status, misses, duration, selected, onClick }: {
    label: string;
    result: string | null | undefined;
    failed: boolean;
    status: string;
    misses: number;
    duration: string;
    selected: boolean;
    onClick: () => void;
}) {
    const { t } = useTranslation();
    const descriptor = STATUS_BADGE[failed ? 'error' : status];
    return (
        <button
            type="button"
            data-timeline-step
            aria-pressed={selected}
            onClick={onClick}
            title={label}
            onKeyDown={navigateSteps}
            className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors ${selected
                ? 'bg-[var(--bg-card)] border-[var(--border-strong,var(--border-default))] shadow-sm'
                : 'border-transparent hover:bg-[var(--bg-card)]' }`}
        >
            <span className="block text-[13px] leading-[18px] font-semibold text-[var(--text-primary)] line-clamp-2 [overflow-wrap:anywhere]">{label}</span>
            <span className="mt-1 flex gap-1.5 items-baseline">
                {descriptor && <span className="sr-only">{t(descriptor.key, descriptor.en)}</span>}
                <span className={`min-w-0 flex-1 ${failed ? 'text-[var(--error-ink)] line-clamp-2' : 'text-[var(--text-secondary)] truncate'} [overflow-wrap:anywhere]`}>{result}</span>
                <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">{duration}</span>
            </span>
            {misses > 0 && (
                <div className="mt-0.5 flex items-center gap-1 text-[var(--warning-ink)]">
                    <SearchX size={11} aria-hidden className="shrink-0" />
                    <span className="truncate">
                        {misses === 1
                            ? t('runs.timeline.binding_misses_one', '1 mapping found nothing')
                            : t('runs.timeline.binding_misses_many', '{n} mappings found nothing', { n: misses })}
                    </span>
                </div>
            )}
        </button>
    );
}

/** "Re-run from this step" under the picked step, and why the last attempt did not start. */
function RerunAction({ stepId, busy, error, onRerun }: {
    stepId: string;
    /** The step a re-run is starting from, while it works. */
    busy: string | null;
    error: string | null;
    onRerun: (stepId: string) => void;
}) {
    const { t } = useTranslation();
    const working = busy === stepId;
    return (
        <div className="px-1 pt-1">
            <button
                type="button"
                disabled={busy != null}
                onClick={() => onRerun(stepId)}
                className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[var(--text-primary)] font-medium hover:bg-[var(--bg-card)] hover:underline disabled:opacity-50 disabled:no-underline"
            >
                {working ? <Loader2 size={12} aria-hidden className="animate-spin" /> : <RotateCcw size={12} aria-hidden />}
                <span>{working ? t('runs.rerun.running', 'Re-running') : t('runs.rerun.action', 'Re-run from this step')}</span>
            </button>
            {error && <div role="alert" className="mt-1 text-[var(--error-ink)]">{error}</div>}
        </div>
    );
}

/** "What happened": the start, then every step with what it produced. */
export default function RunTimeline({
    run, steps, definition, selectedStepId, onSelectStep, onViewCanvas, onRerunFromStep, rerunBusyStepId = null, rerunError = null,
}: RunTimelineProps) {
    const { t, locale } = useTranslation();
    const labelById = useMemo(() => buildRunStepLabelMap(definition), [definition]);
    const rows = useMemo(() => latestSteps(steps), [steps]);
    const runStatus = String(run.status || '').toLowerCase();
    const finished = !RUNNING.has(runStatus) && !runStatus.startsWith('awaiting');

    const { visible, query, setQuery, list } = useTimelineFilter(rows, selectedStepId, labelById);

    return (
        <div className="flex flex-col min-h-0 bg-[var(--bg-secondary)] border-b @[670px]/rundetail:border-b-0 @[670px]/rundetail:border-r border-[var(--border-default)] text-xs">
            <TimelineSearch count={rows.length} query={query} setQuery={setQuery} />
            <div className="min-h-0 flex-1 px-3 pt-1 pb-2 overflow-y-auto custom-scrollbar">
            <ol ref={list} className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-2">
                <li className="contents">
                    <span className="flex flex-col items-center">
                        <Dot status="success" />
                        {visible.length > 0 && <span className="flex-1 w-0.5 bg-[var(--border-default)]" />}
                    </span>
                    <div className="pt-px pb-4">
                        <div className="font-semibold text-[var(--text-primary)]">
                            {t('runs.timeline.started', 'Started {how}', { how: howStartedText(t, run) })}
                        </div>
                        <div className="text-[var(--text-tertiary)]">{clockTime(run.startedAt, locale, true)}</div>
                    </div>
                </li>
                {visible.map((step, i) => {
                    const selected = step.stepId === selectedStepId;
                    // A dry run records a step it held back as a success (flow/simulatedStep.ts).
                    const held = step.status !== 'skipped' && simulatedWriteKind(step);
                    const status = held ? 'simulated' : skippedAction(step) ? 'partial' : String(step.status ?? '');
                    const result = step.errorInfo?.title ? t('automations.card.badge_failed', 'failed') : held
                        ? t('runs.timeline.simulated', 'Simulated: {what}', { what: simulatedResultText(held, t) })
                        : stepResult(t, step);
                    const failed = step.status === 'error' || step.status === 'failed';
                    const last = i === visible.length - 1;
                    // Inputs, not items: one mapping that missed on 40 rows is one.
                    const misses = stepBindingWarnings(step).length;
                    return (
                        <li key={step.stepId} className="contents">
                            <span className="flex flex-col items-center">
                                <Dot status={status} />
                                {!last && <span className="flex-1 w-0.5 bg-[var(--border-default)]" />}
                            </span>
                            <div className="mb-2 -mt-1.5 min-w-0 scroll-m-2">
                                <StepCard
                                    label={String(runStepLabel(labelById, step.stepId))}
                                    result={result}
                                    status={status}
                                    failed={failed}
                                    misses={misses}
                                    duration={formatSeconds(t, stepDuration(step))}
                                    selected={selected}
                                    onClick={() => onSelectStep(selected ? null : step.stepId)}
                                />
                                {selected && onRerunFromStep && finished && (
                                    <RerunAction busy={rerunBusyStepId} stepId={step.stepId} error={rerunError} onRerun={onRerunFromStep} />
                                )}
                            </div>
                        </li>
                    );
                })}
            </ol>
            {!!rows.length && !visible.length && <p role="status" className="px-2 py-1 text-[var(--text-secondary)]">{t('automation_canvas.run_step_none', 'No steps match your search.')}</p>}
            {!rows.length && (
                <div className="text-[var(--text-tertiary)] italic">{t('runs.tab.no_steps', 'No steps recorded for this run yet.')}</div>
            )}
            </div>
            <button
                type="button"
                onClick={onViewCanvas}
                className="flex items-center justify-center gap-2 border-t border-[var(--border-default)] h-11 shrink-0 text-[var(--text-secondary)] font-medium hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]"
            >
                <Workflow size={14} aria-hidden />
                <span>{t('runs.tab.view_canvas', 'View on the canvas')}</span>
            </button>
        </div>
    );
}

function useTimelineFilter(rows: RunStepRecord[], selectedStepId: string | null, labelById: ReturnType<typeof buildRunStepLabelMap>) {
    const [query, setQuery] = useState('');
    const list = useRef<HTMLOListElement>(null);
    const filter = query.toLowerCase().trim();
    const visible = filter ? rows.filter(row => String(runStepLabel(labelById, row.stepId)).toLowerCase().includes(filter)
        || row.stepId.toLowerCase().includes(filter)) : rows;
    useEffect(() => {
        const card = list.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
        card?.parentElement?.scrollIntoView?.({ block: 'nearest' });
    }, [selectedStepId, filter]);

    return { visible, query, setQuery, list };
}

function TimelineSearch({ count, query, setQuery }: { count: number; query: string; setQuery: (value: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="px-4 pt-4 pb-3">
            <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
                {t('runs.tab.what_happened', 'What happened')}
            </h3>
            {(count > 10 || query) && (
                <label className="mt-2 flex items-center rounded-lg border border-[var(--border-default)] gap-2 px-2.5 h-8 bg-[var(--bg-card)] focus-within:border-[var(--text-secondary)]">
                    <Search size={14} className="text-[var(--text-secondary)]" />
                    <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                        aria-label={t('automation_canvas.find_run_step', 'Find a step in this run')}
                        placeholder={t('automation_library.find_step', 'Find a step')}
                        className="min-w-0 w-full bg-transparent outline-none" />
                </label>
            )}
        </div>
    );
}

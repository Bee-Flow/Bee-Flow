/**
 * The pieces the Investigate card is drawn from: the status glyphs, the phase stepper, the step list, the counters
 * and the notes under a finished run. Neutral throughout: a failed glyph is the only thing in the danger colour.
 */
import { AlertCircle, AlertTriangle, Check, Circle, Loader2, Minus, PanelRight, Telescope, type LucideIcon } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type {
    ResearchPhaseStatus, ResearchStep, ResearchStepStatus, ResearchView,
} from '@/hooks/useChatEngine/research/researchModel';
import {
    activityText, citationText, countersText, elapsedText, limitTexts, phaseText, reviewText, stepStatusText,
} from './researchText';

export const MUTED = 'text-[var(--ui-text-muted)]';
export const CARD = cx('my-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-3 py-2 text-[var(--ui-text)]', TEXT_SM);
export const TEXT_BUTTON = cx(
    'inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] px-1 py-0.5 font-medium text-[var(--ui-text-muted)]',
    'hover:text-[var(--ui-text)] focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-[color:var(--ui-focus)]',
);

type GlyphStatus = ResearchPhaseStatus | ResearchStepStatus;

const GLYPH: Record<GlyphStatus, LucideIcon> = {
    done: Check, active: Loader2, running: Loader2, pending: Circle, skipped: Minus, stopped: Minus, failed: AlertCircle,
};

/** Check, a spinner, a circle, a dash or (in the danger colour, the only colour) an alert. */
export function StatusGlyph({ status }: { status: GlyphStatus }) {
    const Icon = GLYPH[status];
    const spinning = status === 'active' || status === 'running';
    return (
        <Icon aria-hidden="true" data-status={status}
            className={cx('size-3.5 shrink-0', spinning && 'animate-spin', status === 'failed' ? 'text-[var(--ui-danger)]' : MUTED)} />
    );
}

/** Telescope, the tier's name, the run's title, and on the right the time it took (or is taking). */
export function CardHeader({ view, elapsedMs, t }: { view: ResearchView; elapsedMs: number; t: TranslateFn }) {
    return (
        <div className="flex min-w-0 items-center gap-2">
            <Telescope aria-hidden="true" className={cx('size-4 shrink-0', MUTED)} />
            <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{t('chat_research.name', 'Investigate')}</span>
                {view.title && <span className={MUTED}> · {view.title}</span>}
            </span>
            <span className={cx('shrink-0 tabular-nums', MUTED, TEXT_XS)} data-testid="research-elapsed">{elapsedText(t, elapsedMs)}</span>
        </div>
    );
}

/** The four phases inline, each with its glyph. */
export function PhaseStepper({ view, t }: { view: ResearchView; t: TranslateFn }) {
    return (
        <ol className={cx('m-0 flex list-none flex-wrap items-center gap-x-3 gap-y-1 p-0', TEXT_XS)} data-testid="research-phases">
            {view.phases.map(phase => (
                <li key={phase.id} className={cx('flex items-center gap-1', phase.status === 'active' ? 'text-[var(--ui-text)]' : MUTED)} data-phase={phase.id} data-status={phase.status}>
                    <StatusGlyph status={phase.status} />
                    <span>{phaseText(t, phase.id)}</span>
                </li>
            ))}
        </ol>
    );
}

function StepRow({ step, t, showActivity }: { step: ResearchStep; t: TranslateFn; showActivity: boolean }) {
    const latest = showActivity && step.status === 'running' ? step.activity[step.activity.length - 1] : undefined;
    return (
        <li className="flex min-w-0 gap-2" data-step={step.id} data-status={step.status}>
            <span className="mt-0.5" title={stepStatusText(t, step.status)}><StatusGlyph status={step.status} /></span>
            <span className="min-w-0 flex-1">
                <span className="line-clamp-2">{step.question}</span>
                {step.round === 2 && (
                    <span className={cx('ml-1 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] px-1', MUTED, TEXT_XS)}>
                        {t('chat_research.step_follow_up', 'Follow-up')}
                    </span>
                )}
                {latest && <span className={cx('block truncate', MUTED, TEXT_XS)}>{activityText(t, latest)}</span>}
            </span>
        </li>
    );
}

/** The plan's questions with their status; while running, the newest thing each running step did. */
export function StepList({ steps, t, live = false }: { steps: readonly ResearchStep[]; t: TranslateFn; live?: boolean }) {
    if (!steps.length) return null;
    return (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="research-steps">
            {steps.map(step => <StepRow key={step.id} step={step} t={t} showActivity={live} />)}
        </ul>
    );
}

export function Counters({ view, t }: { view: ResearchView; t: TranslateFn }) {
    return <span className={cx(MUTED, TEXT_XS)} data-testid="research-counters">{countersText(t, view.sources.found, view.sources.read)}</span>;
}

export function ShowActivityButton({ onOpen, t }: { onOpen: () => void; t: TranslateFn }) {
    return (
        <button type="button" onClick={onOpen} className={cx(TEXT_BUTTON, TEXT_XS)} data-testid="research-show-activity">
            <PanelRight aria-hidden="true" className="size-3.5" />
            {t('chat_research.show_activity', 'Show activity')}
        </button>
    );
}

/** Under a finished run's plan: the check, conflicts between sources, limits hit and the answer's links. */
export function RunNotes({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const citation = citationText(t, view);
    const conflicts = view.review?.conflicts ?? [];
    return (
        <div className={cx('flex flex-col gap-1', MUTED, TEXT_XS)} data-testid="research-notes">
            {view.review && <p className="m-0">{reviewText(t, view.review.added)}</p>}
            {conflicts.length > 0 && (
                <div>
                    <p className="m-0 font-medium">{t('chat_research.conflicts', 'Sources disagree')}</p>
                    <ul className="m-0 list-disc pl-4">{conflicts.map(c => <li key={c}>{c}</li>)}</ul>
                </div>
            )}
            {limitTexts(t, view).map(text => <p key={text} className="m-0">{text}</p>)}
            {citation && (
                <p className="m-0 flex items-center gap-1" data-testid="research-citations">
                    {citation.unmatched && <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />}
                    {citation.text}
                </p>
            )}
        </div>
    );
}

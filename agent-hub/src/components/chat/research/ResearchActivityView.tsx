/**
 * Everything an Investigate run did, step by step: each question with its status, time and model, the kinds of
 * source it was allowed, what it searched and read, and its notes (markdown, so the links in them open), then the
 * check. Shown in the panel on the right of the chat (ResearchActivityPanel) and in the drawer in its place.
 */
import { FileText, FolderOpen, Globe, Search, Wrench, type LucideIcon } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import {
    researchHeadline, type ResearchActivityKind, type ResearchStep, type ResearchView,
} from '@/hooks/useChatEngine/research/researchModel';
import { MUTED, StatusGlyph } from './ResearchParts';
import {
    activityText, elapsedText, headlineText, modelUsedText, reviewText, runStatsText, sourceKindText, stepErrorText,
    stepStatusText, summaryDoneText, writtenWithText,
} from './researchText';

const ACTIVITY_ICON: Record<ResearchActivityKind, LucideIcon> = {
    search: Search, read: Globe, internal: FolderOpen, file: FileText, other: Wrench,
};

const CHIP = cx('rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] px-1.5', MUTED, TEXT_XS);

function StepMeta({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const model = modelUsedText(t, step.tier, step.modelId);
    const parts = [stepStatusText(t, step.status), step.durationMs !== null ? elapsedText(t, step.durationMs) : null, model];
    return (
        <p className={cx('m-0 flex items-center gap-1.5', MUTED, TEXT_XS)}>
            <StatusGlyph status={step.status} />
            {parts.filter(Boolean).join(' · ')}
        </p>
    );
}

function StepFindings({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const ended = step.status !== 'pending' && step.status !== 'running';
    if (!step.findings) {
        return ended ? <p className={cx('m-0', MUTED)}>{t('chat_research.no_findings', 'Nothing found for this question.')}</p> : null;
    }
    return (
        <div>
            <h4 className={cx('m-0 font-medium', TEXT_XS)}>{t('chat_research.findings', 'Findings')}</h4>
            <MarkdownRenderer content={step.findings} isLoading={false} />
        </div>
    );
}

function StepSection({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const headingId = `research-step-${step.id}`;
    const error = stepErrorText(t, step);
    return (
        <section aria-labelledby={headingId} className="flex flex-col gap-1.5 border-t border-[var(--ui-border)] pt-3" data-step={step.id}>
            <h3 id={headingId} className={cx('m-0 font-semibold', TEXT_SM)}>
                {step.question}
                {step.round === 2 && <span className={cx(CHIP, 'ml-1.5 font-normal')}>{t('chat_research.step_follow_up', 'Follow-up')}</span>}
            </h3>
            <StepMeta step={step} t={t} />
            {step.sources.length > 0 && (
                <ul className="m-0 flex list-none flex-wrap gap-1 p-0">
                    {step.sources.map(kind => <li key={kind} className={CHIP}>{sourceKindText(t, kind)}</li>)}
                </ul>
            )}
            {step.activity.length > 0 && (
                <ul className={cx('m-0 flex list-none flex-col gap-0.5 p-0', TEXT_XS)} data-testid="research-activity">
                    {step.activity.map(a => {
                        const Icon = ACTIVITY_ICON[a.kind];
                        return (
                            <li key={a.callId} className="flex min-w-0 items-center gap-1.5" data-kind={a.kind}>
                                <Icon aria-hidden="true" className={cx('size-3.5 shrink-0', a.status === 'error' ? 'text-[var(--ui-danger)]' : MUTED)} />
                                <span className="min-w-0 truncate">{activityText(t, a)}</span>
                            </li>
                        );
                    })}
                </ul>
            )}
            <StepFindings step={step} t={t} />
            {error && step.status !== 'stopped' && <p className={cx('m-0', MUTED, TEXT_XS)}>{error}</p>}
        </section>
    );
}

function RunSummary({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const headline = researchHeadline(view);
    const summary = headline === 'done'
        ? summaryDoneText(t, view.steps.length, elapsedText(t, view.durationMs ?? 0))
        : headlineText(t, headline);
    const writer = writtenWithText(t, view);
    return (
        <div className={cx('flex flex-col gap-0.5', TEXT_SM)}>
            <p className="m-0">{summary}</p>
            {writer && <p className={cx('m-0', MUTED, TEXT_XS)}>{writer}</p>}
            <p className={cx('m-0', MUTED, TEXT_XS)} data-testid="research-run-stats">{runStatsText(t, view)}</p>
        </div>
    );
}

function ReviewSection({ view, t }: { view: ResearchView; t: TranslateFn }) {
    if (!view.review) return null;
    return (
        <section aria-label={t('chat_research.phase_review', 'Check')} className="flex flex-col gap-1 border-t border-[var(--ui-border)] pt-3">
            <p className="m-0">{reviewText(t, view.review.added)}</p>
            {view.review.conflicts.length > 0 && (
                <>
                    <h3 className={cx('m-0 font-semibold', TEXT_SM)}>{t('chat_research.conflicts', 'Sources disagree')}</h3>
                    <ul className="m-0 list-disc pl-4">{view.review.conflicts.map(c => <li key={c}>{c}</li>)}</ul>
                </>
            )}
        </section>
    );
}

export function ResearchActivityView({ view }: { view: ResearchView }) {
    const { t } = useTranslation();
    return (
        <div className={cx('flex flex-col gap-3 text-[var(--ui-text)]', TEXT_SM)} data-testid="research-activity-view">
            {!view.legacy && <RunSummary view={view} t={t} />}
            {view.steps.map(step => <StepSection key={step.id} step={step} t={t} />)}
            <ReviewSection view={view} t={t} />
        </div>
    );
}

/**
 * An Investigate run above its answer: the plan, what is being looked up now, how many sources were found and read,
 * and how long it took. While it runs it shows the phases and the steps; once done it folds to one line that opens
 * the plan and the notes. "Show activity" opens every step's searches, reads and notes on the right of the chat, in
 * the place a file opens (ResearchActivityPanel), or in a drawer on the right where the chat has no such place.
 *
 * It reads the message's `swarm` field (a stored snapshot or the live view) through the shared research model.
 */
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Drawer } from '@/ui/Drawer';
import { cx, TEXT_XS } from '@/ui/cx';
import {
    readResearchSnapshot, researchHeadline, researchProgress, type ResearchHeadline, type ResearchView,
} from '@/hooks/useChatEngine/research/researchModel';
import { openFileBeside, sidePanelHosted } from '../sideFile/sideFileEvents';
import { ResearchActivityView } from './ResearchActivityView';
import { CARD, CardHeader, Counters, MUTED, PhaseStepper, RunNotes, ShowActivityButton, StatusGlyph, StepList, TEXT_BUTTON } from './ResearchParts';
import { activityTitle, elapsedText, headlineText, stepsProgressText, summaryDoneText } from './researchText';
import useElapsed from './useElapsed';

/** Every step's activity on the right: beside the chat where it has a place, else in a drawer. */
function useActivityOpener(view: ResearchView, t: TranslateFn) {
    const [drawer, setDrawer] = useState(false);
    const title = activityTitle(t, view);
    const open = () => {
        if (sidePanelHosted() && openFileBeside({ name: title, research: { runId: view.runId, title } })) return;
        setDrawer(true);
    };
    const element = (
        <Drawer open={drawer} onClose={() => setDrawer(false)} title={title} size="wide" backLabel={t('chat_file_panel.back_to_chat', 'Back to the chat')}>
            {drawer && <ResearchActivityView view={view} />}
        </Drawer>
    );
    return { open, element };
}

function StatusLine({ headline, t }: { headline: ResearchHeadline; t: TranslateFn }) {
    return <p role="status" aria-live="polite" className={cx('m-0', MUTED)} data-testid="research-headline">{headlineText(t, headline)}</p>;
}

function RunningCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    const elapsedMs = useElapsed(view);
    const activity = useActivityOpener(view, t);
    const progress = researchProgress(view, 0);
    const showSteps = view.mode === 'research' && headline !== 'writing';
    return (
        <section className={cx(CARD, 'flex flex-col gap-2')} aria-label={t('chat_research.name', 'Investigate')} data-testid="research-card" data-state="running">
            <CardHeader view={view} elapsedMs={elapsedMs} t={t} />
            <StatusLine headline={headline} t={t} />
            <PhaseStepper view={view} t={t} />
            {showSteps && <StepList steps={view.steps} t={t} live />}
            {headline === 'writing' && progress.stepsTotal > 0 && (
                <p className={cx('m-0', MUTED, TEXT_XS)}>{stepsProgressText(t, progress.stepsDone, progress.stepsTotal)}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Counters view={view} t={t} />
                {view.runId && <ShowActivityButton onOpen={activity.open} t={t} />}
            </div>
            {activity.element}
        </section>
    );
}

function DoneCard({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const [open, setOpen] = useState(false);
    const activity = useActivityOpener(view, t);
    const Chevron = open ? ChevronDown : ChevronRight;
    return (
        <section className={cx(CARD, 'flex flex-col gap-2')} aria-label={t('chat_research.name', 'Investigate')} data-testid="research-card" data-state="done">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusGlyph status="done" />
                <span className="min-w-0 flex-1 truncate">{summaryDoneText(t, view.steps.length, elapsedText(t, view.durationMs ?? 0))}</span>
                <Counters view={view} t={t} />
                <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className={cx(TEXT_BUTTON, TEXT_XS)} data-testid="research-toggle">
                    <Chevron aria-hidden="true" className="size-3.5" />
                    {open ? t('chat_research.hide_plan', 'Hide plan') : t('chat_research.show_plan', 'Show plan')}
                </button>
                {view.runId && <ShowActivityButton onOpen={activity.open} t={t} />}
            </div>
            {open && (
                <>
                    <StepList steps={view.steps} t={t} />
                    <RunNotes view={view} t={t} />
                </>
            )}
            {activity.element}
        </section>
    );
}

function EndedCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    const activity = useActivityOpener(view, t);
    return (
        <section className={cx(CARD, 'flex flex-col gap-2')} aria-label={t('chat_research.name', 'Investigate')} data-testid="research-card" data-state={view.state}>
            <CardHeader view={view} elapsedMs={view.durationMs ?? 0} t={t} />
            <p className="m-0 flex items-center gap-1.5" data-testid="research-headline">
                <StatusGlyph status={view.state === 'failed' ? 'failed' : 'stopped'} />
                {headlineText(t, headline)}
            </p>
            <StepList steps={view.steps} t={t} />
            {view.runId && view.steps.length > 0 && <div><ShowActivityButton onOpen={activity.open} t={t} /></div>}
            {activity.element}
        </section>
    );
}

/** Answered without research, a few questions first, or nothing to look in: one line. */
function OneLineCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    return (
        <section className={cx(CARD, 'flex items-center gap-2')} aria-label={t('chat_research.name', 'Investigate')} data-testid="research-card" data-state={headline}>
            <StatusGlyph status={view.state === 'running' ? 'running' : 'done'} />
            <span className="font-medium">{t('chat_research.name', 'Investigate')}</span>
            <span role="status" className={cx('min-w-0 flex-1', MUTED)} data-testid="research-headline">{headlineText(t, headline)}</span>
        </section>
    );
}

/** A run of the earlier version: its researchers' notes, behind a toggle. */
function LegacyCard({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const [open, setOpen] = useState(false);
    const Chevron = open ? ChevronDown : ChevronRight;
    return (
        <section className={cx(CARD, 'flex flex-col gap-2')} aria-label={t('chat_research.legacy_name', 'Research (earlier version)')} data-testid="research-card" data-state="legacy">
            <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className={cx(TEXT_BUTTON, 'self-start')} data-testid="research-toggle">
                <Chevron aria-hidden="true" className="size-3.5" />
                {t('chat_research.legacy_name', 'Research (earlier version)')}
            </button>
            {open && <ResearchActivityView view={view} />}
        </section>
    );
}

const ONE_LINE: ReadonlySet<ResearchHeadline> = new Set(['answer', 'clarify', 'no_sources']);

export default function ResearchCard({ raw }: { raw: unknown }) {
    const { t } = useTranslation();
    const view = useMemo(() => readResearchSnapshot(raw), [raw]);
    if (!view) return null;
    if (view.legacy) return <LegacyCard view={view} t={t} />;
    const headline = researchHeadline(view);
    if (ONE_LINE.has(headline)) return <OneLineCard view={view} headline={headline} t={t} />;
    if (headline === 'done') return <DoneCard view={view} t={t} />;
    if (headline === 'failed' || headline === 'stopped') return <EndedCard view={view} headline={headline} t={t} />;
    return <RunningCard view={view} headline={headline} t={t} />;
}

/**
 * The latest result of an opened task (./CoworkTaskView.tsx): how its last run ended and when, the next run, and the
 * result itself, or for a run that stopped one plain sentence (never its raw error). Before a first result it says
 * Scheduled (with the first run) or Paused. The run's receipt is under History, with the proof of every run.
 *
 * Above it, a fix Cowork made by itself while it is still the plan: "Fixed by itself on 24 Nov: 'A week ago' now
 * reads from 'Now'. · Undo". Undo approves the version before it again (POST /api/cowork/:id/plan/restore).
 */
import { Check } from 'lucide-react';
import { fullTimestamp } from '../coworkFormat';
import { SWAP } from '../coworkMotion';
import { autoFixed } from '../coworkProposalModel';
import { wiringChangeWords } from '../coworkWiringModel';
import { endedByOwner } from '@/api/coworkState';
import ResultActions from './ResultActions';
import { nextMoment, runFailed, runLine, runMarkdown, runStatus, type ReadRun } from './coworkTaskModel';
import { CARD, CARD_HEAD, Failure, META, UndoNote } from './taskUi';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useCoworkProposalActions, useCoworkProposals } from '@/api/coworkProposals';
import { formatDate } from '@/utils/dateFormatters';
import type { CoworkProposal } from '@/api/coworkProposals';
import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

/** What Cowork fixed by itself, in a sentence. */
function autoFixWords(fix: Pick<CoworkProposal, 'reasonCode' | 'stepTitle' | 'wiring' | 'decidedAt'>, t: TranslateFn): string {
    const what = fix.reasonCode === 'wiring_fixed' && fix.wiring?.length
        ? wiringChangeWords(fix.wiring, t)
        : t('cowork_task.fix.reference', "'{step}' was reading the wrong field", { step: fix.stepTitle ?? '' });
    return t('cowork_task.fix.by_itself', 'Fixed by itself on {date}: {what}.', { date: formatDate(fix.decidedAt), what });
}

/** "Fixed by itself on … · Undo", while that fix is still the plan. */
export function AutoFixNote({ coworkId, t }: { coworkId: string; t: TranslateFn }) {
    const fix = autoFixed(useCoworkProposals(coworkId).data);
    const { restore } = useCoworkProposalActions(coworkId);
    if (!fix || fix.undoVersion === null) return null;
    const version = fix.undoVersion;
    return (
        <>
            <UndoNote testId="cowork-task-autofix" undoing={restore.isPending} onUndo={() => restore.mutate(version)} t={t}>{autoFixWords(fix, t)}</UndoNote>
            <Failure error={restore.error} t={t} />
        </>
    );
}

/** "Done · Today 08:00", "Failed · …", "Nothing to do · …". */
function endedWords(run: ReadRun, t: TranslateFn): { words: string; done: boolean } {
    const when = fullTimestamp(run.startedAt, t);
    if (runStatus(run) === 'needs') return { words: run.ofOther ? t('cowork_task.result.waits_owner', 'Waits · {when}', { when }) : t('cowork_task.result.waits', 'Waits for you · {when}', { when }), done: false };
    if (runFailed(run)) return { words: t('cowork_task.result.failed', 'Failed · {when}', { when }), done: false };
    if (endedByOwner(run.status)) return { words: t('cowork_task.result.stopped', 'Stopped · {when}', { when }), done: false };
    if (runStatus(run) === 'nothing') return { words: t('cowork_task.result.nothing', 'Nothing to do · {when}', { when }), done: false };
    return { words: t('cowork_task.result.done', 'Done · {when}', { when }), done: true };
}

/** "Next: Tomorrow, 08:00" while it waits for its clock, in the words of its row on the home; nothing when paused or not on a clock. */
function nextWords(item: Pick<CoworkItem, 'isActive' | 'nextRunAt'>, t: TranslateFn, locale: string): string | null {
    const when = nextMoment(item, t, locale);
    return when ? t('cowork_task.result.next', 'Next: {when}', { when }) : null;
}

/** Before a first result: Paused, or Scheduled with when it starts. */
function NoResultYet({ item, locale, t }: { item: Pick<CoworkItem, 'isActive' | 'nextRunAt'>; locale: string; t: TranslateFn }) {
    const paused = item.isActive === false;
    const next = nextWords(item, t, locale);
    return (
        <>
            <div className={CARD_HEAD}>{paused ? t('cowork_task.result.paused', 'Paused') : t('cowork_task.result.scheduled', 'Scheduled')}</div>
            <p className={META}>
                {paused
                    ? t('cowork_task.result.paused_line', 'Nothing runs until you resume it.')
                    : next ?? t('cowork_task.result.waits_line', 'It starts when what it waits for happens.')}
            </p>
        </>
    );
}

interface CoworkTaskResultProps {
    item: Pick<CoworkItem, 'isActive' | 'nextRunAt'>;
    latest: CoworkRun | null;
    /** The reader's language, for the day and time of the next run. */
    locale?: string;
    /** The reader's own assignment: the result can be copied and its earlier runs opened from here. */
    owned?: boolean;
    onRuns?: () => void;
    t: TranslateFn;
}

export default function CoworkTaskResult({ item, latest, locale = 'en', owned = false, onRuns, t }: CoworkTaskResultProps) {
    if (!latest) return <section className={CARD} data-testid="cowork-task-result"><NoResultYet item={item} locale={locale} t={t} /></section>;
    const ended = endedWords(latest, t);
    const next = nextWords(item, t, locale);
    const markdown = runMarkdown(latest);
    return (
        <section className={`cowork-task-result ${CARD}`} data-testid="cowork-task-result">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className={`${CARD_HEAD} ${ended.done ? 'text-[var(--success-ink)]' : ''}`}>
                    {ended.done && <Check aria-hidden="true" className="w-4 h-4" />}{ended.words}
                </div>
                {next && <span className={`cowork-result-next ${META}`}>{next}</span>}
            </div>
            {owned && <ResultActions markdown={markdown} onRuns={onRuns} t={t} />}
            <div key={latest.id} className={`cowork-result-text ${SWAP} min-w-0 break-words`} data-testid="cowork-task-result-text">
                {markdown ? <MarkdownRenderer content={markdown} /> : <p className="whitespace-pre-wrap">{runLine(latest, t, markdown)}</p>}
            </div>
        </section>
    );
}

import type React from 'react';
import { useMemo } from 'react';
import { ArrowRight, Pencil } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { formatDuration } from '../lib/format';
import { buildInsightsModel } from '../lib/insightsMetrics';
import { meetingPeople, type MeetingPerson } from '../lib/meetingPeople';
import { Face } from './MeetingFaces';
import MeetingOutputsBar, { orderRows } from './MeetingOutputsBar';
import SeriesPreviousCard from './SeriesPreviousCard';
import type { MeetingNote, SeriesPrevious } from './meetingDetailTypes';
import type { UsageRow } from '@/hooks/useUsage';

/**
 * The column beside the notes (meetings round 2, 2026-11-28): who was there with their share of the talking, the
 * meeting at a glance (balance, interactivity, silence: the three numbers the page showed above the summary before
 * the redesign, now beside it, with the way to the Insights tab), what uses this meeting (knowledge bases,
 * automations, notebooks) with its count, as the old "Used by" tab had, and the previous meeting of the series.
 * Each block appears only when it has something to say.
 */
interface MeetingSideColumnProps {
    meeting: MeetingNote;
    perPersonInsights: boolean;
    onShowInsights: () => void;
    /** Owners: rename or merge the speakers. */
    onEditSpeakers?: () => void;
    usage: UsageRow[] | null;
    usageUnchecked: string[];
    usageError: string | null;
    currentUserId?: string | null;
    onNavigate: ((href: string) => void) | null;
    seriesPrevious: SeriesPrevious | null;
    onOpenNote: (id: string) => void;
}

export default function MeetingSideColumn(props: MeetingSideColumnProps) {
    const { meeting, perPersonInsights, onShowInsights, onEditSpeakers, usage, seriesPrevious, onOpenNote } = props;
    const { t } = useTranslation();
    const people = meetingPeople(meeting as Parameters<typeof meetingPeople>[0], t);
    const model = useMemo(() => buildInsightsModel(meeting, { perPersonEnabled: perPersonInsights }), [meeting, perPersonInsights]);
    const used = orderRows(usage).length;
    return (
        <aside className="flex flex-col gap-4" aria-label={t('meetings_v2.details', 'About this meeting')} data-testid="meeting-side">
            {people.length > 0 && (
                <Block
                    title={t('meetings_v2.people', 'People')}
                    count={people.length}
                    action={onEditSpeakers ? (
                        <button type="button" onClick={onEditSpeakers} className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', FOCUS_RING, TEXT_XS)}>
                            <Pencil className="size-3" aria-hidden="true" />{t('meeting_notes.legend_fix', 'Fix names')}
                        </button>
                    ) : null}
                >
                    <PeopleList people={people} shares={perPersonInsights ? sharesOf(model) : null} />
                </Block>
            )}
            {model && (
                <Block title={t('meetings_v2.at_a_glance', 'At a glance')} testId="meeting-glance">
                    <dl className="m-0 grid grid-cols-3 gap-2">
                        <Stat label={t('meeting_notes.insights_balance', 'Balance')} value={`${Math.round(model.talk.balance * 100)}%`} hint={t('meeting_notes.insights_balance_hint', 'How evenly the speaking time was shared')} />
                        <Stat label={t('meeting_notes.insights_interactivity', 'Interactivity')} value={model.interactivity ? `${model.interactivity.score}/10` : '—'} hint={t('meeting_notes.insights_interactivity_hint', 'How often the conversation changed hands')} />
                        <Stat label={t('meeting_notes.insights_silence', 'Silence')} value={formatDuration(model.talk.silenceSeconds)} hint={t('meeting_notes.insights_silence_hint', 'Recording time when nobody spoke')} />
                    </dl>
                    <button type="button" onClick={onShowInsights} className={cx('mt-3 inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] hover:underline', FOCUS_RING, TEXT_SM)}>
                        {t('meetings_v2.all_insights', 'All insights')}<ArrowRight className="size-3.5" aria-hidden="true" />
                    </button>
                </Block>
            )}
            {used > 0 && (
                <Block title={t('meetings_v2.used_by', 'Used by')} count={used} testId="meeting-used-by">
                    <MeetingOutputsBar rows={usage} unchecked={props.usageUnchecked} error={props.usageError} currentUserId={props.currentUserId} onNavigate={props.onNavigate} />
                </Block>
            )}
            {seriesPrevious && <SeriesPreviousCard previous={seriesPrevious} onOpenNote={onOpenNote} />}
        </aside>
    );
}

function Block({ title, count, action, testId, children }: { title: string; count?: number; action?: React.ReactNode; testId?: string; children: React.ReactNode }) {
    return (
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4" data-testid={testId}>
            <div className="mb-3 flex items-center gap-2">
                <h2 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{title}</h2>
                {typeof count === 'number' && <span className={cx('tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{count}</span>}
                {action ? <span className="ml-auto">{action}</span> : null}
            </div>
            {children}
        </section>
    );
}

/** Each person with the share of the talking they did, as a thin bar (when per-person insights are on). */
function PeopleList({ people, shares }: { people: MeetingPerson[]; shares: Map<string, number> | null }) {
    return (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {people.map((p, i) => {
                const share = shares?.get(p.id);
                return (
                    <li key={p.id} className="flex items-center gap-2.5">
                        <Face person={p} index={i} />
                        <div className="min-w-0 flex-1">
                            <div className={cx('flex items-center gap-2', TEXT_SM)}>
                                <span className={cx('truncate', p.unnamed ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-text)]')}>{p.name}</span>
                                {typeof share === 'number' && <span className={cx('ml-auto tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{Math.round(share * 100)}%</span>}
                            </div>
                            {typeof share === 'number' && (
                                <progress className="mt-1 block h-1 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-[var(--ui-text-subtle)] [&::-webkit-progress-bar]:bg-[var(--ui-bg-subtle)] [&::-webkit-progress-value]:bg-[var(--ui-text-subtle)]" max={100} value={Math.round(share * 100)} aria-hidden="true" />
                            )}
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
    return (
        <div className="min-w-0 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-2.5 py-2" title={hint}>
            <dt className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{label}</dt>
            <dd className="m-0 mt-0.5 font-semibold tabular-nums text-[var(--ui-text)]">{value}</dd>
        </div>
    );
}

function sharesOf(model: ReturnType<typeof buildInsightsModel>): Map<string, number> | null {
    if (!model) return null;
    return new Map(model.talk.speakers.map((s) => [s.speakerId, s.share]));
}

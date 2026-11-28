import { CircleHelp, Clock, Gavel } from 'lucide-react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
// The strict parser (null for junk) — an unreadable model timestamp must lose
// its chip, not seek to 0:00. Same rule as ActionItemsList.
import { toSeconds } from '../lib/timelineMarkers';
import type { MeetingActionItem } from './meetingDetailTypes';

interface ArtifactBadge {
    label: string;
    tone: 'open' | 'muted';
}

interface DecisionsQuestionsPanelProps {
    decisions?: MeetingActionItem[];
    questions?: MeetingActionItem[];
    onSeek?: (seconds: number) => void;
}

/**
 * A stored decision or question as a row. Older notes (and imports) hold plain
 * strings, newer ones `{ id, text, timestamp }`; a row with no words is dropped,
 * so the count never promises more than the list shows.
 */
function usableRows(items: readonly (MeetingActionItem | string)[]): MeetingActionItem[] {
    return items
        .map((item, index): MeetingActionItem => (typeof item === 'string'
            ? { id: `row-${index}`, text: item }
            : { ...item, id: item?.id ?? `row-${index}` }))
        .filter((item) => typeof item.text === 'string' && item.text.trim() !== '');
}

/**
 * The two structured artifacts extracted alongside action items: decisions
 * that were made, and the questions raised (open ones badged). Renders
 * nothing at all for older notes that predate the extraction — no empty
 * cards, no upgrade nag; Regenerate backfills them.
 */
export default function DecisionsQuestionsPanel({ decisions: rawDecisions = [], questions: rawQuestions = [], onSeek }: DecisionsQuestionsPanelProps) {
    const { t } = useTranslation();
    const decisions = usableRows(rawDecisions);
    const questions = usableRows(rawQuestions);
    if (!decisions.length && !questions.length) return null;

    return (
        <div className="flex flex-col gap-10">
            {decisions.length > 0 && (
                <ArtifactCard
                    icon={<Gavel className="size-3.5" />}
                    title={t('meeting_notes.decisions', 'Decisions')}
                    count={decisions.length}
                >
                    {decisions.map((d) => (
                        <ArtifactRow key={d.id} icon={<Gavel className="size-3.5" />} text={d.text} timestamp={d.timestamp} onSeek={onSeek} />
                    ))}
                </ArtifactCard>
            )}
            {questions.length > 0 && (
                <ArtifactCard
                    icon={<CircleHelp className="size-3.5" />}
                    title={t('meeting_notes.questions', 'Questions')}
                    // The total, matching the rows below it — unlike action
                    // items these are not a checklist, and a count of only the
                    // open ones read as a miscount next to five listed rows.
                    count={questions.length}
                >
                    {questions.map((q) => (
                        <ArtifactRow key={q.id} icon={<CircleHelp className="size-3.5" />} text={q.text} timestamp={q.timestamp} onSeek={onSeek}
                            badge={q.open
                                ? { label: t('meeting_notes.question_open', 'open'), tone: 'open' }
                                : { label: t('meeting_notes.question_answered', 'answered'), tone: 'muted' }}
                        />
                    ))}
                </ArtifactCard>
            )}
        </div>
    );
}

const XS = 'text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)]';

function ArtifactCard({ title, count, children }: { icon: ReactNode; title: string; count: number; children: ReactNode }) {
    return (
        <section>
            <h2 className="m-0 mb-3 flex items-center gap-2 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {title}
                {count > 0 && (
                    <span className={`rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium tabular-nums text-[var(--ui-text-muted)] ${XS}`}>
                        {count}
                    </span>
                )}
            </h2>
            <ul className="m-0 list-none divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-0">
                {children}
            </ul>
        </section>
    );
}

function ArtifactRow({ icon, text, timestamp, badge, onSeek }: { icon: ReactNode; text?: string; timestamp?: string; badge?: ArtifactBadge; onSeek?: (seconds: number) => void }) {
    const seconds = toSeconds(timestamp);
    return (
        <li className="flex items-start gap-3 px-4 py-3">
            <span className="mt-1 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true">{icon}</span>
            <span className="min-w-0 flex-1 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text)]">{text}</span>
            {badge && (
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-medium ${XS} ${badge.tone === 'open' ? 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]'}`}>
                    {badge.label}
                </span>
            )}
            {onSeek && seconds !== null && (
                <button
                    type="button"
                    onClick={() => onSeek(seconds)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--ui-radius-sm)] tabular-nums text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:underline ${XS}`}
                >
                    <Clock className="size-3" aria-hidden="true" />
                    {timestamp}
                </button>
            )}
        </li>
    );
}

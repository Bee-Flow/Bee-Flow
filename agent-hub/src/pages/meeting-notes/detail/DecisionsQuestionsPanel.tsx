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
        <div className="flex flex-col gap-3">
            {decisions.length > 0 && (
                <ArtifactCard
                    icon={<Gavel className="w-4 h-4" />}
                    title={t('meeting_notes.decisions', 'Decisions')}
                    count={decisions.length}
                >
                    {decisions.map((d) => (
                        <ArtifactRow key={d.id} text={d.text} timestamp={d.timestamp} onSeek={onSeek} />
                    ))}
                </ArtifactCard>
            )}
            {questions.length > 0 && (
                <ArtifactCard
                    icon={<CircleHelp className="w-4 h-4" />}
                    title={t('meeting_notes.questions', 'Questions')}
                    // The total, matching the rows below it — unlike action
                    // items these are not a checklist, and a count of only the
                    // open ones read as a miscount next to five listed rows.
                    count={questions.length}
                >
                    {questions.map((q) => (
                        <ArtifactRow key={q.id} text={q.text} timestamp={q.timestamp} onSeek={onSeek}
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

function ArtifactCard({ icon, title, count, children }: { icon: ReactNode; title: string; count: number; children: ReactNode }) {
    return (
        <div>
            <h2 className="text-sm font-semibold flex items-center gap-2 mb-2 text-[var(--text-primary)]">
                {icon}
                {title}
                {count > 0 && (
                    <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-muted)]">
                        {count}
                    </span>
                )}
            </h2>
            <ul
                className="divide-y rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-default)]"
            >
                {children}
            </ul>
        </div>
    );
}

function ArtifactRow({ text, timestamp, badge, onSeek }: { text?: string; timestamp?: string; badge?: ArtifactBadge; onSeek?: (seconds: number) => void }) {
    const seconds = toSeconds(timestamp);
    return (
        <li className="px-3 py-2.5 border-[var(--border-subtle)]">
            <div className="flex items-start gap-2">
                <span className="flex-1 min-w-0 text-sm text-[var(--text-primary)]">{text}</span>
                {badge && (
                    <span
                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                        style={badge.tone === 'open'
                            ? { background: 'color-mix(in srgb, var(--warning) 15%, transparent)', color: 'var(--warning-ink)' }
                            : { background: 'var(--bg-tertiary)', color: 'var(--text-muted)' }}
                    >
                        {badge.label}
                    </span>
                )}
            </div>
            {onSeek && seconds !== null && (
                <button
                    type="button"
                    onClick={() => onSeek(seconds)}
                    className="inline-flex items-center gap-1 mt-1 text-[11px] hover:text-[var(--accent-primary)] transition-colors [color:var(--text-muted)]!"
                >
                    <Clock className="w-3 h-3" />
                    {timestamp}
                </button>
            )}
        </li>
    );
}

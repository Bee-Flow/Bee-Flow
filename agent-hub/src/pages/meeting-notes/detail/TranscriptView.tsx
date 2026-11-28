import React, { useMemo, useState } from 'react';
import { CircleHelp, Gavel, ListChecks, MoreHorizontal, Search } from 'lucide-react';
import SpeakerLegend from './SpeakerLegend';
import TranscriptLineMenu from './TranscriptLineMenu';
import useTranslation from '@/hooks/useTranslation';
import { formatDuration, formatSpeakerLabel } from '../lib/format';
import { buildSpeakerColorMap, segmentSpeakerId, speakerColor } from '../lib/playerData';
import { buildLineMarks, type LineMark } from '../lib/transcriptLines';
import type { PlayerSegment } from './player/player.types';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';
import type { MeetingActionItem, MeetingNote } from './meetingDetailTypes';

/**
 * The transcript tab (Meeting Notes artboard 1b, plan M4).
 *
 * Three columns — `110px | 1fr | 150px`:
 *
 *   when + who    the clock (seeks the player) and the speaker, colour-coded
 *                 from the same rank-based map the timeline and the legend use
 *   the sentence  with the search term highlighted
 *   what it is    the classification chips for this line, and the popover
 *
 * ── THE THIRD COLUMN IS A MIRROR, NOT A SECOND TRUTH ────────────────
 * A chip appears because an action item, a decision or a question on the note
 * carries this line's `segmentIndex` — `buildLineMarks` (lib/transcriptLines.js)
 * is an INDEX over the lists the note already holds. Nothing is counted here:
 * `buildFollowUpStats` (lib/insightsMetrics.js) remains the one place that
 * counts follow-ups, so the transcript can never disagree with the Insights
 * tab about how many there are.
 *
 * That also means the mirror is honest about deletion: remove the action on
 * the card and the chip goes with it, because there was only ever one fact.
 *
 * ── FILTERING KEEPS THE REAL LINE NUMBER ────────────────────────────
 * A filtered list is rendered, but every row carries its index in the
 * UNFILTERED `segments` array. The rendered position is a view; the anchor an
 * artifact stores has to survive the search box being cleared, and an artifact
 * written against a filtered index would point at a different sentence the
 * moment anybody typed in it.
 */

/** The three marks a line can carry — icon and colour per kind. */
const MARK_STYLE = Object.freeze({
    action: { Icon: ListChecks, color: 'var(--accent-primary)' },
    decision: { Icon: Gavel, color: 'var(--success)' },
    question: { Icon: CircleHelp, color: 'var(--warning)' },
});

interface TranscriptViewProps {
    segments?: PlayerSegment[];
    speakers?: React.ComponentProps<typeof SpeakerLegend>['speakers'];
    fullText?: string;
    meeting?: Partial<MeetingNote> | null;
    onSeek?: (tsOrSec: number | string) => void;
    onEditSpeakers?: (() => void) | undefined;
    onAddLineAction?: ((item: MeetingActionItem | null) => Promise<boolean>) | null;
    onAddLineDecision?: ((item: MeetingActionItem | null) => Promise<boolean>) | null;
}

type OpenMenu = { index: number; el: EventTarget & HTMLButtonElement };

export default function TranscriptView({
    segments = [],
    speakers = [],
    fullText = '',
    meeting = null,
    onSeek,
    onEditSpeakers,
    onAddLineAction = null,
    onAddLineDecision = null,
}: TranscriptViewProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [speakerFilter, setSpeakerFilter] = useState<string | null>(null);
    const [selected, setSelected] = useState<number | null>(null);   // index into `segments`
    // The open popover, as the line it belongs to AND the button it hangs off.
    // The element is captured in the click handler rather than kept in a map
    // of refs read during render: AnchoredMenu only ever reads `.current`, and
    // a ref per line would be one ref per sentence of a two-hour meeting.
    const [menu, setMenu] = useState<{ index: number; el: EventTarget & HTMLButtonElement; } | null>(null);           // { index, el }
    // Same rank-based assignment the timeline rows and legend use — one color
    // per person across every surface.
    const colorMap = useMemo(() => buildSpeakerColorMap(speakers), [speakers]);
    const marks = useMemo(() => buildLineMarks(meeting), [meeting]);

    const filtered = useMemo(() => {
        const q = query.toLowerCase();
        // The index rides along, so a row always knows which line of the
        // meeting it is — not which row of the filtered view.
        return segments
            .map((seg, index) => ({ seg, index }))
            .filter(({ seg }) => (!speakerFilter || (seg.speaker || seg.speakerId) === speakerFilter))
            .filter(({ seg }) => (!q || (seg.text || '').toLowerCase().includes(q)));
    }, [segments, speakerFilter, query]);

    if (segments.length === 0) {
        return (
            <div className="rounded-xl border px-4 py-6 text-sm whitespace-pre-wrap bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-primary)]">
                {fullText || t('meetings.transcript_none', 'No transcript available.')}
            </div>
        );
    }

    const openSegment = menu ? segments[menu.index] : null;

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex min-w-[220px] flex-1 items-center">
                    <span className="sr-only">{t('meetings.transcript_search', 'Search transcript…')}</span>
                    <Search className="pointer-events-none absolute left-3 size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t('meetings.transcript_search', 'Search transcript…')}
                        className="h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] pl-9 pr-3 text-[length:var(--ui-text-md)] text-[var(--ui-text)] outline-none placeholder:text-[var(--ui-text-subtle)] focus:bg-[var(--ui-bg-surface)] focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-[color:var(--ui-focus)]"
                    />
                </label>
                {query && (
                    <span className="text-[length:var(--ui-text-sm)] tabular-nums text-[var(--ui-text-muted)]" role="status" data-testid="transcript-match-count">
                        {t('meetings_v2.transcript_matches', '{count} of {total} lines', { count: filtered.length, total: segments.length })}
                    </span>
                )}
                <SpeakerLegend speakers={speakers} colorMap={colorMap} activeId={speakerFilter} onSelect={setSpeakerFilter} onEdit={onEditSpeakers} />
            </div>
            <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] py-2">
                <ul className="m-0 list-none p-0">
                    {filtered.length === 0 && (
                        <li className="px-4 py-6 text-center text-[length:var(--ui-text-md)] text-[var(--ui-text-muted)]">
                            {t('meetings.transcript_no_matches', 'No matching segments.')}
                        </li>
                    )}
                    {filtered.map(({ seg, index }, at) => (
                        <TranscriptRow
                            key={index}
                            segment={seg}
                            // A new speaker opens a block with their name; the same speaker carries on without it.
                            sameSpeaker={at > 0 && segmentSpeakerId(filtered[at - 1].seg) === segmentSpeakerId(seg)}
                            index={index}
                            query={query}
                            color={speakerColor(colorMap, segmentSpeakerId(seg))}
                            marks={marks.get(index) || null}
                            selected={selected === index}
                            menuOpen={menu?.index === index}
                            onSelect={() => setSelected(index)}
                            onOpenMenu={(el) => { setSelected(index); setMenu({ index, el }); }}
                            onSeek={onSeek}
                            t={t}
                        />
                    ))}
                </ul>
            </div>
            {/* ONE menu for the whole list. A popover per row would mount a
                portal, a document listener and three empty branch lists for
                every line of a two-hour meeting. */}
            {openSegment && (
                <TranscriptLineMenu
                    open
                    onClose={() => setMenu(null)}
                    anchorRef={{ current: (menu as OpenMenu).el }}
                    segment={openSegment}
                    segmentIndex={(menu as OpenMenu).index}
                    speakerLabel={formatSpeakerLabel(segmentSpeakerId(openSegment), t)}
                    meeting={meeting}
                    onAddAction={onAddLineAction}
                    onAddDecision={onAddLineDecision}
                />
            )}
        </div>
    );
}

interface TranscriptRowProps {
    segment: PlayerSegment;
    /** The line before it (as shown) is by the same speaker: no name above this one. */
    sameSpeaker: boolean;
    index: number;
    query: string;
    color: string;
    marks: LineMark[] | null;
    selected: boolean;
    menuOpen: boolean;
    onSelect: () => void;
    onOpenMenu: (value: EventTarget & HTMLButtonElement) => void;
    onSeek?: (tsOrSec: number | string) => void;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
}

function TranscriptRow({ segment, sameSpeaker, index, query, color, marks, selected, menuOpen, onSelect, onOpenMenu, onSeek, t }: TranscriptRowProps) {
    // The line's tint follows its FIRST mark: a line that is both an action
    // and a decision is tinted once, by the first kind in LINE_KINDS order, so
    // two marks never mix into a colour that means neither.
    const lead = marks?.[0] ? MARK_STYLE[marks[0].kind] : null;
    return (
        <li
            data-testid="transcript-row"
            data-segment-index={index}
            onClick={onSelect}
            className={`group grid grid-cols-[64px_minmax(0,1fr)_auto] gap-x-3 px-4 ${sameSpeaker ? 'pt-1 pb-1' : 'pt-3 pb-1'}`}
            style={{
                background: lead ? `color-mix(in srgb, ${lead.color} 7%, transparent)` : undefined,
                // The canvas's "this one" outline (index.css @keyframes
                // bf-node-pulse), which animates outline-color only — so
                // selecting a line cannot shift the lines under the cursor.
                // --bf-pulse-color gets the same token the outline does; the
                // keyframe overrides the shorthand's colour, and without it
                // the pulse would breathe a different colour than the border.
                outline: selected ? '2px solid var(--ui-focus)' : 'none',
                outlineOffset: -2,
                animation: selected ? 'bf-node-pulse 1.6s ease-in-out infinite' : undefined,
                '--bf-pulse-color': 'var(--ui-focus)',
            } as React.CSSProperties}
        >
            {/* The time plays the recording from this line. */}
            <button
                type="button"
                onClick={() => onSeek?.(segment.start || 0)}
                title={t('meetings_v2.play_from_here', 'Play from here')}
                className={`self-start rounded-[var(--ui-radius-sm)] text-left font-mono text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-md)] tabular-nums text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] hover:underline ${sameSpeaker ? '' : 'mt-[22px]'}`}
            >
                {formatDuration(segment.start || 0)}
            </button>
            <div className="min-w-0">
                {!sameSpeaker && (
                    <div className="mb-0.5 flex items-center gap-1.5 text-[length:var(--ui-text-sm)] font-semibold text-[var(--ui-text)]" data-testid="transcript-speaker">
                        <span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
                        <span className="truncate">{formatSpeakerLabel(segmentSpeakerId(segment), t)}</span>
                    </div>
                )}
                <p className="m-0 max-w-[72ch] text-[length:var(--ui-text-md)] leading-relaxed text-[var(--ui-text)]">
                    {highlight(segment.text || '', query)}
                </p>
            </div>
            <div className={`flex flex-wrap items-start justify-end gap-1 ${sameSpeaker ? '' : 'mt-[22px]'}`}>
                {(marks || []).map((mark) => <MarkChip key={`${mark.kind}-${mark.id}`} mark={mark} t={t} />)}
                <button
                    type="button"
                    onClick={(e) => onOpenMenu(e.currentTarget)}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    data-testid="transcript-line-menu-trigger"
                    aria-label={t('meetings.line_menu', 'What is this line?')}
                    className={`shrink-0 rounded-[var(--ui-radius-sm)] p-0.5 text-[var(--ui-text-subtle)] transition-opacity hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)] focus-visible:opacity-100 group-hover:opacity-100 ${menuOpen ? 'opacity-100' : 'opacity-0 pointer-coarse:opacity-100'}`}
                >
                    <MoreHorizontal className="size-4" aria-hidden="true" />
                </button>
            </div>
        </li>
    );
}

/** What came out of this line, in one chip. */
interface MarkChipProps {
    t: TranslateFn;
    mark: LineMark;
}

function MarkChip({ mark, t }: MarkChipProps) {
    const skin = MARK_STYLE[mark.kind];
    if (!skin) return null;
    const { Icon, color } = skin;
    // The chip and the popover row say the same word about the same thing, so
    // they share the key rather than growing a second one with identical text.
    // The grammar decision sits around the KEY, never inside a sentence: an
    // answered question is a different label, not a suffix bolted onto one.
    const label = {
        action: t('meetings.line_action', 'Action'),
        decision: t('meetings.line_decision', 'Decision'),
        question: mark.open === false
            ? t('meetings.line_question_answered', 'Answered')
            : t('meetings.line_question', 'Question'),
    }[mark.kind];
    return (
        <span
            data-testid={`line-mark-${mark.kind}`}
            title={mark.text || label}
            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full max-w-full"
            style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }}
        >
            <Icon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
        </span>
    );
}

function highlight(text: string, query: string) {
    if (!query) return text;
    try {
        const parts = text.split(new RegExp(`(${escapeRegex(query)})`, 'ig'));
        return parts.map((p, i) => (
            p.toLowerCase() === query.toLowerCase()
                ? <mark key={i} className="[background:rgba(255,212,0,0.35)] [color:inherit] [border-radius:2px] [padding:0_2px]">{p}</mark>
                : <React.Fragment key={i}>{p}</React.Fragment>
        ));
    } catch (_) { return text; }
}
function escapeRegex(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

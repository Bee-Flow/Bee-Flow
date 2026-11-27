import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, CheckSquare, History, ListChecks, Clock, Pencil } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
// The strict parser (null for junk), NOT parseTimestampToSeconds (junk → 0):
// an unreadable model timestamp must lose its chip, not seek to 0:00.
import { toSeconds } from '../lib/timelineMarkers';
import DestinationPicker from './DestinationPicker';
import { actionItemKey } from './actionItemKey';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DestinationRecord } from '../lib/actionDestinations';
import type { MeetingActionItem, MeetingNote } from './meetingDetailTypes';

interface ActionItemsListProps {
    items?: MeetingActionItem[];
    meeting?: MeetingNote | null;
    onToggle?: (id: string | undefined) => void;
    onEdit?: (id: string | undefined, text: string) => void;
    onSeek?: (seconds: number) => void;
    onSetDestination?: (id: string | undefined, destination: DestinationRecord | null) => void;
    /** Opens "Make tasks": the button is drawn only with it, and only while an item is open. */
    onMakeTasks?: () => void;
}

interface ActionItemRowProps {
    item: MeetingActionItem;
    itemKey: string;
    editing: boolean;
    draft: string;
    onDraftChange: (draft: string) => void;
    onToggle: () => void;
    /** False for a reader: the checkbox is drawn, but not as something to press. */
    canToggle: boolean;
    onStartEdit: () => void;
    onCommit: () => void;
    onCancel: () => void;
    onSeek?: (seconds: number) => void;
    canEdit: boolean;
    meeting: MeetingNote | null;
    onSetDestination?: (id: string | undefined, destination: DestinationRecord | null) => void;
    onMakeTasks?: () => void;
    t: TranslateFn;
}

interface ActionItemMetaProps {
    item: MeetingActionItem;
    itemKey: string;
    onSeek?: (seconds: number) => void;
    meeting: MeetingNote | null;
    onSetDestination?: (id: string | undefined, destination: DestinationRecord | null) => void;
    onMakeTasks?: () => void;
    t: TranslateFn;
}

/**
 * The action cards (Meeting Notes artboard 1a, right column).
 *
 * ── WHO SEES A DESTINATION ──────────────────────────────────────────
 * The chip names another object — an automation, a table, a knowledge base — that
 * lives in the OWNER's workspace, and a published note is read by colleagues
 * who may have no access to any of the three. So the chip is drawn only when
 * `onSetDestination` is given, which MeetingDetail does for the owner alone.
 * Same narrowing the server already makes for the Used-by rows, where
 * `redactForeign` withholds the title of anything owned by someone else: the
 * existence of a link is not what needs hiding, the NAME is.
 */
export default function ActionItemsList({ items = [], meeting = null, onToggle, onEdit, onSeek, onSetDestination, onMakeTasks }: ActionItemsListProps) {
    const { t } = useTranslation();
    // Keyed by actionItemKey (the id, or the position for a legacy item
    // without one), never by `item.id` alone: id-less items all share
    // `undefined`, and one edit would open, and rewrite, every one of them.
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [draft, setDraft] = useState('');

    // When any item carries a spoken deadline, dated items float up in due
    // order; undated ones keep their original (discussion) order below.
    // Stable sort, so toggling done never reshuffles rows.
    const sorted = useMemo(() => {
        const keyed = items.map((item, index) => ({ item, key: actionItemKey(item, index) }));
        if (!items.some((i) => i && i.due)) return keyed;
        return keyed.sort(({ item: a }, { item: b }) => (a.due && b.due
            ? a.due.localeCompare(b.due)
            : a.due ? -1 : b.due ? 1 : 0));
    }, [items]);

    const startEdit = (item: MeetingActionItem, key: string) => {
        if (!onEdit) return;
        setEditingKey(key);
        setDraft(item.text || '');
    };

    const cancelEdit = () => {
        setEditingKey(null);
        setDraft('');
    };

    const commitEdit = (item: MeetingActionItem, key: string) => {
        const trimmed = draft.trim();
        if (trimmed && trimmed !== item.text) {
            onEdit?.(key, trimmed);
        }
        cancelEdit();
    };

    return (
        <div className="flex flex-col gap-3 h-full">
            <ActionItemsHeader t={t} open={items.filter((i) => !i.done).length} onMakeTasks={onMakeTasks} />
            <div className="flex-1 overflow-auto rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-default)]">
                {items.length === 0 ? (
                    <div className="text-sm text-center py-10 px-4 text-[var(--text-muted)]">
                        {t('meetings.no_action_items', 'No action items detected.')}
                    </div>
                ) : (
                    <ul className="divide-y border-[var(--border-subtle)]">
                        {sorted.map(({ item, key }) => (
                            <ActionItemRow
                                key={key}
                                item={item}
                                itemKey={key}
                                editing={editingKey === key}
                                draft={draft}
                                onDraftChange={setDraft}
                                onToggle={() => onToggle?.(key)}
                                canToggle={!!onToggle}
                                onStartEdit={() => startEdit(item, key)}
                                onCommit={() => commitEdit(item, key)}
                                onCancel={cancelEdit}
                                onSeek={onSeek}
                                canEdit={!!onEdit}
                                meeting={meeting}
                                onSetDestination={onSetDestination}
                                onMakeTasks={onMakeTasks}
                                t={t}
                            />
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}

function ActionItemRow({ item, itemKey, editing, draft, onDraftChange, onToggle, canToggle, onStartEdit, onCommit, onCancel, onSeek, canEdit, meeting, onSetDestination, onMakeTasks, t }: ActionItemRowProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (editing && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [editing]);

    return (
        <li className="px-3 py-2.5 flex items-start gap-3 group">
            <button
                type="button"
                onClick={onToggle}
                disabled={!canToggle}
                aria-label={item.done ? t('meetings.mark_not_done', 'Mark not done') : t('meetings.mark_done', 'Mark done')}
                className="mt-0.5 w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors disabled:cursor-default"
                style={{
                    background: item.done ? 'var(--accent-primary)' : 'transparent',
                    borderColor: item.done ? 'var(--accent-primary)' : 'var(--border-default)',
                }}
            >
                {item.done && <Check className="w-3 h-3 [color:var(--accent-primary-fg)]" aria-hidden="true" />}
            </button>
            <div className="flex-1 min-w-0">
                {editing ? (
                    <input
                        ref={inputRef}
                        value={draft}
                        onChange={(e) => onDraftChange(e.target.value)}
                        onBlur={onCommit}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); onCommit(); }
                            if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
                        }}
                        aria-label={t('meetings.edit_action_item', 'Edit action item')}
                        className="w-full px-2 py-1 rounded text-sm border outline-none [background:var(--bg-primary)] [border-color:var(--border-default)] [color:var(--text-primary)]!"
                    />
                ) : (
                    <button
                        type="button"
                        onClick={canEdit ? onStartEdit : undefined}
                        disabled={!canEdit}
                        className={`text-left text-sm w-full ${item.done ? 'line-through opacity-60' : ''} ${canEdit ? 'cursor-text hover:bg-[var(--bg-tertiary)] rounded px-1 -mx-1 transition-colors' : ''} text-[var(--text-primary)]`}
                        title={canEdit ? t('meetings.click_to_edit', 'Click to edit') : undefined}
                    >
                        {item.text}
                        {canEdit && <Pencil className="inline w-3 h-3 ml-1.5 opacity-0 group-hover:opacity-50 transition-opacity align-baseline" aria-hidden="true" />}
                    </button>
                )}
                <ActionItemMeta
                    item={item}
                    itemKey={itemKey}
                    onSeek={onSeek}
                    meeting={meeting}
                    onSetDestination={onSetDestination}
                    onMakeTasks={onMakeTasks}
                    t={t}
                />
            </div>
        </li>
    );
}

/** The line under the sentence: who, when, by when — and where it went. */
function ActionItemMeta({ item, itemKey, onSeek, meeting, onSetDestination, onMakeTasks, t }: ActionItemMetaProps) {
    return (
        <div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--text-muted)]">
            {item.assignee && (
                <span className="inline-flex items-center gap-1">
                    <span className="w-4 h-4 rounded-full text-[9px] font-semibold flex items-center justify-center bg-[var(--bg-tertiary)] text-[var(--text-secondary)]" aria-hidden="true">
                        {(item.assignee[0] || '?').toUpperCase()}
                    </span>
                    {item.assignee}
                </span>
            )}
            {onSeek && toSeconds(item.timestamp) !== null && (
                <button
                    type="button"
                    onClick={() => onSeek(toSeconds(item.timestamp) as number)}
                    className="inline-flex items-center gap-1 hover:text-[var(--accent-primary)] transition-colors"
                >
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {item.timestamp}
                </button>
            )}
            {item.due && <DueChip due={item.due} done={item.done} t={t} />}
            {item.orphaned && <KeptChip t={t} />}
            {/* Right-aligned, after the avatar / seek / deadline that artboard
                1a keeps exactly as they were. */}
            {onSetDestination && (
                <DestinationPicker
                    item={item}
                    meeting={meeting}
                    onPicked={(destination: DestinationRecord | null) => onSetDestination(itemKey, destination)}
                    onMakeTasks={onMakeTasks}
                />
            )}
        </div>
    );
}

/**
 * "Kept": the newest AI pass no longer produced this point, but it has stayed because
 * someone ticked it off or retyped the text.
 *
 * The server can no longer recognise such a point in the fresh list (see `anchorKey`
 * in server/core/meetingNotes/actionItems.js), and throw-away-and-create-again would
 * wipe the human input after all. So it stays, and then the card must SAY that,
 * otherwise it claims that the AI has just produced it.
 */
function KeptChip({ t }: { t: TranslateFn }) {
    return (
        <span
            className="inline-flex items-center gap-1 text-[var(--warning)]"
            title={t('meetings.action_kept_title', 'The latest regeneration no longer found this action. It was kept because it had been checked off or edited — nothing was deleted.')}
        >
            <History className="w-3 h-3" aria-hidden="true" />
            {t('meetings.action_kept', 'kept')}
        </span>
    );
}

/** Spoken deadline ("YYYY-MM-DD"); --error once it's past and the item isn't done. */
function DueChip({ due, done, t }: { due: string; done?: boolean; t: TranslateFn }) {
    // Compare against the viewer's LOCAL date. toISOString() is UTC, which in
    // CEST turns an item due today into "overdue" for the first two hours
    // after midnight.
    const overdue = !done && due < localToday();
    return (
        <span
            className="inline-flex items-center gap-1 tabular-nums"
            style={{ color: overdue ? 'var(--error)' : 'var(--text-muted)' }}
            title={overdue ? t('meetings.overdue_title', 'Overdue') : t('meetings.due_title', 'Due date')}
        >
            <CalendarDays className="w-3 h-3" aria-hidden="true" />
            {due}
            {overdue && <span className="font-semibold">· {t('meetings.overdue', 'overdue')}</span>}
        </span>
    );
}

/** Today as "YYYY-MM-DD" in the viewer's timezone. */
function localToday() {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "Action items (n)" and, while an item is open, "Make tasks (n)" beside it. */
function ActionItemsHeader({ t, open, onMakeTasks }: { t: TranslateFn; open: number; onMakeTasks?: () => void }) {
    return (
        <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2 text-[var(--text-primary)]">
                <ListChecks className="w-4 h-4" aria-hidden="true" />
                {t('meetings.action_items', 'Action items')}
                <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-muted)]">{open}</span>
            </h2>
            {onMakeTasks && open > 0 && (
                <button type="button" onClick={onMakeTasks} data-testid="action-items-make-tasks"
                    className="ml-auto inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] font-medium border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]">
                    <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    {t('meeting_notes.make_tasks_n', 'Make tasks ({count})', { count: open })}
                </button>
            )}
        </div>
    );
}

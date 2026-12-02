import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CalendarDays, Check, CheckSquare, History, Clock, Pencil } from 'lucide-react';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { intlLocale } from '@/hooks/useLocaleFormat';
// The strict parser (null for junk), NOT parseTimestampToSeconds (junk → 0):
// an unreadable model timestamp must lose its chip, not seek to 0:00.
import { toSeconds } from '../lib/timelineMarkers';
import DestinationPicker from './DestinationPicker';
import { actionItemKey } from './actionItemKey';
import { Face } from './MeetingFaces';
import { meetingPeople, type MeetingPerson } from '../lib/meetingPeople';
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
    /** Opens "Add to tasks": the button is drawn only with it, and only while an open item is not a task yet. */
    onMakeTasks?: () => void;
    /** The tasks the items already became (action item id → task id), each shown as "In tasks". */
    taskLinks?: ReadonlyMap<string, string>;
    /** The address of one of those tasks; without it "In tasks" is plain text. */
    taskHref?: (taskId: string) => string;
    /** Opens a task in the app (the link's click); the href stays for a new tab. */
    onOpenTask?: (taskId: string) => void;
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
    task: TaskLink | null;
    people: readonly MeetingPerson[];
    t: TranslateFn;
}

/** The task an item became, with where it lives. */
interface TaskLink {
    href: string | null;
    open: (() => void) | null;
}

interface ActionItemMetaProps {
    people: readonly MeetingPerson[];
    item: MeetingActionItem;
    itemKey: string;
    onSeek?: (seconds: number) => void;
    meeting: MeetingNote | null;
    onSetDestination?: (id: string | undefined, destination: DestinationRecord | null) => void;
    onMakeTasks?: () => void;
    task: TaskLink | null;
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
export default function ActionItemsList({ items = [], meeting = null, onToggle, onEdit, onSeek, onSetDestination, onMakeTasks, taskLinks, taskHref, onOpenTask }: ActionItemsListProps) {
    const { t } = useTranslation();
    // Keyed by actionItemKey (the id, or the position for a legacy item
    // without one), never by `item.id` alone: id-less items all share
    // `undefined`, and one edit would open, and rewrite, every one of them.
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    // The same faces (and tints) as the meeting's header: an assignee who spoke there is the same colour here.
    const people = useMemo(() => meetingPeople(meeting as Parameters<typeof meetingPeople>[0], t), [meeting, t]);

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
        <section className="flex flex-col gap-3" aria-labelledby="meeting-actions-heading">
            <ActionItemsHeader
                t={t}
                open={items.filter((i) => !i.done).length}
                toTask={items.filter((i) => !i.done && !(i.id && taskLinks?.has(i.id))).length}
                onMakeTasks={onMakeTasks}
            />
            <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                {items.length === 0 ? (
                    <p className={cx('m-0 px-4 py-6 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('meetings.no_action_items', 'No action items detected.')}
                    </p>
                ) : (
                    <ul className="m-0 list-none divide-y divide-[var(--ui-border)] p-0">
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
                                task={taskOf(item, taskLinks, taskHref, onOpenTask)}
                                people={people}
                                t={t}
                            />
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}

function ActionItemRow({ item, itemKey, editing, draft, onDraftChange, onToggle, canToggle, onStartEdit, onCommit, onCancel, onSeek, canEdit, meeting, onSetDestination, onMakeTasks, task, people, t }: ActionItemRowProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (editing && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [editing]);

    return (
        <li className="group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-[var(--ui-bg-subtle)]">
            <button
                type="button"
                onClick={onToggle}
                disabled={!canToggle}
                aria-label={item.done ? t('meetings.mark_not_done', 'Mark not done') : t('meetings.mark_done', 'Mark done')}
                className={cx(
                    'mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors disabled:cursor-default',
                    item.done ? 'border-[var(--ui-success)] bg-[var(--ui-success)]' : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] enabled:hover:border-[var(--ui-text-muted)]',
                    FOCUS_RING,
                )}
            >
                {item.done && <Check className="size-3 text-[var(--ui-bg-surface)]" strokeWidth={3} aria-hidden="true" />}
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
                        className={cx('w-full rounded-[var(--ui-radius-sm)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 py-1 text-[var(--ui-text)] outline-none', FOCUS_RING, TEXT_MD)}
                    />
                ) : (
                    <button
                        type="button"
                        onClick={canEdit ? onStartEdit : undefined}
                        disabled={!canEdit}
                        className={cx('w-full text-left text-[var(--ui-text)]', TEXT_MD, item.done && 'text-[var(--ui-text-muted)] line-through', canEdit && 'cursor-text')}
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
                    task={task}
                    people={people}
                    t={t}
                />
            </div>
        </li>
    );
}

/** The line under the sentence: who, when, by when — and where it went. */
function ActionItemMeta({ item, itemKey, onSeek, meeting, onSetDestination, onMakeTasks, task, people, t }: ActionItemMetaProps) {
    const owner = ownerOf(item.assignee, people);
    return (
        <div className={cx('mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
            {owner && (
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ui-text)]" data-testid="action-owner">
                    <Face person={owner.person} index={owner.index} size="sm" className="ring-0" />
                    {item.assignee}
                </span>
            )}
            {onSeek && toSeconds(item.timestamp) !== null && (
                <button
                    type="button"
                    onClick={() => onSeek(toSeconds(item.timestamp) as number)}
                    className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] tabular-nums hover:text-[var(--ui-text)] hover:underline', FOCUS_RING)}
                >
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {item.timestamp}
                </button>
            )}
            {item.due && <DueChip due={item.due} done={item.done} t={t} />}
            {item.orphaned && <KeptChip t={t} />}
            {task && <InTasks task={task} t={t} />}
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
    const { resolvedLocale } = useTranslation();
    // Compare against the viewer's LOCAL date. toISOString() is UTC, which in
    // CEST turns an item due today into "overdue" for the first two hours
    // after midnight.
    const overdue = !done && due < localToday();
    return (
        <span
            className={cx('inline-flex items-center gap-1 rounded-full px-1.5 py-px tabular-nums', overdue ? 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]')}
            title={overdue ? t('meetings.overdue_title', 'Overdue') : t('meetings.due_title', 'Due date')}
        >
            <CalendarDays className="w-3 h-3" aria-hidden="true" />
            <time dateTime={due}>{formatDue(due, resolvedLocale)}</time>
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

/** "Action items (n)" and, while an open item is not a task yet, "Add to tasks" beside it. */
function ActionItemsHeader({ t, open, toTask, onMakeTasks }: { t: TranslateFn; open: number; toTask: number; onMakeTasks?: () => void }) {
    return (
        <div className="flex items-center gap-3">
            <h2 id="meeting-actions-heading" className="m-0 flex items-center gap-2 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {t('meetings.action_items', 'Action items')}
                <span className={cx('rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {t('meetings_v2.open_count', '{count} open', { count: open })}
                </span>
            </h2>
            {onMakeTasks && toTask > 0 && (
                <Button size="sm" icon={CheckSquare} onClick={onMakeTasks} data-testid="action-items-make-tasks" className="ml-auto">
                    {t('meetings_page.add_to_tasks', 'Add to tasks')}
                </Button>
            )}
        </div>
    );
}

/** The task an item became: "In tasks", a link to it when the page knows where tasks live. */
function taskOf(item: MeetingActionItem, links: ReadonlyMap<string, string> | undefined, href: ((taskId: string) => string) | undefined, open: ((taskId: string) => void) | undefined): TaskLink | null {
    const taskId = item.id ? links?.get(item.id) : undefined;
    if (!taskId) return null;
    return { href: href ? href(taskId) : null, open: open ? () => open(taskId) : null };
}

/** "In tasks": a state, in the success tint, linking to the task where the page knows where tasks live. */
const IN_TASKS = 'inline-flex items-center gap-1 rounded-full bg-[var(--ui-success-soft)] px-1.5 py-px font-medium text-[var(--ui-success)]';

function InTasks({ task, t }: { task: TaskLink; t: TranslateFn }) {
    const label = t('meetings_page.in_tasks', 'In tasks');
    if (!task.href) {
        return <span className={IN_TASKS} data-testid="action-in-tasks"><CheckSquare className="size-3" aria-hidden="true" />{label}</span>;
    }
    return (
        <a
            href={task.href}
            data-testid="action-in-tasks"
            onClick={(e) => {
                if (!task.open || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                task.open();
            }}
            className={cx(IN_TASKS, 'underline-offset-2 hover:underline', FOCUS_RING)}
        >
            <CheckSquare className="w-3 h-3" aria-hidden="true" />
            {label}
            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
        </a>
    );
}

/** A due date in the interface's own date format ("1 Dec", "1 dec."); the year only when it is not this one. */
function formatDue(due: string, locale: string | undefined): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
    if (!m) return due;
    const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const sameYear = date.getFullYear() === new Date().getFullYear();
    try {
        return new Intl.DateTimeFormat(intlLocale(locale), sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
    } catch {
        return due;
    }
}

/** The face of an item's assignee: their tint in the header when they were there, else one of their own. */
function ownerOf(assignee: string | undefined, people: readonly MeetingPerson[]): { person: MeetingPerson; index: number } | null {
    const name = String(assignee || '').trim();
    if (!name || /^(unassigned|niet toegewezen)$/i.test(name)) return null;
    const index = people.findIndex((p) => p.id.toLowerCase() === name.toLowerCase());
    if (index >= 0) return { person: people[index], index };
    return { person: { id: name, name, unnamed: false }, index: [...name].reduce((n, c) => n + c.charCodeAt(0), 0) };
}

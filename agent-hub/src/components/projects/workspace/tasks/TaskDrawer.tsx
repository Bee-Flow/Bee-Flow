// One task, in a drawer next to the board (redesign 5.7.8). The five things a
// member needs are one block at the top: the title, status, who has it and
// when it is due, then priority and labels. Description, steps, links and
// comments follow.
//
// Every change saves at once: a choice (status, a person, a date) when it is
// made, text when the field is left or a moment after typing stops. "Saved"
// shows briefly next to the heading; there is no Save and no Cancel. Only the
// field that changed is sent, so a colleague's change to another field stays.
//
// A new task is one field: its title. Enter creates it, and the same drawer
// then shows the rest.

import { ChevronRight, Mic, Trash2, X } from 'lucide-react';
import React, { useEffect, useId, useState } from 'react';
import {
    TASK_PRIORITIES, useCreateTask, useProjectTasksQuery,
    type ProjectTask, type TaskInput, type TaskLink, type TaskPriority, type TaskStatus,
} from '@/api/queries/projectTasks';
import type { ProjectRole } from '@/api/queries/projects';
import CommentsPanel from '@/components/comments/CommentsPanel';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Menu } from '@/ui/Menu';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { useChatPeople } from '../chat/chatPeople';
import { draftKey } from '../chat/drafts';
import { isImeEnter } from '../chat/ime';
import { useTextDraft } from '../chat/useTextDraft';
import { useItemPin, type ItemPin } from '../../frame/useItemPin';
import { projectErrorText } from '../projectErrorText';
import type { WorkspaceUser } from '../types';
import { SelectField } from '../workspaceUi';
import { useAdvancedPlanning } from './advancedPlanning';
import TaskDateField from './TaskDateField';
import TaskStatusSelect, { TASK_SELECT_CLASS } from './TaskStatusSelect';
import TaskDescription from './TaskDescription';
import { ChecklistEditor, LabelsInput, MAX_LABELS } from './TaskFields';
import TaskLinks from './TaskLinks';
import { useTaskLinks } from './taskLinks';
import { AssigneeField, PlanningRows } from './TaskProperties';
import { SubItems } from './TaskRelations';
import { useAutoGrow } from './taskDialogParts';
import { canContainWorkItem, replaceVisibleLabels, sprintName, visibleLabels, workItemType, type WorkItemType } from './taskPlanning';
import { useBee, useTaskEditor, type Editor, type SaveState } from './useTaskEditor';
import { isOverdue, priorityLabel } from './taskText';
import './projectTasks.css';

const MAX_TITLE = 200;

/** What a new task starts with (the chat or thread it was made from, a preset of advanced planning). */
export interface NewTaskStart {
    links?: TaskLink[];
    title?: string;
    description?: string;
    itemType?: WorkItemType;
    parentTaskId?: string | null;
    /** Who has it from the start (a task of my own, made in "My tasks"). */
    assigneeIds?: string[];
}

export interface TaskDrawerProps {
    projectId: string;
    currentUser: WorkspaceUser | null;
    role: ProjectRole | null;
    canEdit: boolean;
    /** The task shown; null while a new one is being named. */
    task: ProjectTask | null;
    start?: NewTaskStart;
    labelSuggestions?: string[];
    onClose: () => void;
    /** A new task exists: the drawer goes on with it. */
    onCreated: (task: ProjectTask) => void;
    /** Present when the reader may delete this task. */
    onDelete?: (task: ProjectTask) => void;
    onOpenLink?: (link: TaskLink) => void;
}

function SavedMark({ state }: { state: SaveState }) {
    const { t } = useTranslation();
    const text = state === 'saving' ? t('project_work.tasks.saving', 'Saving…') : state === 'saved' ? t('project_work.tasks.saved', 'Saved') : '';
    return <span role="status" aria-live="polite" className={cx('text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="task-save-state">{text}</span>;
}

type HeadItem = ReturnType<ItemPin['menuItems']>[number];

function DrawerHead({ state, onClose, onDelete, items = [] }: { state: SaveState; onClose: () => void; onDelete?: () => void; items?: HeadItem[] }) {
    const { t } = useTranslation();
    const menu = [...items, ...(onDelete ? [{ id: 'delete', label: t('project_tasks.delete', 'Delete'), icon: Trash2, danger: true, onSelect: onDelete }] : [])];
    return (
        <header className="flex h-[var(--ui-height-header)] shrink-0 items-center gap-2 border-b border-[var(--ui-border)] pl-4 pr-2">
            <h2 className={cx('m-0 font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_tasks.edit_title', 'Task')}</h2>
            <SavedMark state={state} />
            <span className="flex-1" />
            {menu.length > 0 && <Menu label={t('project_tasks.card_actions', 'Task actions')} items={menu} />}
            <IconButton icon={X} label={t('project_tasks.close', 'Close')} onClick={onClose} data-testid="task-drawer-close" />
        </header>
    );
}

const TITLE_CLASS = 'block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[length:var(--ui-text-xl)] font-semibold leading-snug text-[var(--ui-text)] outline-none '
    + 'placeholder:text-[var(--ui-text-subtle)] focus:ring-0 disabled:opacity-100';

/** Enter in a title never adds a line: it does what the field is for (an IME's own Enter is left alone). */
function onTitleEnter(event: React.KeyboardEvent<HTMLTextAreaElement>, then: (field: HTMLTextAreaElement) => void) {
    if (event.key !== 'Enter' || isImeEnter(event)) return;
    event.preventDefault();
    then(event.currentTarget);
}

/** What a new task is made with besides its title; only what was chosen is sent. */
interface Draft { status: TaskStatus; assigneeIds?: string[]; dueDate: string; priority: TaskPriority }

/** The input of a new task: the title, and of the rest only what differs from a plain new task. */
function newTaskInput(title: string, draft: Draft, start: NewTaskStart | undefined, advanced: boolean): TaskInput {
    const input: TaskInput = { title, description: start?.description || undefined, links: start?.links?.length ? start.links : undefined, assigneeIds: draft.assigneeIds };
    if (draft.status !== 'todo') input.status = draft.status;
    if (draft.priority !== 'normal') input.priority = draft.priority;
    if (draft.dueDate) input.dueDate = draft.dueDate;
    if (advanced) Object.assign(input, { itemType: start?.itemType, parentTaskId: start?.parentTaskId || undefined });
    return input;
}

/** Status, who, when and priority of a task that does not exist yet: the same controls the task shows later. */
function NewTaskFields({ projectId, currentUser, draft, pick, busy }: {
    projectId: string; currentUser: WorkspaceUser | null; draft: Draft; pick: (change: Partial<Draft>) => void; busy: boolean;
}) {
    const { t } = useTranslation();
    const ids = useId();
    const people = useChatPeople(projectId, currentUser).people;
    return (
        <div className="-ml-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <TaskStatusSelect id={`${ids}-status`} value={draft.status} disabled={busy} onChange={status => pick({ status })} />
            <span className="min-w-0 max-w-[14rem]"><AssigneeField people={people} value={draft.assigneeIds ?? []} onChange={assigneeIds => pick({ assigneeIds })} disabled={busy} /></span>
            <TaskDateField id={`${ids}-due`} label={t('project_work.tasks.due', 'Due')} emptyText={t('project_work.tasks.no_due', 'No due date')} value={draft.dueDate}
                disabled={busy} onChange={dueDate => pick({ dueDate })} />
            <SelectField id={`${ids}-priority`} aria-label={t('project_tasks.priority_label', 'Priority')} bare wrapperClassName="relative inline-block" className={TASK_SELECT_CLASS}
                value={draft.priority} disabled={busy} onChange={change => pick({ priority: change.target.value as TaskPriority })}>
                {TASK_PRIORITIES.map(p => <option key={p} value={p}>{priorityLabel(t, p)}</option>)}
            </SelectField>
        </div>
    );
}

/**
 * A task that does not exist yet, in one step: the title with status, who, when and priority next to it, as the
 * task will look. Enter (or the button) makes it with all of that, and the same drawer goes on with the rest.
 */
function NewTask({ projectId, currentUser, start, onCreated, onClose }: Pick<TaskDrawerProps, 'projectId' | 'currentUser' | 'start' | 'onCreated' | 'onClose'>) {
    const { t } = useTranslation();
    const advanced = useAdvancedPlanning();
    const create = useCreateTask(projectId);
    // A title somebody started is there again the next time; one that came from a chat belongs to that chat.
    const [title, setTitle] = useTextDraft(start?.title ? undefined : draftKey(currentUser?.id, `new-task:${projectId}`), start?.title ?? '');
    const [draft, setDraft] = useState<Draft>(() => ({ status: 'todo', assigneeIds: start?.assigneeIds, dueDate: '', priority: 'normal' }));
    const [error, setError] = useState<string | null>(null);
    const ref = useAutoGrow(title);
    useEffect(() => { ref.current?.focus(); }, [ref]);
    const busy = create.isPending;
    const submit = () => {
        const clean = title.trim();
        if (!clean || busy) return;
        setError(null);
        create.mutate(newTaskInput(clean, draft, start, advanced), { onSuccess: (task) => { setTitle(''); onCreated(task); }, onError: failure => setError(projectErrorText(t, failure)) });
    };
    return (
        <>
            <DrawerHead state={busy ? 'saving' : 'idle'} onClose={onClose} />
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
                <label htmlFor="new-task-title" className="sr-only">{t('project_tasks.title_label', 'What needs to be done?')}</label>
                <textarea id="new-task-title" ref={ref} rows={1} value={title} maxLength={MAX_TITLE} disabled={busy}
                    placeholder={t('project_tasks.title_placeholder', 'Task title')}
                    onKeyDown={press => {
                        // Away from it, as with Close: what was typed is kept for the next time.
                        if (press.key === 'Escape' && !press.nativeEvent.isComposing) { press.stopPropagation(); onClose(); return; }
                        onTitleEnter(press, submit);
                    }}
                    onChange={change => setTitle(change.target.value.replace(/\n/g, ' '))}
                    className={TITLE_CLASS} data-testid="new-task-title" />
                <NewTaskFields projectId={projectId} currentUser={currentUser} draft={draft} pick={change => setDraft(prev => ({ ...prev, ...change }))} busy={busy} />
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_flow.tasks.new_hint_rest', 'Press Enter to make it. A description, steps and links can be added after that.')}</p>
                <Button variant="primary" size="sm" onClick={submit} disabled={!title.trim()} busy={busy} data-testid="new-task-create">
                    {t('project_flow.tasks.create', 'Create task')}
                </Button>
                {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
            </div>
        </>
    );
}

function TitleField({ id, editor, locked }: { id: string; editor: Editor; locked: boolean }) {
    const { t } = useTranslation();
    const { f } = editor;
    const ref = useAutoGrow(f.title);
    return (
        <>
            <label htmlFor={id} className="sr-only">{t('project_tasks.title_label', 'What needs to be done?')}</label>
            <textarea id={id} ref={ref} rows={1} value={f.title} maxLength={MAX_TITLE} disabled={locked}
                placeholder={t('project_tasks.title_placeholder', 'Task title')}
                onKeyDown={event => onTitleEnter(event, field => field.blur())}
                onChange={event => editor.edit({ title: event.target.value.replace(/\n/g, ' ') })} onBlur={editor.flushTitle}
                className={cx(TITLE_CLASS, f.status === 'done' && '!text-[var(--ui-text-muted)] line-through')} data-testid="task-title" />
        </>
    );
}

/** Status, who and when, then priority and labels: the block a member needs. */
function MainFields({ ids, editor, projectId, currentUser, locked, labelSuggestions }: {
    ids: string; editor: Editor; projectId: string; currentUser: WorkspaceUser | null; locked: boolean; labelSuggestions?: string[];
}) {
    const { t } = useTranslation();
    const { f, choose } = editor;
    const people = useChatPeople(projectId, currentUser).people;
    const userLabels = visibleLabels(f.labels);
    return (
        <>
            <div className="-ml-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                <TaskStatusSelect id={`${ids}-status`} value={f.status} disabled={locked} onChange={status => choose({ status })} />
                <span className="min-w-0 max-w-[14rem]"><AssigneeField people={people} value={f.assigneeIds} onChange={assigneeIds => choose({ assigneeIds })} disabled={locked} /></span>
                <TaskDateField id={`${ids}-due`} label={t('project_work.tasks.due', 'Due')} emptyText={t('project_work.tasks.no_due', 'No due date')} value={f.dueDate} min={f.startDate || undefined}
                    disabled={locked} danger={editor.invalidDates || isOverdue(f.dueDate || null, f.status)} onChange={dueDate => editor.chooseDate({ dueDate })} />
            </div>
            <div className="-ml-2 flex flex-wrap items-start gap-x-4 gap-y-1">
                <label className={cx('inline-flex items-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <span className="pl-2">{t('project_tasks.priority_label', 'Priority')}:</span>
                    <SelectField id={`${ids}-priority`} bare wrapperClassName="relative inline-block" className={TASK_SELECT_CLASS} value={f.priority} disabled={locked}
                        onChange={event => choose({ priority: event.target.value as TaskPriority })}>
                        {TASK_PRIORITIES.map(p => <option key={p} value={p}>{priorityLabel(t, p)}</option>)}
                    </SelectField>
                </label>
                <div className={cx('flex min-w-0 flex-1 items-start gap-2 pl-2 pt-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <span className="shrink-0">{t('project_tasks.labels', 'Labels')}:</span>
                    <div className="min-w-0 flex-1">
                        <LabelsInput value={userLabels} onChange={next => choose({ labels: replaceVisibleLabels(f.labels, next) })} disabled={locked} suggestions={labelSuggestions}
                            maxLabels={Math.max(0, MAX_LABELS - (f.labels.length - userLabels.length))} />
                    </div>
                </div>
            </div>
        </>
    );
}

/** Everything that may be the parent of an item of this type: not itself, nothing inside it, and only a type that can hold it. */
function parentOptionsOf(task: ProjectTask, pool: ProjectTask[], itemType: WorkItemType): ProjectTask[] {
    const inside = new Set<string>();
    let frontier = [task.id];
    while (frontier.length) {
        const next = pool.filter(candidate => frontier.includes(candidate.parentTaskId || '') && !inside.has(candidate.id));
        next.forEach(candidate => inside.add(candidate.id));
        frontier = next.map(candidate => candidate.id);
    }
    return pool.filter(candidate => candidate.id !== task.id && !inside.has(candidate.id) && canContainWorkItem(workItemType(candidate), itemType));
}

/** The start date, and under advanced planning the type, the points, the parent and the sprint. */
function MoreFields({ ids, editor, task, pool, locked, onOpen }: { ids: string; editor: Editor; task: ProjectTask; pool: ProjectTask[]; locked: boolean; onOpen?: (link: TaskLink) => void }) {
    const { t } = useTranslation();
    const advanced = useAdvancedPlanning();
    const [open, setOpen] = useState(false);
    const { f, choose } = editor;
    const changeType = (itemType: WorkItemType) => {
        const fits = !f.parentTaskId || pool.some(option => option.id === f.parentTaskId && canContainWorkItem(workItemType(option), itemType));
        choose(fits ? { itemType } : { itemType, parentTaskId: null });
    };
    return (
        <div>
            <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} data-testid="task-more-fields"
                className={cx('-ml-1 inline-flex h-7 items-center gap-1 rounded-[var(--ui-radius-sm)] px-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}>
                <ChevronRight className={cx('size-3.5 transition-transform', open && 'rotate-90')} aria-hidden="true" />{t('project_work.tasks.more_fields', 'More fields')}
            </button>
            {open && (
                <div className="mt-1 space-y-2">
                    <div className="-ml-2">
                        <TaskDateField id={`${ids}-start`} label={t('project_work.tasks.start', 'Start')} emptyText={t('project_work.tasks.no_start', 'No start date')} value={f.startDate}
                            max={f.dueDate || undefined} disabled={locked} danger={editor.invalidDates} onChange={startDate => editor.chooseDate({ startDate })} />
                    </div>
                    {advanced && (
                        <PlanningRows ids={ids} locked={locked} itemType={f.itemType} onItemType={changeType} points={f.storyPoints} onPoints={points => choose({ storyPoints: points })}
                            parentTaskId={f.parentTaskId} parentOptions={parentOptionsOf(task, pool, f.itemType)} parent={pool.find(item => item.id === f.parentTaskId) || null}
                            onParent={parentTaskId => choose({ parentTaskId })} sprint={sprintName({ labels: f.labels })} onOpen={onOpen} />
                    )}
                </div>
            )}
        </div>
    );
}

function FromMeeting({ projectId, task, onOpenLink }: { projectId: string; task: ProjectTask; onOpenLink?: (link: TaskLink) => void }) {
    const { t } = useTranslation();
    const { labelOf } = useTaskLinks(projectId);
    if (task.source?.kind !== 'meeting') return null;
    const link: TaskLink = { kind: 'meeting', id: task.source.id };
    return (
        <p className={cx('m-0 flex min-w-0 items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="task-from-meeting-line">
            <Mic className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="shrink-0">{t('project_work.tasks.from_meeting', 'From meeting:')}</span>
            <button type="button" onClick={() => onOpenLink?.(link)} disabled={!onOpenLink}
                className={cx('min-w-0 wrap-anywhere rounded-[var(--ui-radius-sm)] text-left font-medium text-[var(--ui-text)] underline-offset-2 enabled:hover:underline', FOCUS_RING)}>
                {labelOf(link)}
            </button>
        </p>
    );
}

function Problems({ editor }: { editor: Editor }) {
    const { t } = useTranslation();
    return (
        <>
            {editor.invalidDates && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{t('project_tasks.invalid_date_range', 'The start date must be on or before the due date.')}</p>}
            {editor.error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)} data-testid="task-save-error">{t('project_work.tasks.not_saved', 'Not saved: {reason}', { reason: editor.error })}</p>}
        </>
    );
}

const SECTION_TITLE = cx('m-0 mb-1 font-semibold text-[var(--ui-text)]', TEXT_SM);

function EditTask({ projectId, currentUser, role, canEdit, task, labelSuggestions, onClose, onDelete, onOpenLink }: Omit<TaskDrawerProps, 'task' | 'start' | 'onCreated'> & { task: ProjectTask }) {
    const { t } = useTranslation();
    const ids = useId();
    const advanced = useAdvancedPlanning();
    const pool = useProjectTasksQuery(projectId).data?.tasks || [];
    const editor = useTaskEditor(projectId, task);
    const ai = useBee(projectId, task, editor);
    const pin = useItemPin(projectId, role || 'viewer');
    const { f } = editor;
    const locked = !canEdit;
    // Leaving for a linked item sends what was still being typed.
    const openLink = onOpenLink ? (link: TaskLink) => { editor.flushTitle(); editor.flushDescription(); onOpenLink(link); } : undefined;
    return (
        <>
            <DrawerHead state={editor.state} onClose={onClose} onDelete={onDelete && canEdit ? () => onDelete(task) : undefined}
                items={canEdit ? pin.menuItems('task', task.id, task.title) : []} />
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4" data-testid="task-drawer-body">
                <div className="space-y-2">
                    <TitleField id={`${ids}-title`} editor={editor} locked={locked} />
                    <MainFields ids={ids} editor={editor} projectId={projectId} currentUser={currentUser} locked={locked} labelSuggestions={labelSuggestions} />
                    <FromMeeting projectId={projectId} task={task} onOpenLink={openLink} />
                    <MoreFields ids={ids} editor={editor} task={task} pool={pool} locked={locked} onOpen={openLink} />
                    <Problems editor={editor} />
                </div>
                <TaskDescription id={`${ids}-desc`} value={f.description} onChange={description => editor.edit({ description })} onBlur={editor.flushDescription}
                    locked={locked} busy={false} ai={canEdit ? ai : undefined} />
                {(!locked || f.checklist.length > 0) && (
                    <section>
                        <h3 className={SECTION_TITLE}>{t('project_work.tasks.steps', 'Steps')}</h3>
                        <ChecklistEditor value={f.checklist} onChange={checklist => editor.edit({ checklist })} disabled={locked} />
                    </section>
                )}
                {advanced && <SubItems task={task} tasks={pool} onOpen={openLink} />}
                <TaskLinks projectId={projectId} task={task} tasks={pool} links={f.links} onChange={links => editor.choose({ links })} onOpen={openLink} disabled={locked} />
                <section aria-label={t('project_tasks.comments', 'Comments')} data-testid="task-comments">
                    <h3 className={SECTION_TITLE}>{t('project_tasks.comments', 'Comments')}</h3>
                    <CommentsPanel plain projectId={projectId} targetType="task" targetId={task.id} role={role} currentUser={currentUser} />
                </section>
            </div>
        </>
    );
}

export default function TaskDrawer(props: TaskDrawerProps) {
    const { t } = useTranslation();
    const { task } = props;
    return (
        <section className="flex h-full min-h-0 flex-col bg-[var(--ui-bg-surface)] text-[var(--ui-text)]" aria-label={task ? t('project_tasks.edit_title', 'Task') : t('project_tasks.new_title', 'New task')} data-testid="task-drawer">
            {task
                ? <EditTask key={task.id} {...props} task={task} />
                : <NewTask projectId={props.projectId} currentUser={props.currentUser} start={props.start} onCreated={props.onCreated} onClose={props.onClose} />}
        </section>
    );
}

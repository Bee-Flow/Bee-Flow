// The state of the task drawer: the task as it is shown while the drawer is
// open, and how each kind of change is saved. A choice (status, a person, a
// date) is sent when it is made; text (title, description, steps) a moment
// after typing stops and at once when the field is left. Only the field that
// changed is sent, so a colleague's change to another field stays.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    useUpdateTask, type ChecklistItem, type ProjectTask, type TaskLink, type TaskPatch, type TaskPriority, type TaskStatus,
} from '@/api/queries/projectTasks';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '../projectErrorText';
import { useImproveIntoForm } from './TaskDescription';
import { storyPoints, workItemType, type WorkItemType } from './taskPlanning';

/** Text is saved this long after the last keystroke (and at once when the field is left). */
const TYPING_PAUSE_MS = 1200;
const SAVED_SHOWN_MS = 2500;

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** Sends one change at a time and says how it went. */
function useAutosave(projectId: string, taskId: string) {
    const { t } = useTranslation();
    const update = useUpdateTask(projectId);
    const { mutateAsync } = update;
    const [state, setState] = useState<SaveState>('idle');
    const [error, setError] = useState<string | null>(null);
    const running = useRef(0);
    const open = useRef(true);
    useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
    useEffect(() => {
        if (state !== 'saved') return undefined;
        const timer = window.setTimeout(() => setState('idle'), SAVED_SHOWN_MS);
        return () => window.clearTimeout(timer);
    }, [state]);
    const save = useCallback((patch: TaskPatch) => {
        if (!Object.keys(patch).length) return;
        running.current += 1;
        setState('saving');
        setError(null);
        mutateAsync({ id: taskId, patch }).then(
            () => { running.current -= 1; if (running.current === 0) setState('saved'); },
            (e) => {
                running.current -= 1;
                setState('error');
                setError(projectErrorText(t, e));
                // The drawer is shut already: nobody would see that line, so it is said out loud.
                if (!open.current) toast.error(t('project_work.tasks.not_saved', 'Not saved: {reason}', { reason: projectErrorText(t, e) }));
            },
        );
    }, [mutateAsync, taskId, t]);
    return { save, state, error };
}

/** A text field's own save: a moment after typing stops, and at once when it is left. */
function useTextSave(value: string, saved: string, commit: (value: string) => void) {
    const latest = useRef({ value, saved, commit });
    useEffect(() => { latest.current = { value, saved, commit }; });
    const flush = useCallback(() => {
        const now = latest.current;
        if (now.value !== now.saved) now.commit(now.value);
    }, []);
    useEffect(() => {
        if (value === saved) return undefined;
        const timer = window.setTimeout(flush, TYPING_PAUSE_MS);
        return () => window.clearTimeout(timer);
    }, [value, saved, flush]);
    // Closing the drawer while a change is still waiting sends it.
    useEffect(() => flush, [flush]);
    return flush;
}

/** The task as the drawer holds it while it is open. */
export interface Fields {
    title: string;
    description: string;
    status: TaskStatus;
    assigneeIds: string[];
    startDate: string;
    dueDate: string;
    priority: TaskPriority;
    labels: string[];
    checklist: ChecklistItem[];
    links: TaskLink[];
    itemType: WorkItemType;
    storyPoints: number | null;
    parentTaskId: string | null;
}

const fieldsOf = (task: ProjectTask): Fields => ({
    title: task.title, description: task.description, status: task.status, assigneeIds: task.assigneeIds,
    startDate: task.startDate ?? '', dueDate: task.dueDate ?? '', priority: task.priority, labels: task.labels,
    checklist: task.checklist, links: task.links, itemType: workItemType(task), storyPoints: storyPoints(task), parentTaskId: task.parentTaskId || null,
});

/** What the server is sent for a change: a cleared date is null there. */
function patchOf(change: Partial<Fields>): TaskPatch {
    const { startDate, dueDate, ...rest } = change;
    const patch: TaskPatch = { ...rest };
    if (startDate !== undefined) patch.startDate = startDate || null;
    if (dueDate !== undefined) patch.dueDate = dueDate || null;
    return patch;
}

/** Title, description and steps: typed, so saved after a pause or when the field is left. */
function useTypedFields(task: ProjectTask, f: Fields, edit: (change: Partial<Fields>) => void, save: (patch: TaskPatch) => void) {
    const [saved, setSaved] = useState(() => ({ title: task.title, description: task.description, checklist: JSON.stringify(task.checklist) }));
    const mark = (change: Partial<typeof saved>) => setSaved(prev => ({ ...prev, ...change }));
    const flushTitle = useTextSave(f.title.trim(), saved.title, (next) => {
        // A task always has a title: an emptied field goes back to the last one.
        if (!next) { edit({ title: saved.title }); return; }
        mark({ title: next });
        save({ title: next });
    });
    const flushDescription = useTextSave(f.description, saved.description, (next) => { mark({ description: next }); save({ description: next }); });
    useTextSave(JSON.stringify(f.checklist), saved.checklist, (next) => { mark({ checklist: next }); save({ checklist: JSON.parse(next) as ChecklistItem[] }); });
    return { flushTitle, flushDescription };
}

export function useTaskEditor(projectId: string, task: ProjectTask) {
    const { save, state, error } = useAutosave(projectId, task.id);
    const [f, setF] = useState(() => fieldsOf(task));
    /** Shown only: text being typed. */
    const edit = useCallback((change: Partial<Fields>) => setF(prev => ({ ...prev, ...change })), []);
    /** A choice: shown at once and sent at once. */
    const choose = useCallback((change: Partial<Fields>) => { edit(change); save(patchOf(change)); }, [edit, save]);
    // The board can move the task while the drawer is open: the drawer follows a status it did not change itself.
    const [seenStatus, setSeenStatus] = useState(task.status);
    if (seenStatus !== task.status) { setSeenStatus(task.status); edit({ status: task.status }); }
    const typed = useTypedFields(task, f, edit, save);
    const invalidDates = !!(f.startDate && f.dueDate && f.startDate > f.dueDate);
    /** A date is shown as picked, and sent once the range is in order. */
    const chooseDate = (change: Pick<Partial<Fields>, 'startDate' | 'dueDate'>) => {
        const next = { ...f, ...change };
        if (next.startDate && next.dueDate && next.startDate > next.dueDate) edit(change);
        else choose(change);
    };
    return { f, edit, choose, chooseDate, invalidDates, state, error, ...typed };
}

export type Editor = ReturnType<typeof useTaskEditor>;

/** Bee's suggestions fill the fields, and the drawer saves them like any other change. */
export function useBee(projectId: string, task: ProjectTask, editor: Editor) {
    const { f, edit, choose } = editor;
    const now = useRef(f);
    useEffect(() => { now.current = f; });
    function suggest<K extends 'priority' | 'labels' | 'checklist' | 'assigneeIds'>(field: K, apply: (change: Partial<Fields>) => void) {
        return (value: React.SetStateAction<Fields[K]>) => {
            const was = now.current[field];
            const next = typeof value === 'function' ? value(was) : value;
            if (JSON.stringify(next) !== JSON.stringify(was)) apply({ [field]: next } as Partial<Fields>);
        };
    }
    return useImproveIntoForm(projectId, task, f.description, {
        // Text and steps are saved by their own pause, so they are only shown here.
        setDescription: value => edit({ description: value }),
        setChecklist: suggest('checklist', edit),
        setPriority: suggest('priority', choose),
        setLabels: suggest('labels', choose),
        setAssigneeIds: suggest('assigneeIds', choose),
    });
}

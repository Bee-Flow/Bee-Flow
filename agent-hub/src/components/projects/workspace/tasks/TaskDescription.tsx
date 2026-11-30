// The description of a task in the dialog, with "Improve with AI" beside its
// heading and what the AI said directly under it, so the suggestion sits next
// to the text it is about.

import { Loader2, Sparkles } from 'lucide-react';
import React, { useRef, useState , useLayoutEffect } from 'react';
import { useImproveTask, type ChecklistItem, type ProjectTask, type TaskPriority } from '@/api/queries/projectTasks';
import { useTranslation } from '@/hooks/useTranslation';
import { SecondaryButton } from '../workspaceUi';
import { GHOST_ACTION, useAutoGrow } from './taskDialogParts';

const MAX_DESCRIPTION = 20000;

/** The form fields the AI may fill in, as setters. */
export interface ImproveTargets {
    setDescription: (value: string) => void;
    setPriority: React.Dispatch<React.SetStateAction<TaskPriority>>;
    setLabels: React.Dispatch<React.SetStateAction<string[]>>;
    setChecklist: React.Dispatch<React.SetStateAction<ChecklistItem[]>>;
    setAssigneeIds: React.Dispatch<React.SetStateAction<string[]>>;
}

/**
 * Bee's suggestion fills the fields (the drawer saves them, as it saves any change). What the person
 * wrote stays: a description they changed is not replaced, the suggestion is offered next to it.
 */
export function useImproveIntoForm(projectId: string, task: ProjectTask | null | undefined, description: string, targets: ImproveTargets) {
    const { t } = useTranslation();
    const improve = useImproveTask(projectId);
    const [note, setNote] = useState<string | null>(null);
    const [suggested, setSuggested] = useState<string | null>(null);
    // The description as it was when the task was opened, and as it is now (the AI answers later than the click).
    const openedAs = useRef(task?.description ?? '');
    const descriptionNow = useRef(description);
    useLayoutEffect(() => {
        descriptionNow.current = description;
    });
    const run = () => {
        if (!task) return;
        setNote(null);
        setSuggested(null);
        improve.mutate(task.id, {
            onSuccess: (s) => {
                if (s.description) {
                    const typed = descriptionNow.current;
                    if (!typed.trim() || typed === openedAs.current) targets.setDescription(s.description);
                    else if (s.description !== typed) setSuggested(s.description);
                }
                targets.setPriority(prev => (prev !== 'normal' ? prev : s.priority));
                targets.setLabels(prev => [...prev, ...s.labels.filter(l => !prev.some(p => p.toLowerCase() === l))].slice(0, 20));
                targets.setChecklist(prev => (prev.length ? prev : s.checklist));
                if (s.assigneeId) targets.setAssigneeIds(prev => (prev.length ? prev : [s.assigneeId as string]));
                setNote(t('project_work.tasks.bee_filled', 'Bee filled in suggestions. Change what you like; it saves by itself.'));
            },
        });
    };
    return { run, pending: improve.isPending, failed: improve.isError, note, suggested, dismiss: () => setSuggested(null) };
}

export default function TaskDescription({ id, value, onChange, onBlur, locked, busy, ai }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    /** The field was left: the drawer saves what was typed. */
    onBlur?: () => void;
    locked: boolean;
    busy: boolean;
    /** Absent where Bee may not be asked (a reader). */
    ai?: ReturnType<typeof useImproveIntoForm>;
}) {
    const { t } = useTranslation();
    const ref = useAutoGrow(value);
    return (
        <section className="space-y-1.5">
            <label htmlFor={id} className="block text-[length:var(--ui-text-sm)] font-semibold text-[var(--ui-text)]">{t('project_tasks.description_label', 'Description')}</label>
            <textarea id={id} ref={ref} value={value} maxLength={MAX_DESCRIPTION} disabled={locked}
                placeholder={t('project_tasks.description_placeholder', 'Context, steps, what done looks like…')}
                onChange={e => onChange(e.target.value)} onBlur={onBlur}
                className="block w-full min-h-[96px] px-3 py-2 resize-none overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[length:var(--ui-text-md)] leading-relaxed text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] outline-none focus:border-[var(--ui-border-strong)] disabled:opacity-100" />
            {ai && (
                <button type="button" onClick={ai.run} disabled={ai.pending || busy} data-testid="task-improve-ai" className={`${GHOST_ACTION} -ml-1.5`}>
                    {ai.pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
                    {ai.pending ? t('project_work.tasks.bee_writing', 'Bee is writing…') : t('project_work.tasks.ask_bee', 'Ask Bee to write this')}
                </button>
            )}
            {ai?.note && (
                <p className="m-0 flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]" role="status" data-testid="task-ai-note">
                    <Sparkles className="w-3.5 h-3.5 flex-none text-[var(--accent-primary)]" aria-hidden="true" />{ai.note}
                </p>
            )}
            {ai?.failed && <p className="m-0 text-[12px] text-[var(--text-tertiary)]" role="status">{t('project_tasks.ai_failed_one', 'Bee could not improve this task right now.')}</p>}
            {ai?.suggested && (
                <div className="rounded-lg bg-[var(--bg-secondary)] p-3 space-y-2" data-testid="task-ai-description">
                    <p className="m-0 text-[11.5px] font-medium text-[var(--text-tertiary)]">{t('project_tasks.ai_description_suggestion', 'Suggested description (yours is kept)')}</p>
                    <p className="m-0 text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">{ai.suggested}</p>
                    <div className="flex items-center gap-1">
                        <SecondaryButton onClick={() => { onChange(ai.suggested as string); ai.dismiss(); onBlur?.(); }} disabled={locked}>{t('project_tasks.ai_use_description', 'Use this description')}</SecondaryButton>
                        <button type="button" onClick={ai.dismiss} className={GHOST_ACTION}>{t('project_tasks.ai_dismiss_description', 'Dismiss')}</button>
                    </div>
                </div>
            )}
        </section>
    );
}

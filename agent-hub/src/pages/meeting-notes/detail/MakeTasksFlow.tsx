import { useQueryClient } from '@tanstack/react-query';
import { FolderKanban, ListTodo, Loader2 } from 'lucide-react';
import { useState } from 'react';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import MeetingTasksDialog from '@/components/projects/workspace/tasks/MeetingTasksDialog';
import { fileMeetingIntoProject, myTasksProject, useTaskTargetProjects } from '@/api/queries/meetingTaskTargets';
import useTranslation from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import type { MeetingNote } from './meetingDetailTypes';

interface MakeTasksFlowProps {
    meeting: MeetingNote;
    currentUser: { id: string; name?: string } | null;
    onClose: () => void;
    /** The meeting was filed into a project on the way (its visibility changed). */
    onFiled?: (projectId: string) => void;
}

/**
 * "Make tasks (n)" from the Action items header. Tasks live in a project: a
 * meeting already in one goes straight to that project's task dialog (pick the
 * items, who does what, a due date). A meeting in no project first asks where
 * the tasks go: "My tasks" (the member's own project of that name, made on
 * first use) or one of their projects. That files the meeting there, so the
 * project's members can read it; the dialog says so before anything happens.
 */
export default function MakeTasksFlow({ meeting, currentUser, onClose, onFiled }: MakeTasksFlowProps) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [projectId, setProjectId] = useState<string | null>(typeof meeting.projectId === 'string' ? meeting.projectId : null);
    const [busy, setBusy] = useState(false);
    const projects = useTaskTargetProjects(!projectId);

    if (projectId) {
        return (
            <MeetingTasksDialog
                projectId={projectId}
                currentUser={currentUser}
                meetingId={meeting.id}
                onClose={onClose}
                onCreated={(count) => toast.success(t('meeting_notes.tasks_made', '{count} tasks made', { count }))}
            />
        );
    }

    const choose = async (pick: () => Promise<string>) => {
        if (busy) return;
        setBusy(true);
        try {
            const id = await pick();
            await fileMeetingIntoProject(id, meeting.id);
            onFiled?.(id);
            void qc.invalidateQueries({ queryKey: ['meetingNotes', 'taskTargets'] });
            setProjectId(id);
        } catch (e) {
            toast.error(`${t('meeting_notes.tasks_target_failed', 'The meeting could not be added there')}: ${errorMessage(e)}`);
        } finally {
            setBusy(false);
        }
    };
    const myTasksName = t('meeting_notes.my_tasks_project', 'My tasks');
    const list = projects.data || [];

    return (
        <Modal open onClose={onClose} title={t('meeting_notes.tasks_target_title', 'Where should the tasks go?')} size="sm">
            <p className="text-[12.5px] text-[var(--text-secondary)] mb-3">
                {t('meeting_notes.tasks_target_hint', 'Tasks live in a project. The meeting is added to the place you choose, so the people there can read it.')}
            </p>
            <ul className="list-none m-0 p-0 flex flex-col gap-1" data-testid="tasks-target-list">
                <li>
                    <button type="button" disabled={busy || !currentUser?.id || projects.isPending}
                        onClick={() => choose(async () => (await myTasksProject(list, String(currentUser?.id), myTasksName)).id)}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-[var(--item-hover-bg)] disabled:opacity-50">
                        <ListTodo className="w-4 h-4 text-[var(--accent-primary)]" aria-hidden="true" />
                        <span className="flex-1 min-w-0">
                            <span className="block text-[13px] font-medium text-[var(--text-primary)]">{myTasksName}</span>
                            <span className="block text-[11.5px] text-[var(--text-tertiary)]">{t('meeting_notes.my_tasks_desc', 'Only you')}</span>
                        </span>
                    </button>
                </li>
                {list.filter((p) => p.name.trim().toLowerCase() !== myTasksName.trim().toLowerCase()).map((p) => (
                    <li key={p.id}>
                        <button type="button" disabled={busy} onClick={() => choose(async () => p.id)}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-[var(--item-hover-bg)] disabled:opacity-50">
                            <FolderKanban className="w-4 h-4 text-[var(--text-tertiary)]" aria-hidden="true" />
                            <span className="flex-1 min-w-0 truncate text-[13px] text-[var(--text-primary)]">{p.name}</span>
                        </button>
                    </li>
                ))}
            </ul>
            {(projects.isPending || busy) && (
                <div className="mt-2 flex items-center gap-2 text-[12px] text-[var(--text-tertiary)]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    {t('common.loading', 'Loading…')}
                </div>
            )}
        </Modal>
    );
}

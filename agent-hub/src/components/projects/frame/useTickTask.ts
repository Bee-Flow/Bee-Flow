// Ticking a task of mine done (or open again) outside its board: it shows at once, a refusal says why, and a tick that
// was not meant has a way back, because a done task leaves the list.

import { useUpdateAnyTask, type ProjectTask } from '@/api/queries/projectTasks';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '../workspace/projectErrorText';

export function useTickTask(projectId: string, task: ProjectTask) {
    const { t } = useTranslation();
    const update = useUpdateAnyTask();
    // Promises, not call options: the row that asked is gone once its task is done.
    const save = (status: ProjectTask['status']) => update.mutateAsync({ projectId, id: task.id, patch: { status } })
        .then(() => true, (failure) => { toast.error(projectErrorText(t, failure)); return false; });
    const tick = async () => {
        const before = task.status;
        const saved = await save(before === 'done' ? 'todo' : 'done');
        if (!saved || before === 'done') return;
        toast.undoable({
            message: t('project_flow.tasks.done_toast', '"{title}" is done', { title: task.title || t('project_tasks.untitled', 'Untitled task') }),
            undoLabel: t('project_home.undo', 'Undo'),
            onUndo: () => { void save(before); },
            onExpire: () => {},
        });
    };
    /** Another status from the row's own menu; done goes the way of a tick, with its Undo. */
    const setStatus = (status: ProjectTask['status']) => {
        if (status === task.status) return;
        if (status === 'done') { void tick(); return; }
        void save(status);
    };
    return { tick: () => { void tick(); }, setStatus, busy: update.isPending };
}

/**
 * Ticking a task done (or open again) from a list: it shows at once, a
 * refusal is said in describeError's words and puts it back, and a task that
 * is now done is confirmed by name.
 */

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { useUpdateTask } from './mutations';
import { tickedStatus } from '../model/board';
import type { ProjectTask } from '../model/types';

export function useTickTask() {
    const t = useTranslation();
    const { toast } = useToast();
    const update = useUpdateTask();
    return (projectId: string, task: ProjectTask) => {
        const status = tickedStatus(task);
        update.mutate(
            { projectId, id: task.id, patch: { status } },
            {
                onSuccess: () => {
                    if (status !== 'done') return;
                    const title = task.title || t('project_tasks.untitled', 'Untitled task');
                    toast(t('project_flow.tasks.done_toast', '"{title}" is done', { title }), 'success');
                },
                onError: (err) => toast(describeError(err).message, 'error'),
            },
        );
    };
}

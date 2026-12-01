// Deleting a project (its owner): one dialog, opened from the project's ⋯ menu and from the foot of Project settings.
// It says what goes and what stays, and asks for the project's name.

import { useDeleteProject, type Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { projectErrorText } from './projectErrorText';
import { DangerZone } from './studioParts';

export default function DeleteProjectDialog({ project, currentUserId, onClose, onDeleted }: {
    project: Project;
    currentUserId: string | null | undefined;
    onClose: () => void;
    onDeleted?: (id: string) => void;
}) {
    const { t } = useTranslation();
    const del = useDeleteProject();
    const onDelete = async () => {
        // A refusal (for example chats still shared) throws; DangerZone shows its message, said here in the reader's language.
        try {
            await del.mutateAsync(project.id);
        } catch (e) {
            throw new Error(projectErrorText(t, e, t('project_home.settings.delete_failed', 'Could not delete the project.')));
        }
        onClose();
        onDeleted?.(project.id);
    };
    return (
        <Modal open onClose={onClose} size="md" role="alertdialog" title={t('project_flow.delete.title', 'Delete project')} disableEscapeClose={del.isPending} data-testid="project-delete-dialog">
            <DangerZone entityName={project.name} usage={[]} hideUsage defaultArmed requireName className="!mt-0 !border-t-0 !pt-0"
                kindLabel={t('project_home.settings.kind_project', 'project')} currentUserId={currentUserId} onCancel={onClose} onDelete={onDelete}
                notice={(
                    <div className="flex flex-col gap-2 text-sm text-[var(--text-secondary)]">
                        <p className="m-0">{t('project_flow.delete.goes', 'Deleted with it, for everyone: the team chats, the tasks and their comments, the reference files, and what Bee remembers of this project.')}</p>
                        <p className="m-0">{t('project_flow.delete.stays', 'Documents, notebooks, meetings and private chats stay with the people who made them. Chats shared with the project must be made private first.')}</p>
                    </div>
                )} />
        </Modal>
    );
}

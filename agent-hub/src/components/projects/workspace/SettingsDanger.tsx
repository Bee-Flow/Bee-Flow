// The bottom of Settings: delete the project (owner) or leave it (members).

import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
    useProjectMembersQuery, useRemoveMember, type Project, type ProjectRole,
} from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import useConfirm from '../../shared/useConfirm';
import DeleteProjectDialog from './DeleteProjectDialog';
import { projectErrorText } from './projectErrorText';
import { ErrorText, SecondaryButton } from './workspaceUi';

function DeleteProject({ project, currentUserId, onDeleted }: {
    project: Project;
    currentUserId: string | null | undefined;
    onDeleted?: (id: string) => void;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <section className="mt-8 border-t border-[var(--border-subtle)] pt-5" data-testid="settings-delete">
            <Button variant="ghost" size="sm" icon={Trash2} className="!text-[var(--ui-danger)]" onClick={() => setOpen(true)}>
                {t('project_home.settings.delete_open', 'Delete this project')}
            </Button>
            {open && <DeleteProjectDialog project={project} currentUserId={currentUserId} onClose={() => setOpen(false)} onDeleted={onDeleted} />}
        </section>
    );
}

function LeaveProject({ projectId, currentUserId, onLeft }: {
    projectId: string;
    currentUserId: string | null | undefined;
    onLeft?: () => void;
}) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const members = useProjectMembersQuery(projectId);
    const remove = useRemoveMember(projectId);
    const { confirm, confirmDialog } = useConfirm();
    const myShare = members.data?.members.find((m) => m.sharedWithType === 'user' && m.sharedWithId === currentUserId);

    const leave = async () => {
        if (!myShare) return;
        const ok = await confirm({
            title: t('project_home.members.leave_title', 'Leave this project?'),
            description: t('project_home.members.leave_body', 'You lose access to everything in it until the owner invites you again.'),
            confirmLabel: t('project_home.members.leave', 'Leave'),
            destructive: true,
        });
        if (!ok) return;
        remove.mutate(myShare.id, {
            onSuccess: () => {
                qc.invalidateQueries({ queryKey: ['projects', 'list'] });
                onLeft?.();
            },
        });
    };

    return (
        <section className="mt-8 pt-5 border-t border-[var(--border-subtle)] space-y-2" data-testid="settings-leave">
            {members.isSuccess && !myShare ? (
                <p className="text-xs text-[var(--text-tertiary)] m-0">
                    {t('project_home.settings.leave_via_group', 'You are in this project through a group. To leave, ask the owner to remove the group or ask an admin to take you out of it.')}
                </p>
            ) : (
                <SecondaryButton onClick={leave} disabled={!myShare} busy={remove.isPending} data-testid="settings-leave-button">
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    {t('project_home.settings.leave', 'Leave this project')}
                </SecondaryButton>
            )}
            <ErrorText>{remove.error ? projectErrorText(t, remove.error) : null}</ErrorText>
            {confirmDialog}
        </section>
    );
}

export default function SettingsDanger({ project, role, currentUserId, onDeleted, onLeft }: {
    project: Project;
    role: ProjectRole;
    currentUserId: string | null | undefined;
    onDeleted?: (id: string) => void;
    onLeft?: () => void;
}) {
    if (role === 'owner') return <DeleteProject project={project} currentUserId={currentUserId} onDeleted={onDeleted} />;
    return <LeaveProject projectId={project.id} currentUserId={currentUserId} onLeft={onLeft} />;
}

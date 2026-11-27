// The project's own lines under the people list of its Share dialog: what a
// group grants (it is not obvious that a group's members can open the
// project, or that removing a person keeps their group access), and the
// reader's own colour in the project's team chats, which they choose here.

import { useProjectMembersQuery, useSetMemberColor, type Project, type ProjectRole } from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { ShareDialog } from '@/ui/ShareDialog';
import MemberColorPicker from '../workspace/MemberColorPicker';
import { personColor } from '../workspace/memberColors';
import { projectErrorText } from '../workspace/projectErrorText';
import { useProjectShare } from './useProjectShare';

export default function ProjectShareExtras({ projectId, me, readOnly }: { projectId: string; me: string | null | undefined; readOnly: boolean }) {
    const { t } = useTranslation();
    const members = useProjectMembersQuery(projectId);
    const setColor = useSetMemberColor(projectId);
    const data = members.data;
    if (!data) return null;
    const hasGroups = data.members.some((m) => m.sharedWithType === 'group');
    // Only a person in the project has a colour there (the owner or a direct member).
    const inProject = !!me && (data.ownerId === me || data.members.some((m) => m.sharedWithType === 'user' && m.sharedWithId === me));
    const mine = me ? data.people[me] : undefined;
    const myName = mine?.name || t('project_frame.share.you', '(you)');
    return (
        <>
            {hasGroups && (
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="share-group-rights">
                    {t('project_home.members.group_rights', 'Group membership also grants access. When several grants apply, the highest role applies; removing a direct grant does not remove group access.')}
                </p>
            )}
            {inProject && me && (
                <div className={cx('mt-2 flex items-center justify-between gap-3 border-t border-[var(--ui-border)] pt-2 text-[var(--ui-text)]', TEXT_SM)} data-testid="share-my-colour">
                    <span className="min-w-0">
                        {t('project_reach.colour.label', 'Your colour in this project')}
                        <span className={cx('block text-[var(--ui-text-muted)]', TEXT_XS)}>{t('project_reach.colour.hint', 'Your messages and your avatar in the team chats show in it.')}</span>
                    </span>
                    <MemberColorPicker name={myName} color={personColor(mine?.color, mine?.name)} chosen={mine?.color}
                        canChange={!readOnly} busy={setColor.isPending}
                        onChange={(color) => setColor.mutate({ userId: me, color }, { onError: (failure) => toast.error(projectErrorText(t, failure)) })} />
                </div>
            )}
        </>
    );
}

/** Members: the one Share dialog, over the project's Overview, with the project's own lines under the people. */
export function ProjectShareDialog({ project, role, me, onClose }: { project: Project; role: ProjectRole; me: string | null | undefined; onClose: () => void }) {
    const share = useProjectShare(project, role, me);
    return (
        <ShareDialog open onClose={onClose} {...share}>
            <ProjectShareExtras projectId={project.id} me={me} readOnly={!!project.archivedAt} />
        </ShareDialog>
    );
}

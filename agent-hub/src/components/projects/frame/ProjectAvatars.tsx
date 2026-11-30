// Who is in the project, as a row of faces in the frame's header: a green dot
// for who is here now (this replaces "Only you here now"), my role as the
// tooltip on my own face. The whole row is one button that opens the Share
// dialog.

import { useProjectMembersQuery, type ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from '@/ui/cx';
import { useProjectLive } from '../workspace/ProjectLiveContext';
import { Avatar } from '../workspace/workspaceUi';

const MAX_FACES = 4;

export default function ProjectAvatars({ projectId, me, myRole, onOpen }: {
    projectId: string; me: string | null | undefined; myRole: ProjectRole; onOpen: () => void;
}) {
    const { t } = useTranslation();
    const members = useProjectMembersQuery(projectId);
    const { online } = useProjectLive();
    const data = members.data;
    if (!data) return null;
    const ids = [...new Set([data.ownerId, ...data.members.filter((m) => m.sharedWithType === 'user').map((m) => m.sharedWithId)].filter(Boolean))];
    // Me first, then whoever is here now, then the rest.
    const here = new Set(online);
    ids.sort((a, b) => Number(b === me) - Number(a === me) || Number(here.has(b)) - Number(here.has(a)));
    const shown = ids.slice(0, MAX_FACES);
    const extra = ids.length - shown.length;
    const roleName = t(`ui_kit.role.${myRole}`, myRole === 'owner' ? 'Owner' : myRole === 'editor' ? 'Editor' : 'Viewer');
    const names = ids.map((id) => data.people[id]?.name || '').filter(Boolean);
    const hereCount = ids.filter((id) => here.has(id)).length;
    const label = hereCount > 0
        ? t('project_frame.avatars.label_here', 'People in this project: {names}. {count} here now. Open sharing', { names: names.join(', '), count: hereCount })
        : t('project_frame.avatars.label', 'People in this project: {names}. Open sharing', { names: names.join(', ') });
    return (
        <button type="button" onClick={onOpen} aria-label={label} data-testid="project-avatars"
            className={cx('inline-flex items-center -space-x-1.5 rounded-full p-0.5 hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING)}>
            {shown.map((id) => {
                const person = data.people[id];
                const isMe = id === me;
                return (
                    <span key={id} title={isMe ? t('project_frame.avatars.you', 'You · {role}', { role: roleName }) : person?.name || undefined}>
                        <Avatar size="sm" name={person?.name} color={person?.color} online={here.has(id)}
                            picture={person?.avatar && person.avatarType ? { type: person.avatarType, value: person.avatar } : null} />
                    </span>
                );
            })}
            {extra > 0 && (
                <span className="relative inline-grid size-6 place-items-center rounded-full bg-[var(--ui-bg-subtle)] text-[10px] font-semibold text-[var(--ui-text-muted)] ring-2 ring-[var(--ui-bg-surface)]">+{extra}</span>
            )}
        </button>
    );
}

// The one "Add" menu of a project: on the Overview it is the tab's primary
// button, on a phone the [+] of the top bar. Exactly the five things a tab can
// make (a chat with the team or a private one with Bee), plus inviting people. It replaces the five "Add to this project" cards.

import { BookOpen, CheckSquare, FileText, Lock, MessagesSquare, Mic, UserPlus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project, ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { canEditProject, type WorkspaceIntent, type WorkspaceTabId } from '../workspace/types';
import { canInviteTo } from './useProjectShare';

export type GoTo = (tab: WorkspaceTabId, sub?: string | null, intent?: WorkspaceIntent | null) => void;

interface AddItem { id: string; label: string; icon: LucideIcon; onSelect: () => void }

/** The Add menu's entries for this reader; empty for a viewer (and in an archived project). */
export function useAddItems(project: Project, role: ProjectRole, go: GoTo, onInvite: () => void): AddItem[] {
    const { t } = useTranslation();
    if (project.archivedAt) return [];
    const items: AddItem[] = canEditProject(role) ? [
        { id: 'chat', label: t('project_frame.add.chat', 'New chat'), icon: MessagesSquare, onSelect: () => go('chats', null, 'create') },
        ...(project.kind === 'solution' ? [] : [{ id: 'private-chat', label: t('project_reach.private.add', 'Private chat with Bee'), icon: Lock, onSelect: () => go('chats', null, 'private') }]),
        ...(project.kind === 'solution' ? [] : [{ id: 'task', label: t('project_frame.add.task', 'New task'), icon: CheckSquare, onSelect: () => go('tasks', null, 'create') }]),
        { id: 'meeting', label: t('project_frame.add.meeting', 'New meeting'), icon: Mic, onSelect: () => go('meetings', null, 'capture') },
        { id: 'document', label: t('project_frame.add.document', 'New document'), icon: FileText, onSelect: () => go('documents', null, 'create') },
        { id: 'knowledge', label: t('project_work.library.add_reference', 'Add a reference file'), icon: BookOpen, onSelect: () => go('knowledge', null, 'upload') },
    ] : [];
    if (canInviteTo(project, role)) items.push({ id: 'invite', label: t('project_frame.add.invite', 'Invite people'), icon: UserPlus, onSelect: onInvite });
    return items;
}

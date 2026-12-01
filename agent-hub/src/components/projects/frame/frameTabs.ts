// The five tabs of the project frame, and where the older sections of the
// project page went: Documents, notebooks and Knowledge are the Library, Members is the Share dialog,
// Activity a drawer and Settings a dialog, each opened over the Overview. An
// old link (/projects/:id/members) still lands on what it meant.

import { hasUnread, useProjectChatsQuery } from '@/api/queries/projectChats';
import { useProjectTasksQuery } from '@/api/queries/projectTasks';
import type { WorkspaceTabId } from '../workspace/types';

export type FrameTabId = 'overview' | 'chats' | 'tasks' | 'meetings' | 'library';
export type FrameOverlay = 'share' | 'activity' | 'settings';

export const FRAME_TABS: readonly FrameTabId[] = ['overview', 'chats', 'tasks', 'meetings', 'library'];

/** The tab that is underlined for a route of the workspace. */
export function frameTabOf(tab: WorkspaceTabId): FrameTabId {
    if (tab === 'notebooks' || tab === 'documents' || tab === 'knowledge') return 'library';
    if (tab === 'members' || tab === 'activity' || tab === 'settings') return 'overview';
    return tab;
}

/** The dialog or drawer a route opens over the Overview, if any. */
export function overlayOf(tab: WorkspaceTabId): FrameOverlay | null {
    if (tab === 'members') return 'share';
    if (tab === 'activity') return 'activity';
    if (tab === 'settings') return 'settings';
    return null;
}

/** The route that opens an overlay, so every dialog of the frame is a link too. */
export const OVERLAY_ROUTE: Record<FrameOverlay, WorkspaceTabId> = { share: 'members', activity: 'activity', settings: 'settings' };

/**
 * A tab's count appears only above zero and means one thing per tab: Chats,
 * the team chats with something unread; Tasks, the open tasks. Nothing else
 * carries a count. A count not known yet is absent, never a guessed 0.
 */
export function useFrameCounts(projectId: string): Partial<Record<FrameTabId, number>> {
    const chats = useProjectChatsQuery(projectId);
    const tasks = useProjectTasksQuery(projectId);
    const out: Partial<Record<FrameTabId, number>> = {};
    const unread = chats.data ? chats.data.chats.filter((c) => !c.archived && hasUnread(c)).length : 0;
    const open = tasks.data ? tasks.data.tasks.filter((x) => x.status !== 'done').length : 0;
    if (unread > 0) out.chats = unread;
    if (open > 0) out.tasks = open;
    return out;
}

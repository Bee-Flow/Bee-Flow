// Overview (proposal 5.7.6): what can I do now (the composer), what is mine
// (my open tasks), what happened (Recent). The right column holds three
// blocks only: My open tasks, Pinned and What Bee knows here. The name and
// description are in the project frame; adding things is the one Add menu.
// On a phone the blocks stack: composer, my tasks, recent, pinned, what Bee knows.

import { FileText, Mic, NotebookPen, Plus, Sparkles, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type React from 'react';
import { useMemo } from 'react';
import { useProjectChatsQuery } from '@/api/queries/projectChats';
import { useProjectFilesQuery } from '@/api/queries/projectContent';
import { useProjectTasksQuery } from '@/api/queries/projectTasks';
import { useProjectResourcesQuery, useProjectThreadsQuery, type Project } from '@/api/queries/projects';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { useAddItems } from '../frame/addMenu';
import StartChecklist from '../frame/StartChecklist';
import TaskCheckRow from '../frame/TaskCheckRow';
import { mergeRecent, type RecentEntry, type RecentKind } from './overviewRecent';
import ProjectComplianceHint from './ProjectComplianceHint';
import ProjectComposer from './ProjectComposer';
import { ProjectPins } from './ProjectDiscovery';
import SinceLastVisit from './SinceLastVisit';
import { normalizeWorkspaceTab, type OpenThreadTarget, type StartChat, type WorkspaceIntent, type WorkspaceTabId, type WorkspaceTabProps } from './types';

type OpenTab = (tab: WorkspaceTabId, sub?: string | null, intent?: WorkspaceIntent | null) => void;
import { LoadingRow } from './workspaceUi';

export interface OverviewTabProps extends WorkspaceTabProps {
    onOpenTab: OpenTab;
    onStartChat: StartChat;
    onOpenThread: (thread: OpenThreadTarget) => void;
}

const RECENT_ICON: Record<RecentKind, LucideIcon> = {
    team_chat: Users, ai_chat: Sparkles, document: FileText, notebook: NotebookPen, meeting: Mic,
};

function useKindLabel() {
    const { t } = useTranslation();
    return (kind: RecentKind): string => {
        switch (kind) {
            case 'team_chat': return t('project_home.recent.team_chat', 'Team chat');
            case 'ai_chat': return t('project_frame.recent.bee_chat', 'Chat with Bee');
            case 'document': return t('project_home.recent.document', 'Document');
            case 'notebook': return t('project_home.recent.notebook', 'Notebook');
            default: return t('project_home.recent.meeting', 'Meeting');
        }
    };
}

/** A block of the Overview: a small heading, the content, and at most one link under it. */
function Block({ title, children, link, testId }: { title: string; children: React.ReactNode; link?: React.ReactNode; testId?: string }) {
    return (
        <section className="flex min-w-0 flex-col gap-1" data-testid={testId}>
            <h2 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{title}</h2>
            {children}
            {link}
        </section>
    );
}

/** Recent: one feed of the project's items with their latest change; "See all activity" opens the Activity drawer. */
function Recent({ projectId, onOpen, onAllActivity }: { projectId: string; onOpen: (e: RecentEntry) => (() => void) | undefined; onAllActivity: () => void }) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const kindLabel = useKindLabel();
    const teamChats = useProjectChatsQuery(projectId);
    const threads = useProjectThreadsQuery(projectId);
    const resources = useProjectResourcesQuery(projectId);
    const sources = [teamChats, threads, resources];
    const entries = useMemo(
        () => mergeRecent({ teamChats: teamChats.data?.chats, threads: threads.data, resources: resources.data }),
        [teamChats.data, threads.data, resources.data],
    );
    const failed = sources.filter((q) => q.isError).length;
    let body: React.ReactNode;
    if (sources.every((q) => q.isPending)) body = <LoadingRow label={t('project_home.loading', 'Loading…')} />;
    else if (failed === sources.length) body = <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} role="alert">{t('project_home.recent.failed', 'Could not load what happened recently.')}</p>;
    else if (entries.length === 0) body = <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="recent-empty">{t('project_home.recent.empty', 'Nothing here yet. Start a chat above, or add a document or a meeting.')}</p>;
    else {
        body = (
            <div className="-mx-3 flex flex-col">
                {entries.map((e) => (
                    <div key={`${e.kind}-${e.id}`} data-testid={`recent-${e.kind}-${e.id}`}>
                        <ListRow icon={RECENT_ICON[e.kind]} title={e.title || t('project_home.untitled', 'Untitled')}
                            meta={[kindLabel(e.kind), e.at ? rel(e.at) : ''].filter(Boolean).join(' · ')} onOpen={onOpen(e)} />
                    </div>
                ))}
            </div>
        );
    }
    return (
        <Block title={t('project_frame.overview.recent', 'Recent')} testId="overview-recent"
            link={<Button variant="ghost" size="sm" className="self-start" onClick={onAllActivity} data-testid="overview-all-activity">{t('project_frame.overview.all_activity', 'See all activity')}</Button>}>
            {body}
            {failed > 0 && failed < sources.length && (
                <p className={cx('m-0 text-[var(--ui-warning)]', TEXT_XS)} data-testid="recent-partial">
                    {t('project_home.recent.partial', 'Some items could not be loaded, so this list may be incomplete.')}
                </p>
            )}
        </Block>
    );
}

/** My open tasks in this project, checkable. */
function MyOpenTasks({ projectId, me, readOnly, onOpenTab }: { projectId: string; me: string | null | undefined; readOnly: boolean; onOpenTab: OpenTab }) {
    const { t } = useTranslation();
    const query = useProjectTasksQuery(projectId);
    const mine = me ? (query.data?.tasks || []).filter((x) => x.status !== 'done' && x.assigneeIds.includes(me))
        .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')) : [];
    const title = mine.length > 0
        ? t('project_frame.overview.my_tasks_count', 'My open tasks ({count})', { count: mine.length })
        : t('project_home.my_tasks', 'My open tasks');
    return (
        <Block title={title} testId="overview-my-tasks"
            link={<Button variant="ghost" size="sm" className="self-start" onClick={() => onOpenTab('tasks')}>{t('project_frame.overview.all_tasks', 'All tasks')}</Button>}>
            {query.isPending && <LoadingRow label={t('project_home.loading', 'Loading…')} />}
            {!query.isPending && mine.length === 0 && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.no_my_tasks', 'No open tasks assigned to you.')}</p>}
            {mine.length > 0 && (
                <ul className="m-0 list-none p-0">
                    {mine.slice(0, 5).map((task) => <TaskCheckRow key={task.id} projectId={projectId} task={task} readOnly={readOnly} onOpen={() => onOpenTab('tasks', task.id)} />)}
                </ul>
            )}
        </Block>
    );
}

/** What Bee knows here: one status line each, and the way to the Knowledge tab. */
function WhatBeeKnows({ project, onOpenTab }: { project: Project; onOpenTab: OpenTab }) {
    const { t } = useTranslation();
    const resources = useProjectResourcesQuery(project.id);
    const files = useProjectFilesQuery(project.id);
    const docs = Array.isArray(resources.data?.documents) ? resources.data!.documents!.length : null;
    const meetings = Array.isArray(resources.data?.meetings) ? resources.data!.meetings!.length : null;
    const lines = [
        project.customInstructions?.trim()
            ? t('project_frame.knows.instructions_set', 'Instructions: set')
            : t('project_frame.knows.instructions_unset', 'Instructions: not set'),
        docs !== null && meetings !== null
            ? t('project_frame.knows.items', 'Bee can read {documents} and {meetings}', {
                documents: docs === 1 ? t('project_frame.knows.documents_one', '1 document') : t('project_frame.knows.documents_other', '{count} documents', { count: docs }),
                meetings: meetings === 1 ? t('project_frame.knows.meetings_one', '1 meeting') : t('project_frame.knows.meetings_other', '{count} meetings', { count: meetings }),
            })
            : null,
        files.data ? (files.data.files.length === 1
            ? t('project_frame.knows.files_one', '1 reference file')
            : t('project_frame.knows.files_other', '{count} reference files', { count: files.data.files.length })) : null,
        project.extractMemories ? t('project_frame.knows.memory_on', 'Memory: on') : t('project_frame.knows.memory_off', 'Memory: off'),
    ].filter((l): l is string => !!l);
    return (
        <Block title={t('project_frame.knows.title', 'What Bee knows here')} testId="overview-knowledge"
            link={<Button variant="ghost" size="sm" className="self-start" onClick={() => onOpenTab('knowledge')}>{t('project_frame.knows.open', 'Open Knowledge')}</Button>}>
            <ul className={cx('m-0 list-none p-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {lines.map((l) => <li key={l}>{l}</li>)}
            </ul>
        </Block>
    );
}

export default function OverviewTab({
    projectId, project, role, readOnly, currentUser, onOpenTab, onStartChat, onOpenThread, notebooksEnabled = true,
}: OverviewTabProps) {
    const { t } = useTranslation();
    const addItems = useAddItems(project, role, onOpenTab, () => onOpenTab('members'));
    const openRecent = (e: RecentEntry): (() => void) | undefined => {
        if (e.kind === 'team_chat') return () => onOpenTab('chats', e.id);
        if (e.kind === 'ai_chat') return () => onOpenThread({ id: e.id, type: e.threadType || 'direct', agentId: e.agentId ?? null });
        if (e.kind === 'document') return () => onOpenTab('documents', e.id);
        if (e.kind === 'meeting') return () => onOpenTab('meetings', e.id);
        // A notebook opens in the notebook editor, which refuses a reader who may not use notebooks.
        return notebooksEnabled ? () => onOpenTab('notebooks', e.id) : undefined;
    };

    return (
        <div className="flex flex-col gap-5" data-testid="project-overview-tab">
            {addItems.length > 0 && (
                <div className="flex justify-end" data-testid="overview-add">
                    <Menu items={addItems} icon={Plus} label={t('project_frame.add.label', 'Add')} />
                </div>
            )}
            <StartChecklist project={project} role={role}
                onInvite={() => onOpenTab('members')}
                onInstructions={() => onOpenTab('knowledge')}
                onFirstChat={() => onOpenTab('chats', null, 'create')} />
            <ProjectComplianceHint projectId={projectId} role={role} here="overview" onOpenTab={(tab) => onOpenTab(normalizeWorkspaceTab(tab))} />
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="min-w-0 lg:col-start-1 lg:row-start-1">
                    <ProjectComposer project={project} role={role} readOnly={readOnly} onStartChat={onStartChat} onOpenTeamChat={(id) => onOpenTab('chats', id)} />
                </div>
                <div className="min-w-0 lg:col-start-2 lg:row-start-1">
                    <MyOpenTasks projectId={projectId} me={currentUser?.id} readOnly={!!readOnly || role === 'viewer'} onOpenTab={onOpenTab} />
                </div>
                <div className="flex min-w-0 flex-col gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-2">
                    {/* What others changed since my last visit; it stays out of the way on a first visit. */}
                    <SinceLastVisit projectId={projectId} role={role} currentUserId={currentUser?.id}
                        onOpenItem={(type, id) => openRecent({ kind: type, id, title: '', at: null })?.()}
                        canOpen={(kind) => kind !== 'notebook' || notebooksEnabled}
                        onOpenChat={(id) => onOpenTab('chats', id)} />
                    <Recent projectId={projectId} onOpen={openRecent} onAllActivity={() => onOpenTab('activity')} />
                </div>
                <div className="min-w-0 lg:col-start-2 lg:row-start-2">
                    <ProjectPins onOpenThread={onOpenThread} projectId={projectId} role={role} onOpenTab={onOpenTab} />
                </div>
                <div className="min-w-0 lg:col-start-2 lg:row-start-3">
                    <WhatBeeKnows project={project} onOpenTab={onOpenTab} />
                </div>
            </div>
        </div>
    );
}

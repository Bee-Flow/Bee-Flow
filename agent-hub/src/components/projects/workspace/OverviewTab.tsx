// Overview (proposal 5.7.6): what can I do now (the composer, first on the
// page), what is mine (my open tasks, once there are any), what happened
// (Recent, each item with its own type's icon and name). The right column
// holds My open tasks, Pinned and What Bee knows here, without frames. The name and
// description are in the project frame; adding things is the one Add menu.
// On a phone the blocks stack: composer, my tasks, recent, pinned, what Bee knows.

import { FilePenLine, FileText, Mic, NotebookPen, Plus, Presentation, Sheet, Sparkles, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import { useProjectChatsQuery } from '@/api/queries/projectChats';
import { useProjectFilesQuery } from '@/api/queries/projectContent';
import { useProjectTasksQuery } from '@/api/queries/projectTasks';
import { useProjectMembersQuery, useProjectResourcesQuery, useProjectThreadsQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { displayChatTitle } from '@/utils/chatTitle';
import { useAddItems } from '../frame/addMenu';
import StartWithBee from '../frame/StartWithBee';
import TaskCheckRow from '../frame/TaskCheckRow';
import { aloneIn } from './aloneIn';
import { docTypeLabel } from './content/labels';
import { mergeRecent, type RecentEntry, type RecentKind } from './overviewRecent';
import ProjectComplianceHint from './ProjectComplianceHint';
import ProjectComposer from './ProjectComposer';
import { ProjectPins } from './ProjectDiscovery';
import SinceLastVisit from './SinceLastVisit';
import { isMyTask } from './tasks/taskFilters';
import { canEditProject, normalizeWorkspaceTab, type OpenThreadTarget, type StartChat, type WorkspaceIntent, type WorkspaceTabId, type WorkspaceTabProps } from './types';

type OpenTab = (tab: WorkspaceTabId, sub?: string | null, intent?: WorkspaceIntent | null) => void;
import { InstructionsDialog, MemoryControls } from './content/KnowledgeSections';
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

/** A block of the Overview, without a frame: a quiet heading (with at most one action beside it), the content, and at most one link under it. */
function Block({ title, children, link, action, testId }: { title: string; children: React.ReactNode; link?: React.ReactNode; action?: React.ReactNode; testId?: string }) {
    return (
        <section className="flex min-w-0 flex-col gap-1" data-testid={testId}>
            <div className="flex min-h-7 items-center justify-between gap-2">
                <h2 className={cx('m-0 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{title}</h2>
                {action}
            </div>
            {children}
            {link}
        </section>
    );
}

/** A document's icon by its type, as in the library: a spreadsheet is not "a document". */
const DOC_ICON: Record<string, LucideIcon> = { page: FileText, spreadsheet: Sheet, presentation: Presentation };

/** A recent item's icon and what it is called: a document by its own type. */
function recentLook(e: RecentEntry, kindLabel: (kind: RecentKind) => string, t: ReturnType<typeof useTranslation>['t']): { icon: LucideIcon; label: string } {
    if (e.kind === 'document' && e.docType) return { icon: DOC_ICON[e.docType] || FilePenLine, label: docTypeLabel(t, e.docType) };
    return { icon: RECENT_ICON[e.kind], label: kindLabel(e.kind) };
}

/** Recent: one feed of the project's items with their latest change; "See all activity" opens the Activity drawer. */
function Recent({ projectId, canEdit, onOpen, onAllActivity }: { projectId: string; canEdit: boolean; onOpen: (e: RecentEntry) => (() => void) | undefined; onAllActivity: () => void }) {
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
    else if (entries.length === 0) body = <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="recent-empty">{canEdit
        ? t('project_home.recent.empty', 'Nothing here yet. Start a chat above, or add a document or a meeting.')
        : t('project_flow.recent.empty_viewer', 'Nothing here yet.')}</p>;
    else {
        body = (
            <div className="-mx-3 flex flex-col">
                {entries.map((e) => {
                    const look = recentLook(e, kindLabel, t);
                    return (
                        <div key={`${e.kind}-${e.id}`} data-testid={`recent-${e.kind}-${e.id}`}>
                            <ListRow icon={look.icon} title={e.kind === 'ai_chat' ? displayChatTitle(e.title, t) : e.title || t('project_home.untitled', 'Untitled')}
                                meta={[look.label, e.at ? rel(e.at) : ''].filter(Boolean).join(' · ')} onOpen={onOpen(e)} />
                        </div>
                    );
                })}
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
    const mine = me ? (query.data?.tasks || []).filter((x) => x.status !== 'done' && isMyTask(x, me))
        .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')) : [];
    const title = mine.length > 0
        ? t('project_frame.overview.my_tasks_count', 'My open tasks ({count})', { count: mine.length })
        : t('project_home.my_tasks', 'My open tasks');
    // Nothing assigned to me: no block (GUI review 2026-11-30: a frame that says "none" is only noise). The Tasks tab has them all.
    if (!query.isPending && mine.length === 0) return null;
    return (
        <Block title={title} testId="overview-my-tasks"
            action={<Button variant="ghost" size="sm" onClick={() => onOpenTab('tasks')}>{t('project_frame.overview.all_tasks', 'All tasks')}</Button>}>
            {query.isPending && <LoadingRow label={t('project_home.loading', 'Loading…')} />}
            {mine.length > 0 && (
                <ul className="m-0 list-none p-0">
                    {mine.slice(0, 5).map((task) => <TaskCheckRow key={task.id} projectId={projectId} task={task} readOnly={readOnly} onOpen={() => onOpenTab('tasks', task.id)} />)}
                </ul>
            )}
        </Block>
    );
}

/** One line of "What Bee knows here": the status, and the action that changes it. */
function KnowsRow({ text, action, testId }: { text: string; action?: React.ReactNode; testId?: string }) {
    return (
        <li className="flex min-h-8 items-center justify-between gap-2" data-testid={testId}>
            <span className="min-w-0 flex-1 wrap-anywhere py-1">{text}</span>
            {action}
        </li>
    );
}

function ReadableItemsRow({ projectId }: { projectId: string }) {
    const { t } = useTranslation();
    const resources = useProjectResourcesQuery(projectId);
    const docs = Array.isArray(resources.data?.documents) ? resources.data!.documents!.length : null;
    const meetings = Array.isArray(resources.data?.meetings) ? resources.data!.meetings!.length : null;
    if (docs === null || meetings === null) return null;
    return (
        <KnowsRow text={t('project_frame.knows.items', 'Bee can read {documents} and {meetings}', {
            documents: docs === 1 ? t('project_frame.knows.documents_one', '1 document') : t('project_frame.knows.documents_other', '{count} documents', { count: docs }),
            meetings: meetings === 1 ? t('project_frame.knows.meetings_one', '1 meeting') : t('project_frame.knows.meetings_other', '{count} meetings', { count: meetings }),
        })} />
    );
}

function FilesRow({ projectId, canEdit, onAdd }: { projectId: string; canEdit: boolean; onAdd: () => void }) {
    const { t } = useTranslation();
    const files = useProjectFilesQuery(projectId);
    if (!files.data) return null;
    const count = files.data.files.length;
    return (
        <KnowsRow testId="knows-files"
            text={count === 1 ? t('project_frame.knows.files_one', '1 reference file') : t('project_frame.knows.files_other', '{count} reference files', { count })}
            action={canEdit ? (
                <Button variant="ghost" size="sm" onClick={onAdd} data-testid="knows-files-add">{t('project_frame.knows.add_files', 'Add files')}</Button>
            ) : undefined} />
    );
}

/**
 * Bee in this project: how Bee works here (the instructions, the memory switch) is set from here; what Bee reads is
 * the Library, one status line each with the way to add.
 */
function BeeHere({ project, role, onOpenTab, onEditInstructions }: { project: Project; role: ProjectRole; onOpenTab: OpenTab; onEditInstructions: () => void }) {
    const { t } = useTranslation();
    const canEdit = canEditProject(role) && !project.archivedAt;
    const instructions = !!project.customInstructions?.trim();
    return (
        <Block title={t('project_work.library.bee_here', 'Bee in this project')} testId="overview-knowledge"
            action={<Button variant="ghost" size="sm" onClick={() => onOpenTab('library')}>{t('project_work.library.open', 'Open Library')}</Button>}>
            <ul className={cx('m-0 flex list-none flex-col p-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <KnowsRow testId="knows-instructions"
                    text={t('project_flow.knows.instructions', 'Instructions')}
                    action={canEdit ? (
                        <Button variant="ghost" size="sm" onClick={onEditInstructions} data-testid="knows-instructions-edit">
                            {instructions ? t('project_frame.knows.edit_instructions', 'Edit') : t('project_flow.knows.add', 'Add')}
                        </Button>
                    ) : undefined} />
                <ReadableItemsRow projectId={project.id} />
                <FilesRow projectId={project.id} canEdit={canEdit} onAdd={() => onOpenTab('knowledge', null, 'upload')} />
                <KnowsRow testId="knows-memory" text={t('project_flow.knows.memory', 'Remember facts')}
                    action={<MemoryControls project={project} canEdit={canEdit} />} />
            </ul>
        </Block>
    );
}

export default function OverviewTab({
    projectId, project, role, readOnly, currentUser, onOpenTab, onStartChat, onOpenThread, notebooksEnabled = true,
}: OverviewTabProps) {
    const { t } = useTranslation();
    const addItems = useAddItems(project, role, onOpenTab, () => onOpenTab('members'));
    // The instructions are edited in a dialog, from "Bee in this project".
    const [editingInstructions, setEditingInstructions] = useState(false);
    const alone = aloneIn(useProjectMembersQuery(projectId).data, currentUser?.id);
    const [plan, setPlan] = useState<{ text: string; nonce: number } | null>(null);
    const startPlan = () => setPlan({
        nonce: Date.now(),
        text: alone
            ? t('project_flow.plan.alone', 'Help me plan this project. Which steps do you suggest, and what do you need to know from me first?')
            : t('project_flow.plan.team', '@Bee Help us plan this project. Which steps do you suggest, and what do you need to know from us first?'),
    });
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
            <ProjectComplianceHint projectId={projectId} role={role} here="overview" onOpenTab={(tab) => onOpenTab(normalizeWorkspaceTab(tab))} />
            <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
                <div className="flex min-w-0 flex-col gap-4">
                    <ProjectComposer project={project} role={role} me={currentUser?.id} prefill={plan} readOnly={readOnly} onStartChat={onStartChat} onOpenTeamChat={(id) => onOpenTab('chats', id)} />
                    {!readOnly && <StartWithBee project={project} role={role} onStart={startPlan} />}
                    {/* What others changed since my last visit; it stays out of the way on a first visit. */}
                    <SinceLastVisit projectId={projectId} role={role} currentUserId={currentUser?.id}
                        onOpenItem={(type, id) => openRecent({ kind: type, id, title: '', at: null })?.()}
                        canOpen={(kind) => kind !== 'notebook' || notebooksEnabled}
                        onOpenChat={(id) => onOpenTab('chats', id)} />
                    <Recent projectId={projectId} canEdit={!readOnly && canEditProject(role)} onOpen={openRecent} onAllActivity={() => onOpenTab('activity')} />
                </div>
                <div className="flex min-w-0 flex-col gap-5">
                    {addItems.length > 0 && (
                        <div data-testid="overview-add">
                            <Menu items={addItems} icon={Plus} label={t('documents_overview.new.button', 'New')} button={{ variant: 'primary', size: 'sm' }} />
                        </div>
                    )}
                    <MyOpenTasks projectId={projectId} me={currentUser?.id} readOnly={!!readOnly || role === 'viewer'} onOpenTab={onOpenTab} />
                    <ProjectPins onOpenThread={onOpenThread} projectId={projectId} role={role} onOpenTab={onOpenTab} />
                    <BeeHere project={project} role={role} onOpenTab={onOpenTab} onEditInstructions={() => setEditingInstructions(true)} />
                </div>
            </div>
            {editingInstructions && <InstructionsDialog project={project} onClose={() => setEditingInstructions(false)} />}
        </div>
    );
}

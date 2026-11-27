// The project frame (proposal 5.7.5): the global sidebar stays, and the
// project is one page with a breadcrumb, its home chip, the member avatars,
// Share, a three-dot menu and six tabs. Members are the Share dialog,
// Project settings a dialog, Activity a drawer: each one click from here.
//
// Lists and the Overview sit in the Item page (960 wide); the task board and an
// item opened in a tab (a team chat, a document, a meeting) take the full
// width and height under the same header and tabs.

import { Activity, Archive, Bell, BellOff, Search, Settings, Share2, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import type React from 'react';
import { useSetProjectMute } from '@/api/queries/notificationPrefs';
import { useArchiveProject, useProjectMembersQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import { Button } from '@/ui/Button';
import { HomeChip } from '@/ui/HomeChip';
import { IconButton } from '@/ui/IconButton';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { ItemPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx } from '@/ui/cx';
import PhoneMenuButton from '@/components/shell/phone/PhoneMenuButton';
import toast from '../../shared/Toast';
import useConfirm from '../../shared/useConfirm';
import { FrameItemHeaderSlot, InProjectFrame } from '../workspace/frameContext';
import { FRAME_TABS, useFrameCounts, type FrameOverlay, type FrameTabId } from './frameTabs';
import ProjectAvatars from './ProjectAvatars';
import { projectHome } from './useProjectShare';

const ID_PREFIX = 'project-frame';

function useTabLabels(): Record<FrameTabId, string> {
    const { t } = useTranslation();
    return {
        overview: t('project_home.tab.overview', 'Overview'),
        chats: t('project_home.tab.chats', 'Chats'),
        tasks: t('project_home.tab.tasks', 'Tasks'),
        meetings: t('project_home.tab.meetings', 'Meetings'),
        documents: t('project_home.tab.documents', 'Documents'),
        knowledge: t('project_home.tab.knowledge', 'Knowledge'),
    };
}

/** Project settings, Activity, Mute notifications, Archive, Delete (and Members on a phone, where the avatars are hidden). */
function useMoreItems(project: Project, role: ProjectRole, onOverlay: (o: FrameOverlay) => void, phone: boolean) {
    const { t } = useTranslation();
    const mute = useSetProjectMute(project.id);
    const archive = useArchiveProject(project.id);
    const { confirm, confirmDialog } = useConfirm();
    const muted = project.muted === true;
    const onArchive = async () => {
        const ok = await confirm({
            title: t('project_home.archive.confirm_title', 'Archive this project?'),
            description: t('project_home.archive.confirm_body', 'Everybody keeps read access, but nothing can be added or changed until you restore it. It disappears from the sidebar.'),
            confirmLabel: t('project_home.archive.confirm', 'Archive'),
        });
        if (ok) archive.mutate(undefined, { onSuccess: () => toast.success(t('project_home.archive.done', 'Project archived.')) });
    };
    const items = [
        ...(phone ? [{ id: 'members', label: t('project_frame.menu.members', 'Members'), icon: Users, onSelect: () => onOverlay('share') }] : []),
        { id: 'settings', label: t('project_frame.settings.title', 'Project settings'), icon: Settings, onSelect: () => onOverlay('settings') },
        { id: 'activity', label: t('project_home.tab.activity', 'Activity'), icon: Activity, onSelect: () => onOverlay('activity') },
        {
            id: 'mute', icon: muted ? Bell : BellOff,
            label: muted ? t('project_frame.menu.unmute', 'Turn notifications back on') : t('project_frame.menu.mute', 'Mute notifications'),
            onSelect: () => mute.mutate(!muted, {
                onSuccess: () => toast.success(!muted
                    ? t('project_collab.mute.done_muted', 'Project muted. You get no bell or e-mail for it.')
                    : t('project_collab.mute.done_unmuted', 'Project unmuted.')),
            }),
        },
        ...(role === 'owner' && !project.archivedAt ? [{ id: 'archive', label: t('project_frame.menu.archive', 'Archive'), icon: Archive, onSelect: () => void onArchive() }] : []),
        // Deleting asks for the project's name; that lives at the bottom of Project settings.
        ...(role === 'owner' ? [{ id: 'delete', label: t('project_frame.menu.delete', 'Delete…'), icon: Trash2, danger: true, onSelect: () => onOverlay('settings') }] : []),
    ];
    return { items, confirmDialog };
}

export interface ProjectFrameProps {
    project: Project;
    role: ProjectRole;
    currentUserId: string | null | undefined;
    tab: FrameTabId;
    onSelectTab: (tab: FrameTabId) => void;
    onOverlay: (overlay: FrameOverlay) => void;
    /** The Projects crumb. */
    onBack: () => void;
    /** Hidden tabs (Tasks in a Studio Solution). */
    hidden?: readonly FrameTabId[];
    /** Full width and height under the header: the task board, an item opened in a tab. */
    fill: boolean;
    /** Bands above the content: connection, project kind, archived. */
    bands?: React.ReactNode;
    /** The project search on a phone (the global search is scoped on a desktop). */
    onSearch?: () => void;
    /** The Add menu on a phone's top bar. */
    addMenu?: React.ReactNode;
    /**
     * An item with a page header of its own is open in the tab (a team chat): its header takes the
     * place of the project's header and tabs (FrameItemHeaderSlot), so its breadcrumb is the one way back.
     */
    itemOpen?: boolean;
    children: React.ReactNode;
}

export default function ProjectFrame({
    project, role, currentUserId, tab, onSelectTab, onOverlay, onBack, hidden = [], fill, bands, onSearch, addMenu, itemOpen = false, children,
}: ProjectFrameProps) {
    const [itemSlot, setItemSlot] = useState<HTMLElement | null>(null);
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const labels = useTabLabels();
    const counts = useFrameCounts(project.id);
    const members = useProjectMembersQuery(project.id);
    const more = useMoreItems(project, role, onOverlay, isMobile);
    const share = () => onOverlay('share');
    const items = FRAME_TABS.filter((id) => !hidden.includes(id)).map((id) => ({
        id, label: counts[id] ? `${labels[id]} ${counts[id]}` : labels[id],
    }));

    const header = isMobile ? (
        <div className="flex items-center border-b border-[var(--ui-border)] bg-[var(--ui-bg)] pl-2">
            <PhoneMenuButton />
            <PageHeader title={project.name} className="min-w-0 flex-1 border-b-0 px-2"
                secondary={onSearch ? <IconButton icon={Search} label={t('project_home.search_project', 'Search this project')} onClick={onSearch} /> : undefined}
                primary={addMenu}
                more={<Menu items={more.items} />} />
        </div>
    ) : (
        <PageHeader
            title={project.name}
            crumbs={[{ label: t('project_home.list.title', 'Projects'), onClick: onBack }]}
            home={<HomeChip home={projectHome(project, members.data)} onClick={share} />}
            secondary={(
                <>
                    {project.muted && <BellOff className="size-4 text-[var(--ui-text-muted)]" role="img" aria-label={t('project_frame.muted', 'Notifications muted')} />}
                    <ProjectAvatars projectId={project.id} me={currentUserId} myRole={role} onOpen={share} />
                </>
            )}
            primary={<Button icon={Share2} size="sm" onClick={share} data-testid="project-share">{t('project_frame.share.button', 'Share')}</Button>}
            more={<Menu items={more.items} />}
        />
    );
    const description = project.description && !isMobile
        ? <p className="m-0 truncate pt-2 text-[var(--ui-text-muted)]" data-testid="project-description">{project.description}</p>
        : null;
    const tabs = (
        <>
            {description}
            <Tabs items={items} value={tab} onChange={onSelectTab} label={t('project_home.rail.label', 'Project sections')} idPrefix={ID_PREFIX} />
        </>
    );
    const panel = (
        <div role="tabpanel" id={tabPanelId(ID_PREFIX, tab)} aria-labelledby={tabId(ID_PREFIX, tab)} className={cx(fill && 'flex h-full min-h-0 flex-col')}>
            {bands}
            <div className={cx(fill && 'min-h-0 flex-1')}>{children}</div>
        </div>
    );

    return (
        <InProjectFrame.Provider value>
            <FrameItemHeaderSlot.Provider value={itemOpen ? itemSlot : undefined}>
            <div className="h-full min-w-0 bg-[var(--ui-bg)]" data-testid="project-workspace">
                {fill ? (
                    <div className="flex h-full min-w-0 flex-col" data-testid="project-frame-fill">
                        {itemOpen ? <div ref={setItemSlot} className="shrink-0" data-testid="project-item-header" /> : (
                            <>
                                {header}
                                <div className="shrink-0 border-b border-[var(--ui-border)] px-4 sm:px-8">{tabs}</div>
                            </>
                        )}
                        <div className="min-h-0 flex-1">{panel}</div>
                    </div>
                ) : (
                    <ItemPage header={header} tabs={tabs}>{panel}</ItemPage>
                )}
                {more.confirmDialog}
            </div>
            </FrameItemHeaderSlot.Provider>
        </InProjectFrame.Provider>
    );
}

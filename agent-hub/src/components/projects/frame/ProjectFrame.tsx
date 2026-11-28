// The project frame (proposal 5.7.5): the global sidebar stays, and the
// project is one page with a breadcrumb (and a switcher to my other projects
// next to the name), its home chip, the member avatars,
// Share, a three-dot menu and six tabs. Members are the Share dialog,
// Project settings a dialog, Activity a drawer: each one click from here.
//
// Lists and the Overview sit in the Item page (960 wide); the task board and an
// item opened in a tab (a team chat, a document, a meeting) take the full
// width and height under the same header and tabs.

import { Activity, Archive, Bell, BellOff, Settings, Share2, Trash2, Users } from 'lucide-react';
import { useProjectPinItem } from '@/components/shell/sidebar/useProjectPinItem';
import { useMemo, useState } from 'react';
import type React from 'react';
import { useSetProjectMute } from '@/api/queries/notificationPrefs';
import { useArchiveProject, useProjectMembersQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import { Button } from '@/ui/Button';
import { HomeChip, type ItemHome } from '@/ui/HomeChip';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { ItemPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx, PAGE_COLUMN } from '@/ui/cx';
import toast from '../../shared/Toast';
import useConfirm from '../../shared/useConfirm';
import { FrameItemHeaderSlot, InProjectFrame } from '../workspace/frameContext';
import { useProjectUnread } from '../workspace/useProjectUnread';
import { FRAME_TABS, useFrameCounts, type FrameOverlay, type FrameTabId } from './frameTabs';
import ProjectAvatars from './ProjectAvatars';
import ProjectSwitcher from './ProjectSwitcher';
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
    const pin = useProjectPinItem(project.id);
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
        // Your own shortcut in the sidebar's Pinned section (LOSS-AUDIT 2.5); not for an archived project.
        ...(!project.archivedAt ? [{ id: pin.id, label: pin.label, icon: pin.icon, onSelect: pin.onSelect }] : []),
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

/** The tabs where somebody else changed something since I last looked (notebooks count as Documents). */
function useChangedTabs(projectId: string): Partial<Record<FrameTabId, boolean>> {
    const { tabs } = useProjectUnread(projectId);
    return useMemo(() => ({
        chats: tabs.chats, meetings: tabs.meetings, documents: tabs.documents || tabs.notebooks, knowledge: tabs.knowledge,
    }), [tabs]);
}

/** The chip next to the project's own name: only how many people it holds. */
function membersOnlyLabel(t: ReturnType<typeof useTranslation>['t'], home: ItemHome): string | undefined {
    const count = home.kind === 'project' ? home.memberCount : undefined;
    if (count == null) return undefined;
    return count === 1 ? t('project_frame.home.members_one', '1 member') : t('project_frame.home.members_other', '{count} members', { count });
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
    /** Another project, from the switcher next to the name. Absent: no switcher. */
    onSwitchProject?: (projectId: string) => void;
    /** Hidden tabs (Tasks in a Studio Solution). */
    hidden?: readonly FrameTabId[];
    /** Full width and height under the header: the task board, an item opened in a tab. */
    fill: boolean;
    /** Bands above the content: connection, project kind, archived. */
    bands?: React.ReactNode;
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
    project, role, currentUserId, tab, onSelectTab, onOverlay, onBack, onSwitchProject, hidden = [], fill, bands, addMenu, itemOpen = false, children,
}: ProjectFrameProps) {
    const [itemSlot, setItemSlot] = useState<HTMLElement | null>(null);
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const labels = useTabLabels();
    const counts = useFrameCounts(project.id);
    const members = useProjectMembersQuery(project.id);
    const more = useMoreItems(project, role, onOverlay, isMobile);
    const share = () => onOverlay('share');
    const changed = useChangedTabs(project.id);
    const newChanges = t('project_reach.tab.new_changes', 'New changes');
    // A tab with a count says it already; the others get a dot when somebody else changed something there.
    const items = FRAME_TABS.filter((id) => !hidden.includes(id)).map((id) => ({
        id, label: counts[id] ? `${labels[id]} ${counts[id]}` : labels[id],
        dot: !counts[id] && changed[id] ? newChanges : undefined,
    }));

    // The title already is the project's name: the chip says only how many people it holds.
    const home = projectHome(project, members.data);
    const chipLabel = membersOnlyLabel(t, home);

    // On a phone the page header brings the menu button and the one search, which starts on this project.
    const header = isMobile ? (
        <PageHeader title={project.name} primary={addMenu} more={<Menu items={more.items} />} />
    ) : (
        <PageHeader
            title={project.name}
            crumbs={[{ label: t('project_home.list.title', 'Projects'), onClick: onBack }]}
            titleAction={onSwitchProject ? <ProjectSwitcher projectId={project.id} onSwitch={onSwitchProject} onAll={onBack} /> : undefined}
            home={<HomeChip home={home} label={chipLabel} onClick={share} />}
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
            <div className="h-full min-w-0 bg-[var(--ui-bg-surface)]" data-testid="project-workspace">
                {fill ? (
                    // The header and the tabs stay in the list column of the other tabs (ui/PageTemplates): switching to
                    // the board does not move the project's name; the board alone takes the full width. An open item
                    // (a document, a team chat) is an editor: its own header spans the full width.
                    <div className={cx('flex h-full min-w-0 flex-col', !itemOpen && '[--ui-page-width:1280px]')} data-testid="project-frame-fill">
                        {itemOpen ? <div ref={setItemSlot} className="shrink-0" data-testid="project-item-header" /> : (
                            <>
                                {header}
                                <div className={cx('shrink-0', PAGE_COLUMN)}>{tabs}</div>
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

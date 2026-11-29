import { useEffect, type ReactNode } from 'react';
import PinnedPlaces, { type PinnedPlacesProps } from './sidebar/PinnedPlaces';
import RecentChats from './sidebar/RecentChats';
import RunningLine from './sidebar/RunningLine';
import { PanelHeader, SidebarActions } from './sidebar/SidebarChrome';
import ShellRail, { workspaceLabel } from './sidebar/ShellRail';
import NotificationCenter from './NotificationCenter';
import { chatSurfaceActive } from './sidebar/navSelection';
import { conversationActions, sidebarConversations } from './sidebar/sidebarConversations';
import { withDefaults } from './sidebar/sidebarDefaults';
import type { SidebarProps } from './Sidebar.types';
import { useSidebarState, type SidebarPanelProps, type SidebarListsProps } from './Sidebar.types2';
import { accountFooter, currentWorkspace, navRowRenderer, orgBrandOf, sidebarNav, studioPanel, workspaceSides } from './Sidebar.helpers';

/**
 * The one sidebar (proposal 4.1): the icon rail at the far left (Tom, 2026-11-29: the logo, Chat · Apps · Studio,
 * the bell and the account, as in Teams and Slack) and beside it the panel of the side that is open. Chat: "New
 * chat", Search, the places, Pinned while something is pinned, Recent chats in all the height that is left and the
 * running line. Apps (an Apps page or the meetings): Search and the sections of Apps. Studio: Studio's own panel.
 * Collapsing shuts the panel and leaves the rail. On a phone it is the drawer the top bar's menu button opens.
 */
const Sidebar = (props: SidebarProps) => {
    const p = withDefaults(props);
    const { s, profileRef, scrollRef } = useSidebarState(p);
    // On a phone the sidebar is a drawer: hidden until the menu button opens it.
    if (!p.isOpen && p.isMobile) return null;

    const studio = studioPanel(p, s);
    // An open automation takes the whole screen: no menu at all.
    if (studio === null) return null;
    const side = currentWorkspace(p, s);
    const collapse = p.isMobile ? p.onClose : p.toggleSidebar;
    const panel = !p.isOpen ? null : (studio ?? <SidebarPanel p={p} s={s} profileRef={profileRef} scrollRef={scrollRef} />);
    const content = (
        <div className="flex h-full flex-shrink-0" data-testid="sidebar-shell">
            <ShellRail
                t={s.t}
                value={side}
                sides={workspaceSides(p, s)}
                brand={orgBrandOf(p.user, s.access.deploymentMode)}
                panelOpen={p.isOpen}
                onExpand={collapse}
                bell={<NotificationCenter variant="icon" />}
                account={accountFooter(p, s, profileRef)}
            />
            {panel}
            {/* The menus' entrance (the account menu on the rail, the panel's menus). */}
            <style>{`
                @keyframes sidebarMenuIn {
                    from { opacity: 0; transform: translateY(4px); }
                    to   { opacity: 1; transform: translateY(0); }
                }
            `}</style>
        </div>
    );
    if (p.isMobile && p.isOpen) {
        return <SidebarDrawer label={s.t('shell.menu', 'Menu')} onClose={() => p.onClose?.()}>{content}</SidebarDrawer>;
    }
    return content;
};

/** The phone drawer: a scrim, the sidebar, and Escape or a tap beside it closes it. */
function SidebarDrawer({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
    useEffect(() => {
        const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div className="fixed inset-0 z-50 flex" data-testid="sidebar-drawer">
            <div className="absolute inset-0 bg-[var(--ui-scrim)]" onClick={onClose} aria-hidden="true" />
            <div className="relative sidebar-slide-in [z-index:1] h-full" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
        </div>
    );
}

function SidebarPanel({ p, s, scrollRef }: SidebarPanelProps) {
    const { t } = s;
    const { workspace, places } = sidebarNav(p, s);
    const inApps = workspace === 'apps';
    const renderNavRow = navRowRenderer(p, s);
    // On a phone the drawer closes itself before it opens something.
    const closeDrawer = () => { if (p.isMobile) p.onClose?.(); };
    return (
        <aside
            aria-label={t('page_shell.sidebar', 'Sidebar')}
            className="h-full w-60 max-w-[75vw] flex flex-col bg-[var(--ui-bg-app)] border-r border-[var(--ui-border)] flex-shrink-0"
            data-testid="sidebar"
            data-surface="subtle"
            data-static
        >
            <PanelHeader t={t} title={workspaceLabel(t, workspace)} isMobile={p.isMobile} brand={orgBrandOf(p.user, s.access.deploymentMode)} onCollapse={p.isMobile ? p.onClose : p.toggleSidebar} />
            <SidebarActions
                t={t}
                isOpen
                // New chat belongs to the Chat side; Apps keeps the one search.
                onNewChat={p.onDirectChat && !inApps ? () => { closeDrawer(); p.onDirectChat?.(); } : null}
                onOpenSearch={p.onOpenSearch ? () => { closeDrawer(); p.onOpenSearch?.(); } : null}
            />

            {/* The places (on Apps its sections) never scroll away; only the list below them does. */}
            <nav aria-label={t('sidebar.main_navigation', 'Main navigation')} data-testid="main-navigation" data-workspace={workspace} className="px-2 pt-1 pb-2 flex-shrink-0 flex flex-col gap-0.5">
                {places.map(renderNavRow)}
            </nav>

            <div data-testid="sidebar-lists" className="flex-1 min-h-0 flex flex-col border-t border-[var(--ui-border)]">
                {/* The Apps side lists its sections only: the page shows what is in them (no list twice). */}
                {!inApps && <SidebarLists p={p} s={s} scrollRef={scrollRef} />}
            </div>

            {!inApps && <RunningLine t={t} count={s.workCounts.running} isOpen onFallback={() => p.onNavigate('cowork')} />}

        </aside>
    );
}

/** The pinned projects and favourite agents, opened, unpinned and unfavourited the way their places do it. */
function pinnedPlacesProps(p: SidebarPanelProps['p'], s: SidebarPanelProps['s']): PinnedPlacesProps {
    const closeDrawer = () => { if (p.isMobile) p.onClose?.(); };
    return {
        t: s.t,
        projects: s.pinned.projects,
        agents: s.pinned.agents,
        activeProjectId: p.currentPage === 'projects' ? p.activeProject?.id ?? null : null,
        activeAgentId: chatSurfaceActive(p) && !p.directChatMode ? p.selectedAgent?.id ?? null : null,
        onOpenProject: (project) => { closeDrawer(); p.onOpenProject?.(project); },
        onUnpinProject: s.pinned.unpinProject,
        onOpenAgent: (agent) => { closeDrawer(); p.onSelectAgent(agent); },
        onUnfavoriteAgent: p.onToggleFavorite ?? null,
    };
}

function SidebarLists({ p, s, scrollRef }: SidebarListsProps) {
    const places = pinnedPlacesProps(p, s);
    const placesCount = places.projects.length + places.agents.length;
    return (
        <RecentChats
            pinnedPlaces={placesCount > 0 ? { rows: <PinnedPlaces {...places} />, count: placesCount } : null}
            t={s.t}
            scrollRef={scrollRef}
            // Every chat, private and in projects: a chat filed in a project
            // wears its project chip (ConvRow), it is not hidden.
            convs={sidebarConversations({ ...p, activeProject: null })}
            actions={conversationActions(p, chatSurfaceActive(p))}
            agents={p.agents}
            rowHandlers={{
                conversationLabels: p.conversationLabels, projects: p.projects, activeProjectId: p.activeProject?.id,
                onRenameConversation: p.onRenameConversation, onPinConversation: p.onPinConversation,
                onLabelConversation: p.onLabelConversation, onDeleteLabel: p.onDeleteLabel, onEditLabel: p.onEditLabel,
                onCreateLabel: p.onCreateLabel, onMoveToProject: p.onMoveToProject, onShareToProject: p.onShareToProject,
            }}
        />
    );
}

export default Sidebar;

import { useEffect, type ReactNode } from 'react';
import PinnedPlaces, { PinnedRail, type PinnedPlacesProps } from './sidebar/PinnedPlaces';
import RecentChats from './sidebar/RecentChats';
import RunningLine from './sidebar/RunningLine';
import { SidebarActions, SidebarTopBar } from './sidebar/SidebarChrome';
import { chatSurfaceActive } from './sidebar/navSelection';
import { conversationActions, sidebarConversations } from './sidebar/sidebarConversations';
import { withDefaults } from './sidebar/sidebarDefaults';
import type { SidebarProps } from './Sidebar.types';
import { useSidebarState, type SidebarPanelProps, type SidebarListsProps } from './Sidebar.types2';
import { accountFooter, sidebarRail, sidebarNav, navRowRenderer, orgBrandOf, workspaceSwitch } from './Sidebar.helpers';

/**
 * The one sidebar (proposal 4.1), the same on every screen: the logo bar with
 * the bell, "New chat", the Search field, at most the six places and one Apps
 * row (apps and forms, for someone who has either), Pinned while something is
 * pinned (projects, favourite agents, chats), Recent chats in all the height that is left, the running line and
 * the account, with Studio beside it for someone who builds. Approvals is not
 * a row: what waits there is in the Cowork count, in Cowork's "Waiting for
 * you" and in the bell. 264 px open; collapsed a 56 px rail with the same
 * controls as icons, each with a tooltip. On a phone it is the drawer the top
 * bar's menu button opens, with exactly the same content.
 */
const Sidebar = (props: SidebarProps) => {
    const p = withDefaults(props);
    const { s, profileRef, scrollRef } = useSidebarState(p);
    // On a phone the sidebar is a drawer: hidden until the menu button opens it.
    if (!p.isOpen && p.isMobile) return null;

    const rail = sidebarRail(p, s, profileRef);
    if (rail !== undefined) return rail;

    const content = <SidebarPanel p={p} s={s} profileRef={profileRef} scrollRef={scrollRef} />;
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

function SidebarPanel({ p, s, profileRef, scrollRef }: SidebarPanelProps) {
    const { t } = s;
    const { isOpen } = p;
    const { places, apps } = sidebarNav(p, s);
    const renderNavRow = navRowRenderer(p, s);
    // On a phone the drawer closes itself before it opens something.
    const closeDrawer = () => { if (p.isMobile) p.onClose?.(); };
    return (
        <aside
            aria-label={t('page_shell.sidebar', 'Sidebar')}
            className={`h-full flex flex-col bg-[var(--ui-bg-app)] border-r border-[var(--ui-border)] flex-shrink-0 transition-[width] duration-200 ${isOpen ? 'w-[264px] max-w-[85vw]' : 'w-14'}`}
            data-testid="sidebar"
            data-surface="subtle"
            data-static
        >
            <SidebarTopBar t={t} isOpen={isOpen} isMobile={p.isMobile} brand={orgBrandOf(p.user, s.access.deploymentMode)} toggleSidebar={p.isMobile ? p.onClose : p.toggleSidebar} workspace={workspaceSwitch(p, s)} />
            <SidebarActions
                t={t}
                isOpen={isOpen}
                onNewChat={p.onDirectChat ? () => { closeDrawer(); p.onDirectChat?.(); } : null}
                onOpenSearch={p.onOpenSearch ? () => { closeDrawer(); p.onOpenSearch?.(); } : null}
            />

            {/* The places never scroll away; only the recent chats below them do. */}
            <nav aria-label={t('sidebar.main_navigation', 'Main navigation')} data-testid="main-navigation" className={`px-2 pt-1 pb-2 flex-shrink-0 flex flex-col gap-0.5 ${isOpen ? '' : 'items-center pt-2'}`}>
                {places.map(renderNavRow)}
                {apps && <div aria-hidden="true" className={`my-1 border-t border-[var(--ui-border)] ${isOpen ? 'mx-1' : 'w-8'}`} />}
                {apps && renderNavRow(apps)}
            </nav>

            <div data-testid="sidebar-lists" className={`flex-1 min-h-0 flex flex-col ${isOpen ? 'border-t border-[var(--ui-border)]' : ''}`}>
                {isOpen && <SidebarLists p={p} s={s} scrollRef={scrollRef} />}
                {/* Collapsed: the pinned projects and favourite agents as icons, one click away. */}
                {!isOpen && <PinnedRail {...pinnedPlacesProps(p, s)} />}
            </div>

            <RunningLine t={t} count={s.workCounts.running} isOpen={isOpen} onFallback={() => p.onNavigate('cowork')} />
            {accountFooter(p, s, isOpen, profileRef)}

            <style>{`
                @keyframes sidebarMenuIn {
                    from { opacity: 0; transform: translateY(4px); }
                    to   { opacity: 1; transform: translateY(0); }
                }
            `}</style>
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

import { useEffect, useState, type ReactNode } from 'react';
import OwnMenuDialogs from './sidebar/OwnMenuDialogs';
import { OwnRowList, ownSections } from './sidebar/OwnRows';
import RecentChats from './sidebar/RecentChats';
import RunningLine from './sidebar/RunningLine';
import { PanelHeader, SidebarActions } from './sidebar/SidebarChrome';
import ShellRail, { workspaceLabel, type Workspace } from './sidebar/ShellRail';
import { AdminMenuSlot } from './sidebar/AdminMenuSlot';
import { isStudioBuilder } from '../admin/Studio/studioNav';
import StudioRailIcons from '../admin/Studio/StudioRailIcons';
import NotificationCenter from './NotificationCenter';
import { chatSurfaceActive } from './sidebar/navSelection';
import { conversationActions, sidebarConversations } from './sidebar/sidebarConversations';
import { withDefaults } from './sidebar/sidebarDefaults';
import type { SidebarProps } from './Sidebar.types';
import { useSidebarState, type SidebarPanelProps, type SidebarListsProps } from './Sidebar.types2';
import { accountFooter, currentWorkspace, headerSwitch, menuRows, orgBrandOf, ownRowsContext, workspacePanel, workspaceSides } from './Sidebar.helpers';

/** True from the moment the menu opens from its collapsed state, false again once it is shut. */
/**
 * The menu was just opened from its collapsed state, until its slide-in has played once. Then it is over: switching
 * Chat | Studio mounts the Chat panel again, and a slide-in left on would replay and move the whole menu.
 */
function useJustOpened(open: boolean): { just: boolean; played: () => void } {
    const [prev, setPrev] = useState(open);
    const [just, setJust] = useState(false);
    if (prev !== open) { setPrev(open); setJust(open); }
    return { just, played: () => setJust(false) };
}

/**
 * The one sidebar (proposal 4.1), the same for everyone. Open it is one column: a header with the collapse control
 * and the product's name (for someone who builds the switch Chat | Studio in its place); New chat, Search, the
 * places, what the person keeps directly in the menu, More itself; the person's own categories and Pinned, the chats in all the height
 * that is left and the running line; and at the foot the account and the bell. In Studio the column is Studio's own,
 * under the same header, and on an admin page the admin menu's (the dashboard fills it, sidebar/AdminMenuSlot). Shut, it is the narrow icon rail with the same places (on a Studio or an admin page: that menu's own rows, as icons). On a phone it is the drawer the top
 * bar's menu button opens.
 */
const Sidebar = (props: SidebarProps) => {
    const p = withDefaults(props);
    const { s, profileRef, scrollRef } = useSidebarState(p);
    const opened = useJustOpened(p.isOpen);
    // On a phone the sidebar is a drawer: hidden until the menu button opens it.
    if (!p.isOpen && p.isMobile) return null;

    const side = currentWorkspace(p, s);
    const sides = workspaceSides(p, s);
    const collapse = p.isMobile ? p.onClose : p.toggleSidebar;
    const slots = p.isOpen ? { footer: accountFooter(p, s, profileRef, true, <NotificationCenter variant="icon" />) } : {};
    const own = workspacePanel(p, s, slots);
    // An open automation takes the whole screen: no menu at all.
    if (own === null) return null;
    const panel = own ?? <SidebarPanel p={p} s={s} profileRef={profileRef} scrollRef={scrollRef} slideIn={opened.just && !p.isMobile} onSlidIn={opened.played} />;
    const content = (
        <div className="flex h-full flex-shrink-0" data-testid="sidebar-shell">
            {p.isOpen ? panel : (
                <ShellRail
                    t={s.t}
                    value={side}
                    sides={sides}
                    actions={(
                        <SidebarActions
                            t={s.t}
                            isOpen={false}
                            onNewChat={p.onDirectChat && side === 'chats' ? () => p.onDirectChat?.() : null}
                            onOpenSearch={p.onOpenSearch ?? null}
                        />
                    )}
                    places={railPlaces(p, s, side)}
                    onExpand={collapse}
                    bell={<NotificationCenter variant="icon" />}
                    account={accountFooter(p, s, profileRef)}
                />
            )}
            {/* The dialogs of the person's own menu (a category's name, "Add to your menu"). */}
            <OwnMenuDialogs t={s.t} own={s.own} />
            {s.adminPagesSource}
            {/* The menus' entrance (the account menu, the panel's menus). */}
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

/**
 * The middle of the rail (the shut menu): Chat's places and what the person keeps in the menu, the admin menu as
 * icons (the dashboard puts it in the slot, as it does in the open panel), or Studio's sections.
 */
function railPlaces(p: SidebarPanelProps['p'], s: SidebarPanelProps['s'], side: Workspace): ReactNode {
    if (side === 'chats') return menuRows(p, s);
    if (side === 'admin') return <AdminMenuSlot compact />;
    return (
        <StudioRailIcons sections={s.access.studioSections} activeSection={p.studioRoute?.section || null}
            showStart={isStudioBuilder(p.user)} onNavigate={p.onNavigate} />
    );
}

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

function SidebarPanel({ p, s, profileRef, scrollRef, slideIn, onSlidIn }: SidebarPanelProps) {
    const { t } = s;
    const brand = orgBrandOf(p.user, s.access.deploymentMode);
    const sides = headerSwitch(p, s);
    // On a phone the drawer closes itself before it opens something.
    const closeDrawer = () => { if (p.isMobile) p.onClose?.(); };
    return (
        <aside
            aria-label={t('page_shell.sidebar', 'Sidebar')}
            className={`h-full w-[260px] max-w-[75vw] flex flex-col border-r border-[var(--ui-border)] bg-[var(--ui-bg-app)] flex-shrink-0 ${slideIn ? 'sidebar-panel-in' : ''}`}
            data-testid="sidebar"
            onAnimationEnd={slideIn ? (e) => { if (e.target === e.currentTarget) onSlidIn?.(); } : undefined}
            data-surface="subtle"
            data-static
        >
            <PanelHeader
                t={t}
                title={sides ? workspaceLabel(t, 'chats') : (brand?.altText || t('app.shell_logo_alt', 'Bee Flow'))}
                sides={sides}
                isMobile={p.isMobile}
                onCollapse={p.isMobile ? p.onClose : p.toggleSidebar}
            />
            <SidebarActions
                t={t}
                isOpen
                onNewChat={p.onDirectChat ? () => { closeDrawer(); p.onDirectChat?.(); } : null}
                onOpenSearch={p.onOpenSearch ? () => { closeDrawer(); p.onOpenSearch?.(); } : null}
            />

            {/* The places never scroll away; only the list below them does. */}
            <nav aria-label={t('sidebar.main_navigation', 'Main navigation')} data-testid="main-navigation" className="px-2 pt-3 pb-2 flex-shrink-0 flex flex-col gap-0.5">
                {menuRows(p, s)}
            </nav>

            <div data-testid="sidebar-lists" className="flex-1 min-h-0 flex flex-col">
                <SidebarLists p={p} s={s} scrollRef={scrollRef} />
            </div>

            <RunningLine t={t} count={s.workCounts.running} isOpen onFallback={() => p.onNavigate('cowork')} />
            {accountFooter(p, s, profileRef, true, <NotificationCenter variant="icon" />)}

        </aside>
    );
}

function SidebarLists({ p, s, scrollRef }: SidebarListsProps) {
    // The person's own part of the menu: their categories, and under Pinned what they keep there (pinned projects
    // and favourite agents by default), each opened and taken out the way its own place does it.
    const ctx = ownRowsContext(p, s);
    const { pinned } = s.own.view;
    return (
        <RecentChats
            ownSections={ownSections(ctx)}
            pinnedPlaces={pinned.length > 0 ? { rows: <OwnRowList ctx={ctx} leaves={pinned} />, count: pinned.length } : null}
            t={s.t}
            scrollRef={scrollRef}
            // Every chat, private and in projects: a chat filed in a project
            // wears its project chip (ConvRow), it is not hidden.
            convs={sidebarConversations({ ...p, activeProject: null })}
            actions={conversationActions(p, chatSurfaceActive(p))}
            agents={p.agents}
            loading={p.chatsLoading}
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

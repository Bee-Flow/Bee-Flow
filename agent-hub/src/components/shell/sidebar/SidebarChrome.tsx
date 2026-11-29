// The fixed pieces of the sidebar around its places (proposal 4.1): the logo
// bar with the bell and the collapse control, the "New chat" button and the
// Search field. Open and collapsed (the 56 px rail) render the same controls;
// the rail shows them as icons with a tooltip.
import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen, PenLine, Search } from 'lucide-react';
import beeFlowIcon from '@/assets/BeeFlow-logo-Icon-2026.svg';
import beeFlowLogo from '@/assets/bee-flow-logo.svg';
import NotificationCenterJs from '../NotificationCenter';
import RailTooltip from './RailTooltip';

type Translate = (key: string, fallback?: string) => string;

const NotificationCenter = NotificationCenterJs;

const RAIL_BUTTON = 'group relative grid place-items-center w-10 h-10 rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';
const ICON_BUTTON = 'grid place-items-center w-9 h-9 rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';

/**
 * White-label override: in self-hosted deploys the org's uploaded logo
 * replaces the Bee Flow logo (with a "Powered by Bee Flow" line below it).
 */
export interface OrgBrand { logoUrl: string; altText: string }

/**
 * The logo bar: the logo, the bell (with its count) and the collapse control.
 * Collapsed, the expand control sits where the collapse control was, and the
 * bell stays reachable: mentions and approvals arrive there.
 */
export function SidebarTopBar({ t, isOpen, isMobile, brand, toggleSidebar, workspace = null }: {
    t: Translate;
    isOpen: boolean;
    isMobile?: boolean;
    brand: OrgBrand | null;
    toggleSidebar?: (() => void) | null;
    /** The Chats/Studio switch (sidebar/WorkspaceSwitch), for someone who has Studio. */
    workspace?: ((vertical: boolean) => ReactNode) | null;
}) {
    if (!isOpen) {
        return (
            <div className="flex flex-col items-center gap-1 px-2 pt-3 pb-1 flex-shrink-0">
                {brand
                    ? <img src={brand.logoUrl} alt={brand.altText} className="w-8 h-8 rounded-[var(--ui-radius-sm)] object-contain" />
                    : <img src={beeFlowIcon} alt={t('app.shell_logo_alt', 'Bee Flow')} className="w-8 h-8 rounded-[var(--ui-radius-sm)] object-contain" />}
                <button
                    type="button"
                    onClick={toggleSidebar || undefined}
                    className={RAIL_BUTTON}
                    aria-label={t('trust_ui.sidebar.expand', 'Expand the sidebar')}
                    aria-expanded={false}
                    data-testid="expand-sidebar-control"
                >
                    <PanelLeftOpen className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={t('trust_ui.sidebar.expand', 'Expand the sidebar')} />
                </button>
                {workspace?.(true)}
                <NotificationCenter variant="icon" />
            </div>
        );
    }
    return (
        <>
            {/* The collapse button left of the logo; on the right the Chats/Studio switch, then the bell, in the same
                order as on the Studio rail. */}
            <div className="flex items-center gap-1 px-2 pt-3 pb-2 flex-shrink-0">
                <button
                    type="button"
                    onClick={toggleSidebar || undefined}
                    className={ICON_BUTTON}
                    aria-label={isMobile ? t('shell.close_menu', 'Close the menu') : t('shell.collapse', 'Collapse the sidebar')}
                    title={isMobile ? t('shell.close_menu', 'Close the menu') : t('shell.collapse', 'Collapse the sidebar')}
                    aria-expanded={!isMobile ? true : undefined}
                    data-testid="toggle-sidebar"
                >
                    <PanelLeftClose className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                </button>
                {brand
                    ? <div className="w-11 h-11 rounded-[var(--ui-radius-md)] overflow-hidden flex items-center justify-center bg-[var(--ui-bg-surface)]">
                        <img src={brand.logoUrl} alt={brand.altText} className="w-full h-full object-contain" />
                    </div>
                    : <img src={beeFlowLogo} alt={t('app.shell_logo_alt', 'Bee Flow')} className="w-11 h-11 object-contain" />}
                <div className="ml-auto flex items-center gap-1">
                    {workspace?.(false)}
                    <NotificationCenter variant="icon" />
                </div>
            </div>
            {/* "Powered by Bee Flow" — directly under the org logo in
                self-hosted (white-label) mode. */}
            {brand && (
                <div className="flex-shrink-0 px-3 -mt-1 mb-1 text-[length:var(--ui-text-xs)] text-left text-[var(--ui-text-subtle)]">
                    <a href="https://beeflow.nl" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--ui-text-muted)] transition-colors">
                        {t('sidebar.powered_by', 'Powered by Bee Flow')}
                    </a>
                </div>
            )}
        </>
    );
}

/** The platform's shortcut for the one search: ⌘K on a Mac, Ctrl K elsewhere. */
export function searchShortcut(): string {
    const platform = typeof navigator === 'undefined' ? '' : navigator.platform || '';
    return /mac|iphone|ipad/i.test(platform) ? '⌘K' : 'Ctrl K';
}

/**
 * "New chat" (a button: it opens the home with an empty composer and is never
 * the selected row) and the Search field (it opens the one search, as Ctrl+K
 * does anywhere). Collapsed, both are icons with a tooltip.
 */
export function SidebarActions({ t, isOpen, onNewChat, onOpenSearch }: {
    t: Translate;
    isOpen: boolean;
    onNewChat?: (() => void) | null;
    onOpenSearch?: (() => void) | null;
}) {
    const newChat = t('shell.new_chat', 'New chat');
    const search = t('shell.search', 'Search');
    const shortcut = searchShortcut();
    if (!isOpen) {
        return (
            <div className="flex flex-col items-center gap-1 px-2 pb-2 flex-shrink-0 border-b border-[var(--ui-border)]">
                <button type="button" onClick={onNewChat || undefined} className={RAIL_BUTTON} aria-label={newChat} data-testid="sidebar-new-chat" data-tour="nav-new-chat">
                    <PenLine className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={newChat} />
                </button>
                <button type="button" onClick={onOpenSearch || undefined} className={RAIL_BUTTON} aria-label={`${search} (${shortcut})`} aria-haspopup="dialog" data-testid="sidebar-search" data-tour="nav-search">
                    <Search className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={`${search} (${shortcut})`} />
                </button>
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-2 px-2 pb-2 flex-shrink-0">
            <button
                type="button"
                onClick={onNewChat || undefined}
                className="flex items-center gap-2 h-8 px-2.5 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]"
                data-testid="sidebar-new-chat"
                data-tour="nav-new-chat"
            >
                <PenLine className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                {newChat}
            </button>
            {/* Looks like a field, is a button: it opens the one search
                (chats, meetings, documents, projects, tasks, agents). */}
            <button
                type="button"
                onClick={onOpenSearch || undefined}
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                className="flex items-center gap-2 h-8 px-2.5 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)] hover:border-[var(--ui-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]"
                data-testid="sidebar-search"
                data-tour="nav-search"
            >
                <Search className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span className="flex-1 text-left">{search}</span>
                <kbd className="px-1.5 py-0.5 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] font-sans text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] shadow-[inset_0_-1px_0_var(--ui-border-strong)]" data-testid="search-shortcut">{shortcut}</kbd>
            </button>
        </div>
    );
}

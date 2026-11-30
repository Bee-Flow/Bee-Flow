// The fixed pieces of the sidebar's panel around its places (proposal 4.1): the header (collapse, the side's name,
// the switch), and New chat and Search, two rows in the same shape as the places (GUI review 2026-11-30: no boxes).
import { PanelLeftClose, PenLine, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import RailTooltip from './RailTooltip';
import { ROW, ROW_IDLE } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;


const RAIL_BUTTON = 'group relative grid place-items-center w-10 h-10 rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';
const ICON_BUTTON = 'grid place-items-center w-9 h-9 rounded-[var(--ui-radius-md)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';

/**
 * White-label override: in self-hosted deploys the org's uploaded logo
 * replaces the Bee Flow logo (with a "Powered by Bee Flow" line below it).
 */
export interface OrgBrand { logoUrl: string; altText: string }

/**
 * The header of the menu (Tom, 2026-11-30, as in Claude): the collapse control at the far left, the name of the side
 * on screen (Chat, Apps, Studio; for someone with one side the product's), and at the right the switch between the
 * sides. In self-hosted white-label mode the "Powered by Bee Flow" line sits under it.
 */
export function PanelHeader({ t, title, sides, isMobile, brand, onCollapse }: {
    t: Translate;
    title: string;
    /** The switch between the sides (ShellRail's WorkspaceSwitch), for someone with more than one. */
    sides?: ReactNode;
    isMobile?: boolean;
    brand: OrgBrand | null;
    onCollapse?: (() => void) | null;
}) {
    return (
        <>
            <div className="flex h-14 flex-shrink-0 items-center gap-1.5 pl-2 pr-3">
                <CollapseControl t={t} isMobile={isMobile} onCollapse={onCollapse} />
                <h2 className="m-0 flex-1 min-w-0 truncate text-[length:var(--ui-text-lg)] font-semibold tracking-[-0.01em] text-[var(--ui-text)]" data-testid="sidebar-panel-title">{title}</h2>
                {sides}
            </div>
            {brand && (
                <div className="flex-shrink-0 px-4 -mt-2 mb-1 text-[length:var(--ui-text-xs)] text-left text-[var(--ui-text-subtle)]">
                    <a href="https://beeflow.nl" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--ui-text-muted)] transition-colors">
                        {t('sidebar.powered_by', 'Powered by Bee Flow')}
                    </a>
                </div>
            )}
        </>
    );
}

/** Shuts the menu (on a phone: closes the drawer). The first thing in the header of every menu, Studio's included. */
export function CollapseControl({ t, isMobile, onCollapse }: { t: Translate; isMobile?: boolean; onCollapse?: (() => void) | null }) {
    const label = isMobile ? t('shell.close_menu', 'Close the menu') : t('shell.collapse', 'Collapse the sidebar');
    return (
        <button
            type="button"
            onClick={onCollapse || undefined}
            className={ICON_BUTTON}
            aria-label={label}
            title={label}
            aria-expanded={!isMobile ? true : undefined}
            data-testid="toggle-sidebar"
        >
            <PanelLeftClose className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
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
            <div className="flex flex-col items-center gap-1 flex-shrink-0" data-testid="rail-actions">
                {onNewChat && (
                    <button type="button" onClick={onNewChat} className={RAIL_BUTTON} aria-label={newChat} data-testid="sidebar-new-chat" data-tour="nav-new-chat">
                        <PenLine className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                        <RailTooltip label={newChat} />
                    </button>
                )}
                <button type="button" onClick={onOpenSearch || undefined} className={RAIL_BUTTON} aria-label={`${search} (${shortcut})`} aria-haspopup="dialog" data-testid="sidebar-search" data-tour="nav-search">
                    <Search className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={`${search} (${shortcut})`} />
                </button>
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-0.5 px-2 pb-1 flex-shrink-0">
            {onNewChat && (
                <button type="button" onClick={onNewChat} className={`group ${ROW} ${ROW_IDLE}`} data-testid="sidebar-new-chat" data-tour="nav-new-chat">
                    <PenLine className="size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-[length:var(--ui-text-md)] text-[var(--ui-text)]">{newChat}</span>
                </button>
            )}
            {/* It opens the one search (chats, meetings, documents, projects, tasks, agents), as Ctrl+K does. */}
            <button
                type="button"
                onClick={onOpenSearch || undefined}
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                className={`group ${ROW} ${ROW_IDLE}`}
                data-testid="sidebar-search"
                data-tour="nav-search"
            >
                <Search className="size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-[length:var(--ui-text-md)] text-[var(--ui-text)]">{search}</span>
                <kbd className="font-sans text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]" data-testid="search-shortcut">{shortcut}</kbd>
            </button>
        </div>
    );
}

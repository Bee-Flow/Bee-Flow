// The fixed pieces of the sidebar's panel around its places (proposal 4.1): the header (collapse, then the product's
// name or the switch), and New chat and Search, two rows in the same shape as the places (GUI review 2026-11-30: no boxes).
import { PanelLeftClose, PenLine, Search } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useVueView } from '@/ui/useVueView';
import { actionButtons, type SidebarActionsProps } from './SidebarNavigation';

type Translate = (key: string, fallback?: string) => string;

const ICON_BUTTON = 'grid place-items-center w-9 h-9 rounded-[var(--ui-radius-md)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';

/** White-label override: in self-hosted deploys the org's uploaded logo replaces the Bee Flow logo. */
interface OrgBrand { logoUrl: string; altText: string }

/**
 * The header of the menu: the collapse control at the far left, then the product's name (or the organisation's own).
 * For someone who builds the switch between Chat and Studio stands in its place: the lit half says where you are.
 */
export function PanelHeader({ t, title, sides, isMobile, onCollapse }: {
    t: Translate;
    title: string;
    /** The switch (ShellRail's WorkspaceSwitch), for someone with more than one side; null for everyone else. */
    sides?: ReactNode;
    isMobile?: boolean;
    onCollapse?: (() => void) | null;
}) {
    const name = sides ? 'sr-only' : 'm-0 flex-1 min-w-0 truncate text-[length:var(--ui-text-lg)] font-semibold tracking-[-0.01em] text-[var(--ui-text)]';
    return (
        <div className={`relative flex h-14 flex-shrink-0 items-center gap-1.5 pr-3 ${onCollapse ? 'pl-2' : 'pl-4'}`}>
            {onCollapse && <CollapseControl t={t} isMobile={isMobile} onCollapse={onCollapse} />}
            <h2 className={name} data-testid="sidebar-panel-title">{title}</h2>
            {sides}
        </div>
    );
}

/** Shuts the menu (on a phone: closes the drawer). The first thing in the header of every menu. */
function CollapseControl({ t, isMobile, onCollapse }: { t: Translate; isMobile?: boolean; onCollapse?: (() => void) | null }) {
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
export function SidebarActions(props: SidebarActionsProps) {
    const prefix = useId() + '-';
    const host = useVueView(() => actionButtons(props, prefix, searchShortcut()));
    return (
        <>
            <svg width="0" height="0" className="absolute" aria-hidden="true">
                <defs>
                    {props.onNewChat && <PenLine id={prefix + 'new-chat'} strokeWidth={1.75} />}
                    <Search id={prefix + 'search'} strokeWidth={1.75} />
                </defs>
            </svg>
            <div ref={host} data-testid={props.isOpen ? undefined : 'rail-actions'}
                className={props.isOpen ? 'flex flex-col gap-0.5 px-2 pb-1 flex-shrink-0' : 'flex flex-col items-center gap-1 flex-shrink-0'} />
        </>
    );
}

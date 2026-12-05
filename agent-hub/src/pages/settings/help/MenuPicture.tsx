// A picture of a menu for Help: not a screenshot, but the menu's own components drawn with this person's places,
// labels, icons and theme, and the row to click marked. When the menu changes, the picture changes with it.
import { MousePointer2 } from 'lucide-react';
import { createRef, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MorePanelBody } from '@/components/shell/sidebar/MorePanel';
import MoreMenu from '@/components/shell/sidebar/MorePanel';
import NavRow from '@/components/shell/sidebar/NavRow';
import { workspaceLabel, WorkspaceSwitch, type Workspace } from '@/components/shell/sidebar/ShellRail';
import { SidebarActions } from '@/components/shell/sidebar/SidebarChrome';
import SidebarFooter from '@/components/shell/sidebar/SidebarFooter';
import { buildPlaces } from '@/components/shell/sidebar/sidebarNav';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { NavItem } from '../shell/SettingsNav';
import { NAV_ITEMS } from '../settingsNavItems';
import type { Spot } from './helpTopics';
import type { HelpAccess } from './useHelpAccess';

const noop = () => {};

/** The element a spot points at, by the test id the menu gives it. */
export function spotTarget(spot: Spot): string {
    switch (spot.menu) {
        case 'sidebar':
            if (spot.row === 'new-chat') return 'sidebar-new-chat';
            if (spot.row === 'search') return 'sidebar-search';
            if (spot.row === 'studio' || spot.row === 'admin') return `workspace-switch-${spot.row}`;
            return `nav-${spot.row}`;
        case 'more':
            return spot.row === 'settings' ? 'more-settings' : spot.row === 'all' ? 'more-all' : `more-${spot.row}`;
        case 'account':
            return spot.row === 'look' ? 'profile-menu-look' : `profile-menu-${spot.row}`;
        case 'settings':
            return `settings-nav-${spot.id}`;
    }
}

function sidebarLabel(t: TranslateFn, row: Extract<Spot, { menu: 'sidebar' }>['row'], access: HelpAccess): string {
    if (row === 'new-chat') return t('shell.new_chat', 'New chat');
    if (row === 'search') return t('shell.search', 'Search');
    if (row === 'more') return t('more_menu.title', 'More');
    if (row === 'studio' || row === 'admin') return workspaceLabel(t, row);
    return sidebarRows(t, access).find((item) => item.key === row)?.label ?? row;
}

function moreLabel(t: TranslateFn, row: Extract<Spot, { menu: 'more' }>['row'], access: HelpAccess): string {
    if (row === 'settings') return t('sidebar.settings', 'Settings');
    if (row === 'all') return t('more_menu.all', 'Show everything');
    return access.more.find((p) => p.id === row)?.label ?? row;
}

function accountLabel(t: TranslateFn, row: Extract<Spot, { menu: 'account' }>['row']): string {
    if (row === 'admin') return t('sidebar.admin_dashboard', 'Admin dashboard');
    if (row === 'look') return t('settings.appearance.title', 'Appearance');
    return t('sidebar.settings', 'Settings');
}

/** The name of what to click, from the same keys the menu reads. */
export function spotLabel(t: TranslateFn, spot: Spot, access: HelpAccess): string {
    switch (spot.menu) {
        case 'sidebar': return sidebarLabel(t, spot.row, access);
        case 'more': return moreLabel(t, spot.row, access);
        case 'account': return accountLabel(t, spot.row);
        case 'settings': {
            const row = NAV_ITEMS.find((item) => item.id === spot.id);
            return row ? t(row.labelKey) : spot.id;
        }
    }
}

/** What to do with it, in a sentence that says where it is. */
export function spotCaption(t: TranslateFn, spot: Spot, access: HelpAccess): string {
    const name = spotLabel(t, spot, access);
    switch (spot.menu) {
        case 'sidebar':
            if (spot.row === 'studio' || spot.row === 'admin') return t('help_member.click_switch', 'At the top of the menu, click {name}.', { name });
            return t('help_member.click_menu', 'In the menu, click {name}.', { name });
        case 'more':
            // A phone has no room beside the menu: More opens its own page there.
            return access.isMobile
                ? t('help_member.click_more_page', 'On the page that opens, click {name}.', { name })
                : t('help_member.click_more', 'In the panel that opens, click {name}.', { name });
        case 'account':
            if (spot.row === 'look') {
                return t('help_member.click_account_look', 'Click your name at the bottom of the menu, then {light}, {dark} or {system}.', {
                    light: t('ui_kit.appearance.light', 'Light'), dark: t('ui_kit.appearance.dark', 'Dark'), system: t('ui_kit.appearance.system', 'System'),
                });
            }
            return t('help_member.click_account', 'Click your name at the bottom of the menu, then {name}.', { name });
        case 'settings':
            return t('help_member.click_settings', 'In Settings, click {name}.', { name });
    }
}

function sidebarRows(t: TranslateFn, access: HelpAccess) {
    return buildPlaces({
        t, onNavigate: noop, selected: null, onOpenAgents: noop, coworkWaiting: 0,
        showProjects: access.projects, showMeetings: access.meetings,
    });
}

function sides(access: HelpAccess): Array<{ key: Workspace; onSelect: () => void }> {
    return [
        { key: 'chats', onSelect: noop },
        ...(access.studio ? [{ key: 'studio' as const, onSelect: noop }] : []),
        ...(access.admin ? [{ key: 'admin' as const, onSelect: noop }] : []),
    ];
}

/** The open menu as far as its places: the switch (for someone with more than one side), New chat, Search, the places, More. */
function SidebarPicture({ t, access }: { t: TranslateFn; access: HelpAccess }) {
    const switchSides = sides(access);
    return (
        <div className="w-[248px] py-2">
            {switchSides.length > 1 && (
                <div className="flex h-12 items-center px-3"><WorkspaceSwitch t={t} value="chats" sides={switchSides} layout="header" /></div>
            )}
            <SidebarActions t={t} isOpen onNewChat={noop} onOpenSearch={noop} />
            <div className="flex flex-col gap-0.5 px-2 pt-3">
                {sidebarRows(t, access).map((item) => (
                    <NavRow key={item.key} item={item} isOpen isMobile={false} flyout={null} openFlyout={noop} hoverFlyout={noop}
                        closeFlyout={noop} scheduleFlyoutClose={noop} renderFlyoutRow={() => null} />
                ))}
                {access.more.length > 0 && (
                    <MoreMenu t={t} places={access.more} pins={[]} onTogglePin={noop} onNavigate={noop} lit={false} active={null} isOpen isMobile={false} />
                )}
            </div>
        </div>
    );
}

/** The panel More opens. */
function MorePicture({ t, access }: { t: TranslateFn; access: HelpAccess }) {
    return (
        <div className="flex w-80 flex-col">
            <MorePanelBody t={t} places={access.more} pins={[]} active={null} onTogglePin={noop} open={noop} />
        </div>
    );
}

/** The account row at the foot of the menu with its menu open above it. */
function AccountPicture({ t, access }: { t: TranslateFn; access: HelpAccess }) {
    const [ref] = useState(() => createRef<HTMLDivElement>());
    return (
        <div className="relative flex h-[300px] w-[248px] flex-col justify-end">
            <SidebarFooter isOpen isMobile={access.isMobile} user={access.user} t={t} profileRef={ref} showProfileMenu
                setShowProfileMenu={noop} _simpleMode={!!access.user?.simpleMode} onNavigate={noop} />
        </div>
    );
}

/** The sections of Settings. */
function SettingsPicture({ t }: { t: TranslateFn }) {
    return (
        <div className="w-[220px] space-y-px p-2">
            {NAV_ITEMS.map((item) => <NavItem key={item.id} {...item} label={t(item.labelKey)} isActive={false} onClick={noop} />)}
        </div>
    );
}

function pictureOf(spot: Spot, t: TranslateFn, access: HelpAccess): ReactNode {
    switch (spot.menu) {
        case 'sidebar': return <SidebarPicture t={t} access={access} />;
        case 'more': return <MorePicture t={t} access={access} />;
        case 'account': return <AccountPicture t={t} access={access} />;
        case 'settings': return <SettingsPicture t={t} />;
    }
}

/**
 * Marks the row to click (an outline, and the pointer put beside it) and takes the tour anchors out of the copy: the
 * welcome tour must find the real menu, never this picture of it.
 */
function useMark(frame: React.RefObject<HTMLDivElement | null>, target: string) {
    useLayoutEffect(() => {
        const root = frame.current;
        if (!root) return undefined;
        root.querySelectorAll('[data-tour]').forEach((el) => el.removeAttribute('data-tour'));
        const place = () => {
            root.querySelectorAll('[data-help-target]').forEach((el) => el.removeAttribute('data-help-target'));
            const el = root.querySelector<HTMLElement>(`[data-testid="${target}"]`);
            const mark = root.querySelector<SVGSVGElement>('[data-help-pointer]');
            if (!mark) return;
            if (!el) { mark.setAttribute('visibility', 'hidden'); return; }
            el.setAttribute('data-help-target', '');
            const box = el.getBoundingClientRect();
            const outer = root.getBoundingClientRect();
            mark.style.top = `${Math.round(box.top - outer.top + box.height / 2 - 4)}px`;
            mark.style.left = `${Math.round(box.right - outer.left - 30)}px`;
            mark.removeAttribute('visibility');
        };
        place();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(place);
        watch.observe(root);
        return () => watch.disconnect();
    }, [frame, target]);
}

/** One step through the menus: its number, what to click, and the picture of that menu with the row marked. */
export default function MenuPicture({ spot, access, step }: { spot: Spot; access: HelpAccess; step: number }) {
    const { t } = useTranslation();
    const frame = useRef<HTMLDivElement>(null);
    const target = spotTarget(spot);
    useMark(frame, target);
    return (
        <figure className="m-0 flex min-w-0 flex-col gap-2" data-testid="help-picture" data-spot={target}>
            <figcaption className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)]">{step}</span>
                <span>{spotCaption(t, spot, access)}</span>
            </figcaption>
            <div
                ref={frame}
                inert
                aria-hidden="true"
                className="relative w-fit max-w-full select-none overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-app)] [&_[data-help-target]]:outline-2 [&_[data-help-target]]:outline-offset-[-2px] [&_[data-help-target]]:outline-[var(--ui-accent)]"
                data-testid="help-picture-frame"
            >
                {pictureOf(spot, t, access)}
                <MousePointer2
                    data-help-pointer=""
                    visibility="hidden"
                    className="pointer-events-none absolute size-5 fill-[var(--ui-text)] text-[var(--ui-bg-app)] drop-shadow"
                    strokeWidth={1.5}
                    aria-hidden="true"
                />
            </div>
        </figure>
    );
}

import { ChevronsUpDown, LifeBuoy, LogOut, Monitor, Moon, Settings, Shield, Sun } from 'lucide-react';
import React from 'react';
import { PAGE_ROUTES } from '@/authedApp/appRoutes';
import type { ActivePlace } from '@/authedApp/morePlaces';
import { settingsPathForTab } from '@/authedApp/settingsRoutes';
import { useAdminTabAccess } from '@/components/admin/dashboard/useAdminTabAccess';
import { useTheme } from '@/components/appearance/ThemeContext';
import { API_BASE } from '@/utils/helpers';
import { useReturnFocus } from '@/ui/useReturnFocus';
import NavLink from '../NavLink';

/* ── Account: the avatar row and the menu it opens (GUI review 2026-11-30). The menu starts with who is
   signed in, then Settings and Help, how Bee Flow looks (Light, Dark, System), the admin dashboard for who may
   open it, and Sign out in ordinary ink. The menu state and the outside-click ref stay in Sidebar and
   arrive here as props.
   The trigger is a disclosure (aria-expanded + aria-controls), not a menu button: the popup holds links
   and buttons, with no arrow-key menu behind it, and aria-haspopup="menu" promised one.
   Studio is not here: the switch in the header opens it (sidebar/ShellRail). ── */
const PROFILE_MENU_ID = 'sidebar-profile-menu';

type Translate = (key: string, fallback?: string) => string;

/** The signed-in user, as far as the account footer reads them. */
interface FooterUser {
    id?: string;
    username?: string;
    displayName?: string;
    avatar?: string | null;
    avatarType?: string | null;
    isAdmin?: boolean | null;
    role?: string | null;
    orgRole?: string | null;
    permissions?: string[] | null;
    allowedAgentTypes?: string[];
    organization?: { name?: string } | null;
}

interface SidebarFooterProps {
    /** In the open panel (a row with the name); false on the icon rail (the avatar alone). */
    isOpen: boolean;
    isMobile?: boolean;
    user?: FooterUser | null;
    t: Translate;
    profileRef: React.RefObject<HTMLDivElement | null>;
    showProfileMenu: boolean;
    setShowProfileMenu: React.Dispatch<React.SetStateAction<boolean>>;
    _simpleMode?: boolean;
    currentPage?: string;
    showSettings?: boolean;
    /** The place on screen around More: the Learning Center is More's; Help is the account's. */
    activeMore?: ActivePlace | null;
    onNavigate: (page: string) => void;
    onLogout?: React.MouseEventHandler<HTMLButtonElement>;
    /** Beside the account row in the open panel: the bell. */
    trailing?: React.ReactNode;
}

const MENU_ROW = 'w-full flex items-center gap-2.5 px-2.5 h-9 rounded-[var(--ui-radius-md)] text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] transition-colors duration-[var(--ui-motion-fast)] [text-decoration:none]! focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
const MENU_ICON = 'size-4 shrink-0 text-[var(--ui-text-muted)]';

const nameOf = (user?: FooterUser | null): string => user?.displayName || user?.username || user?.id || 'User';

/** Up to two initials of the name: "Sanne de Vries" is SV, "jan" is J. */
function initialsOf(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
    return letters.map((w) => w[0]).join('').toUpperCase();
}

function Avatar({ user, size }: { user?: FooterUser | null; size: string }) {
    if (user?.avatarType === 'emoji' && user?.avatar) {
        return <span className={`${size} grid shrink-0 place-items-center rounded-full bg-[var(--ui-bg-subtle)] text-base`}>{user.avatar}</span>;
    }
    if ((user?.avatarType === 'image' || user?.avatarType === 'url') && user?.avatar) {
        return <img src={user.avatar.startsWith('/') ? `${API_BASE}${user.avatar}` : user.avatar} alt="" className={`${size} shrink-0 rounded-full object-cover`} />;
    }
    return (
        <span aria-hidden="true" className={`${size} grid shrink-0 place-items-center rounded-full bg-[var(--ui-accent-soft)] text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-accent-ink)]`}>
            {initialsOf(nameOf(user))}
        </span>
    );
}

/** Light, Dark or System, right in the menu; absent where the organisation fixed the look. */
function LookSwitch({ t }: { t: Translate }) {
    const theme = useTheme();
    if (theme.allowUserOverride === false) return null;
    const options = [
        { id: 'light', label: t('ui_kit.appearance.light', 'Light'), Icon: Sun },
        { id: 'dark', label: t('ui_kit.appearance.dark', 'Dark'), Icon: Moon },
        { id: 'system', label: t('ui_kit.appearance.system', 'System'), Icon: Monitor },
    ] as const;
    return (
        <div role="group" aria-label={t('settings.appearance.title', 'Appearance')} className="mx-1 my-1 flex gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5" data-testid="profile-menu-look">
            {options.map(({ id, label, Icon }) => {
                const on = theme.preset === id;
                return (
                    <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        // A failed save leaves the look as it was; Settings says why.
                        onClick={() => { void theme.setUserOverride({ preset: id }).catch(() => {}); }}
                        className={`flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[var(--ui-radius-sm)] text-[length:var(--ui-text-xs)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${on ? 'bg-[var(--ui-bg-surface)] font-medium text-[var(--ui-text)] shadow-[0_1px_2px_rgba(0,0,0,.12)]' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'}`}
                        data-testid={`profile-menu-look-${id}`}
                    >
                        <Icon className="size-3.5" aria-hidden="true" />
                        {label}
                    </button>
                );
            })}
        </div>
    );
}

const SidebarFooter = ({
    isOpen, isMobile, user, t,
    profileRef, showProfileMenu, setShowProfileMenu,
    _simpleMode, currentPage, showSettings, activeMore = null,
    onNavigate, onLogout, trailing,
}: SidebarFooterProps) => {
    // The dashboard link: for whoever can open at least one dashboard tab (an
    // organisation admin, a DPO, an ISMS auditor, a user manager), by the gates
    // the dashboard itself applies.
    const { canOpenDashboard } = useAdminTabAccess(user);
    // Escape inside the menu gives the focus back to the account button, not to <body>.
    useReturnFocus(showProfileMenu);
    const name = nameOf(user);
    // Settings and Help live behind the account: there the account is where you are, no place is.
    const onSettings = !!showSettings && activeMore === null;
    const onAccount = onSettings || activeMore === 'help';
    const lit = showProfileMenu || onAccount;
    const toggle = () => setShowProfileMenu((v: boolean) => !v);
    const rowClass = isOpen
        ? `flex min-w-0 flex-1 items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2 h-11 ${lit ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]'}`
        : `grid size-10 place-items-center rounded-full ${lit ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]'}`;
    return (
            <div className={`relative mt-auto flex flex-shrink-0 ${isOpen ? 'items-center gap-1 p-2' : 'flex-col items-center'}`} data-testid="sidebar-footer">
                {/* Not positioned itself: the menu below hangs from the whole footer, at its full width. */}
                <div ref={profileRef} className={isOpen ? 'flex min-w-0 flex-1' : undefined}>
                    <div
                        onClick={toggle}
                        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggle();
                            }
                        }}
                        className={`cursor-pointer transition-colors duration-[var(--ui-motion-fast)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${rowClass}`}
                        role="button"
                        tabIndex={0}
                        aria-label={t('sidebar.open_profile_menu', 'Open profile menu')}
                        aria-expanded={showProfileMenu}
                        aria-controls={showProfileMenu ? PROFILE_MENU_ID : undefined}
                        data-selected={onAccount ? 'true' : undefined}
                        data-testid="sidebar-profile"
                        data-tour="account"
                    >
                        <Avatar user={user} size="size-8" />
                        {isOpen && (
                            <>
                                <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
                                    <span className="truncate text-[length:var(--ui-text-md)] font-medium text-[var(--ui-text)]">{name}</span>
                                    {user?.organization?.name && <span className="truncate text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{user.organization.name}</span>}
                                </span>
                                <ChevronsUpDown className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                            </>
                        )}
                    </div>

                    {showProfileMenu && (
                        <div
                            id={PROFILE_MENU_ID}
                            className={`absolute z-50 overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)] ${isOpen ? 'bottom-full left-2 right-2 mb-1' : 'bottom-0 left-full ml-2 w-64'} [animation:sidebarMenuIn_var(--ui-motion-base)_var(--ui-ease)]`}
                            data-testid="profile-menu"
                            data-surface="opaque"
                        >
                            {/* Who is signed in. */}
                            <div className="flex items-center gap-2.5 px-3.5 pb-2 pt-3" data-testid="profile-menu-who">
                                <Avatar user={user} size="size-9" />
                                <span className="flex min-w-0 flex-col leading-tight">
                                    <span className="truncate text-[length:var(--ui-text-md)] font-medium text-[var(--ui-text)]" data-testid="profile-menu-name">{name}</span>
                                    {user?.username && user.username !== name && <span className="truncate text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{user.username}</span>}
                                </span>
                            </div>
                            <div className="p-1.5">
                                {/* Settings is an allowed mobile page (user settings only —
                                    trimmed inside AdvancedSettings), so show it on phones too.
                                    The admin dashboard below stays desktop-only. */}
                                <NavLink
                                    href={PAGE_ROUTES.settings}
                                    onClick={() => setShowProfileMenu(false)}
                                    onNavigate={() => { setShowProfileMenu(false); onNavigate('settings'); }}
                                    className={`${MENU_ROW} ${onSettings ? 'bg-[var(--ui-bg-selected)] font-medium' : 'hover:bg-[var(--ui-bg-hover)]'}`}
                                    data-testid="profile-menu-settings"
                                >
                                    <Settings className={MENU_ICON} strokeWidth={1.75} />
                                    <span>{t('sidebar.settings')}</span>
                                </NavLink>
                                <NavLink
                                    href={settingsPathForTab('help_support')}
                                    onClick={() => setShowProfileMenu(false)}
                                    onNavigate={() => { setShowProfileMenu(false); onNavigate('settings/help_support'); }}
                                    className={`${MENU_ROW} ${activeMore === 'help' ? 'bg-[var(--ui-bg-selected)] font-medium' : 'hover:bg-[var(--ui-bg-hover)]'}`}
                                    data-testid="profile-menu-help"
                                >
                                    <LifeBuoy className={MENU_ICON} strokeWidth={1.75} />
                                    <span>{t('member_settings.help_title', 'Help')}</span>
                                </NavLink>
                                {!_simpleMode && !isMobile && canOpenDashboard && (
                                    <NavLink
                                        href={PAGE_ROUTES.admin}
                                        onClick={() => setShowProfileMenu(false)}
                                        onNavigate={() => { setShowProfileMenu(false); onNavigate('admin'); }}
                                        className={`${MENU_ROW} ${currentPage === 'admin' ? 'bg-[var(--ui-bg-selected)] font-medium' : 'hover:bg-[var(--ui-bg-hover)]'}`}
                                        data-testid="profile-menu-admin"
                                    >
                                        <Shield className={MENU_ICON} strokeWidth={1.75} />
                                        <span>{t('sidebar.admin_dashboard')}</span>
                                    </NavLink>
                                )}
                                <LookSwitch t={t} />
                            </div>

                            <div className="border-t border-[var(--ui-border)] p-1.5">
                                <button
                                    type="button"
                                    onClick={onLogout}
                                    className={`${MENU_ROW} hover:bg-[var(--ui-bg-hover)]`}
                                    data-testid="sidebar-signout"
                                >
                                    <LogOut className={MENU_ICON} strokeWidth={1.75} />
                                    <span>{t('sidebar.sign_out')}</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
                {isOpen && trailing}
            </div>
    );
};

export default SidebarFooter;

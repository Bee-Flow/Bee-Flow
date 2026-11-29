import { ChevronDown, Flag, LayoutGrid, LifeBuoy, LogOut, Settings, Shield, User } from 'lucide-react';
import React, { useState } from 'react';
import { PAGE_ROUTES } from '@/authedApp/appRoutes';
import { useAdminTabAccess } from '@/components/admin/dashboard/useAdminTabAccess';
import { API_BASE } from '@/utils/helpers';
import ReportProblemDialog from '@/components/feedback/ReportProblemDialog';
import { useReturnFocus } from '@/ui/useReturnFocus';
import NavLink from '../NavLink';
import { ACCENT_BAR, ICON_ACTIVE, ICON_IDLE, TEXT_ACTIVE, TEXT_IDLE } from './sidebarTokens';
import type { StudioEntry } from './sidebarNav';

/* ── Account footer: avatar row plus the profile menu (admin dashboard,
   settings, sign out). Moved verbatim out of Sidebar's JSX; the menu state and
   the outside-click ref stay in Sidebar and arrive here as props.
   The trigger is a disclosure (aria-expanded + aria-controls), not a menu
   button: the popup holds two links and a button, with no arrow-key menu
   behind it, and aria-haspopup="menu" promised one.
   `studio` is the builder's Studio line (sidebarNav.buildStudioEntry), under
   the Admin Dashboard: Studio has no button of its own (Tom, 2026-11-29). ── */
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
}

interface SidebarFooterProps {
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
    onNavigate: (page: string) => void;
    onLogout?: React.MouseEventHandler<HTMLButtonElement>;
    /** The Studio line, for someone who builds; nothing for everyone else. */
    studio?: StudioEntry | null;
}

const SidebarFooter = ({
    isOpen, isMobile, user, t,
    profileRef, showProfileMenu, setShowProfileMenu,
    _simpleMode, currentPage, showSettings,
    onNavigate, onLogout, studio = null,
}: SidebarFooterProps) => {
    // The dashboard link: for whoever can open at least one dashboard tab (an
    // organisation admin, a DPO, an ISMS auditor, a user manager), by the gates
    // the dashboard itself applies.
    const { canOpenDashboard } = useAdminTabAccess(user);
    // "Report a problem" to the organisation's own administrators (components/feedback).
    const [reporting, setReporting] = useState(false);
    // Escape inside the menu gives the focus back to the account button, not to <body>.
    useReturnFocus(showProfileMenu);
    return (
            <div className={`flex-shrink-0 mt-auto relative flex border-t border-[var(--border-subtle)] ${isOpen ? 'items-center' : 'flex-col items-center'}`} data-testid="sidebar-footer">
                {/* Not positioned itself: the menu below hangs from the whole footer, at its full width. Studio lives in
                    this menu, so the tour's Studio step points here. */}
                <div ref={profileRef} className={isOpen ? 'flex-1 min-w-0' : undefined} data-tour={studio ? 'nav-studio' : undefined}>
                    <div
                        onClick={() => setShowProfileMenu((v: boolean) => !v)}
                        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setShowProfileMenu((v: boolean) => !v);
                            }
                        }}
                        className={`flex items-center transition-colors cursor-pointer ${isOpen ? 'w-full gap-2.5 px-4 h-14 ' + (showProfileMenu || showSettings ? 'bg-[var(--bg-tertiary)]' : 'hover:bg-[var(--bg-tertiary)]') : 'w-10 h-10 my-3 rounded-full justify-center hover:bg-[var(--bg-tertiary)]'}`}
                        role="button"
                        tabIndex={0}
                        aria-label={t('sidebar.open_profile_menu', 'Open profile menu')}
                        aria-expanded={showProfileMenu}
                        aria-controls={showProfileMenu ? PROFILE_MENU_ID : undefined}
                        // Settings lives behind the account: on Settings the account is where you are, no place is.
                        data-selected={showSettings ? 'true' : undefined}
                        data-testid="sidebar-profile"
                        data-tour="account"
                    >
                        {user?.avatarType === 'emoji' && user?.avatar ? (
                            <div className={`rounded-full flex items-center justify-center flex-shrink-0 bg-[var(--bg-tertiary)] ${isOpen ? 'w-8 h-8 text-base' : 'w-10 h-10 text-xl'}`}>
                                {user.avatar}
                            </div>
                        ) : (user?.avatarType === 'image' || user?.avatarType === 'url') && user?.avatar ? (
                            <img src={user.avatar.startsWith('/') ? `${API_BASE}${user.avatar}` : user.avatar} alt="" className={`rounded-full object-cover flex-shrink-0 ${isOpen ? 'w-8 h-8' : 'w-10 h-10'}`} />
                        ) : (
                            <div className={`rounded-full flex items-center justify-center flex-shrink-0 ${isOpen ? 'w-8 h-8' : 'w-10 h-10'} [background:linear-gradient(135deg,var(--accent-primary),var(--accent-primary-hover))]`}>
                                <User className={`${isOpen ? 'w-4 h-4' : 'w-5 h-5'} [color:var(--accent-primary-fg,#fff)]`} />
                            </div>
                        )}
                        {isOpen && (
                            <>
                                <div className="flex-1 min-w-0 text-left flex items-center gap-2">
                                    <span className="text-[13px] font-medium truncate text-[var(--text-primary)]">
                                        {user?.displayName || user?.username || user?.id || 'User'}
                                    </span>
                                </div>
                                <ChevronDown className={`w-4 h-4 flex-shrink-0 text-[var(--text-tertiary)] transition-transform duration-200 ${showProfileMenu ? 'rotate-180' : ''}`} />
                            </>
                        )}
                    </div>

                    {showProfileMenu && (
                        <div
                            id={PROFILE_MENU_ID}
                            className={`absolute rounded-2xl border overflow-hidden z-50 ${isOpen ? 'bottom-full left-3 right-3 -mb-px' : 'bottom-full left-14 -mb-px w-64'} [border-color:var(--border-default)] [box-shadow:var(--shadow-popover,0_20px_60px_rgba(15,23,42,0.18))] [animation:sidebarMenuIn_.18s_cubic-bezier(0.16,1,0.3,1)]`}
                            data-testid="profile-menu"
                            data-surface="opaque"
                        >
                            <div className="p-1.5">
                                {!_simpleMode && !isMobile && canOpenDashboard && (
                                    <NavLink
                                        href={PAGE_ROUTES.admin}
                                        onClick={() => setShowProfileMenu(false)}
                                        onNavigate={() => { setShowProfileMenu(false); onNavigate('admin'); }}
                                        className={`w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left relative ${currentPage === 'admin' ? 'bg-[var(--item-active-bg)]' : 'hover:bg-[var(--item-hover-bg)]'} [text-decoration:none]! [color:inherit]!`}
                                        data-testid="profile-menu-admin"
                                    >
                                        {currentPage === 'admin' && <div className={ACCENT_BAR} />}
                                        <Shield className={`w-4 h-4 ${currentPage === 'admin' ? ICON_ACTIVE : ICON_IDLE}`} strokeWidth={1.75} />
                                        <span className={`text-[13px] ${currentPage === 'admin' ? TEXT_ACTIVE : TEXT_IDLE}`}>{t('sidebar.admin_dashboard')}</span>
                                    </NavLink>
                                )}

                                {studio && (
                                    <NavLink
                                        href={PAGE_ROUTES.studio}
                                        onClick={() => setShowProfileMenu(false)}
                                        onNavigate={() => { setShowProfileMenu(false); studio.onOpen(); }}
                                        className={`w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left relative ${studio.active ? 'bg-[var(--item-active-bg)]' : 'hover:bg-[var(--item-hover-bg)]'} [text-decoration:none]! [color:inherit]!`}
                                        data-testid="profile-menu-studio"
                                    >
                                        {studio.active && <div className={ACCENT_BAR} />}
                                        <LayoutGrid className={`w-4 h-4 ${studio.active ? ICON_ACTIVE : ICON_IDLE}`} strokeWidth={1.75} />
                                        <span className={`text-[13px] ${studio.active ? TEXT_ACTIVE : TEXT_IDLE}`}>{t('studio.sidebar_link', 'Studio')}</span>
                                    </NavLink>
                                )}

                                {/* Settings is an allowed mobile page (user settings only —
                                    trimmed inside AdvancedSettings), so show it on phones too.
                                    Admin Dashboard above stays desktop-only. */}
                                <NavLink
                                    href={PAGE_ROUTES.settings}
                                    onClick={() => setShowProfileMenu(false)}
                                    onNavigate={() => { setShowProfileMenu(false); onNavigate('settings'); }}
                                    className={`w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left relative ${showSettings ? 'bg-[var(--item-active-bg)]' : 'hover:bg-[var(--item-hover-bg)]'} [text-decoration:none]! [color:inherit]!`}
                                    data-testid="profile-menu-settings"
                                >
                                    {showSettings && <div className={ACCENT_BAR} />}
                                    <Settings className={`w-4 h-4 ${showSettings ? ICON_ACTIVE : ICON_IDLE}`} strokeWidth={1.75} />
                                    <span className={`text-[13px] ${showSettings ? TEXT_ACTIVE : TEXT_IDLE}`}>{t('sidebar.settings')}</span>
                                </NavLink>

                                {/* Help: the Learning Center and who to ask — the
                                    Bee Flow support inbox on cloud, the organisation's
                                    own contact on a self-hosted install. */}
                                <NavLink
                                    href={`${PAGE_ROUTES.settings}/help_support`}
                                    onClick={() => setShowProfileMenu(false)}
                                    onNavigate={() => { setShowProfileMenu(false); onNavigate('settings/help_support'); }}
                                    className="w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left relative hover:bg-[var(--item-hover-bg)] [text-decoration:none]! [color:inherit]!"
                                    data-testid="profile-menu-help"
                                >
                                    <LifeBuoy className={`w-4 h-4 ${ICON_IDLE}`} strokeWidth={1.75} />
                                    <span className={`text-[13px] ${TEXT_IDLE}`}>{t('shell_nav.help', 'Help')}</span>
                                </NavLink>
                                <button
                                    type="button"
                                    onClick={() => { setShowProfileMenu(false); setReporting(true); }}
                                    className="w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left hover:bg-[var(--item-hover-bg)]"
                                    data-testid="profile-menu-report-problem"
                                >
                                    <Flag className={`w-4 h-4 ${ICON_IDLE}`} strokeWidth={1.75} />
                                    <span className={`text-[13px] ${TEXT_IDLE}`}>{t('trust.report_title', 'Report a problem')}</span>
                                </button>

                            </div>

                            {/* Danger section — visually distinct so Sign Out is never
                                mistaken for an automation navigation action. */}
                            <div className="border-t p-1.5 border-[var(--border-subtle)]">
                                <button
                                    onClick={onLogout}
                                    className="w-full flex items-center gap-3 px-3 h-10 rounded-lg transition-all duration-150 text-left group/so hover:bg-red-500/10"
                                    data-testid="sidebar-signout"
                                >
                                    <LogOut className="w-4 h-4 text-red-500/80 group-hover/so:text-red-500 transition-colors" strokeWidth={1.75} />
                                    <span className="text-[13px] font-medium text-red-500/80 group-hover/so:text-red-500 transition-colors">
                                        {t('sidebar.sign_out')}
                                    </span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
                {reporting && <ReportProblemDialog open onClose={() => setReporting(false)} />}
            </div>
    );
};

export default SidebarFooter;

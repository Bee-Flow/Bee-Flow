import { CodeXml, MessageSquare, PanelLeftOpen, Shield } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import RailTooltip from './RailTooltip';
import { RAIL_ITEM, RAIL_ITEM_IDLE } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

/** Using Bee Flow, building in it, or administering it. */
export type Workspace = 'chats' | 'studio' | 'admin';

/** One side this person has, and what choosing it does. */
export interface WorkspaceSide {
    key: Workspace;
    onSelect: () => void;
}

const SIDE: Record<Workspace, { Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; label: readonly [key: string, en: string] }> = {
    chats: { Icon: MessageSquare, label: ['shell.workspace.chat', 'Chat'] },
    studio: { Icon: CodeXml, label: ['studio.sidebar_link', 'Studio'] },
    // The profile menu's "Admin dashboard" row wears the same shield.
    admin: { Icon: Shield, label: ['admin_shell.workspace_admin', 'Admin'] },
};

/** The tour's anchor for Studio, on its half of the switch whichever side is on screen. */
const TOUR_ANCHOR: Partial<Record<Workspace, string>> = { studio: 'nav-studio' };

/** The name of a side, for the panel's header. */
export function workspaceLabel(t: Translate, side: Workspace): string {
    return t(...SIDE[side].label);
}

/** The switch's name: the sides it holds. */
function switchLabel(t: Translate, sides: readonly WorkspaceSide[]): string {
    const has = (side: Workspace) => sides.some(({ key }) => key === side);
    if (!has('admin')) return t('more_menu.modes', 'Chat and Studio');
    return has('studio') ? t('admin_shell.workspace_sides_all', 'Chat, Studio and Admin') : t('admin_shell.workspace_sides_admin', 'Chat and Admin');
}

export interface ShellRailProps {
    t: Translate;
    /** The side on screen. */
    value: Workspace;
    /** The sides this person has: Chat always, Studio and Admin when they have them. One side draws no switch. */
    sides: readonly WorkspaceSide[];
    /** What the top of the menu offers (New chat, Search), as icons. */
    actions?: ReactNode;
    /** The middle of the rail, as icons: the places of the menu and More, or Studio's or the admin menu's own rows. */
    places?: ReactNode;
    /** Opens the menu again. */
    onExpand?: (() => void) | null;
    /** The notification bell. */
    bell: ReactNode;
    /** The account (its menu opens beside the rail). */
    account: ReactNode;
}

// Three halves (Chat, Studio, Admin) share the header beside the collapse control: about 63 px each, so the padding is
// small enough that "Studio" and "Beheer" fit whole at 13 px.
const SEGMENT = 'flex h-7 min-w-0 flex-1 items-center justify-center rounded-[var(--ui-radius-sm)] px-2 text-[length:var(--ui-text-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';
/** One half of the upright switch on the rail: the same track and lit half as in the header, as icons. */
const RAIL_SEGMENT = 'group grid size-9 place-items-center rounded-[var(--ui-radius-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
const LIT_HALF = 'bg-[var(--ui-bg-surface)] font-medium text-[var(--ui-text)] shadow-[0_0_0_1px_var(--ui-border)]';

/**
 * The switch between using Bee Flow, building in it (for someone who builds) and administering it (for someone who
 * may open the admin dashboard). In the header of the open menu it is a word per side, in place of the name; on the
 * rail of the shut menu, at its top, the same track stands upright with an icon per side, so it reads as one switch
 * and not as more places. The lit half says where you are; Chat is the way back. One side draws no switch.
 */
export function WorkspaceSwitch({ t, value, sides, layout }: { t: Translate; value: Workspace; sides: readonly WorkspaceSide[]; layout: 'header' | 'rail' }) {
    if (sides.length < 2) return null;
    const header = layout === 'header';
    const idle = 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]';
    return (
        <div role="group" aria-label={switchLabel(t, sides)} data-testid="workspace-switch" data-layout={layout}
            className={`flex gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-hover)] p-0.5 ${header ? 'min-w-0 flex-1 items-center' : 'flex-col items-center'}`}>
            {sides.map(({ key: side, onSelect }) => {
                const { Icon } = SIDE[side];
                const on = value === side;
                const label = workspaceLabel(t, side);
                return (
                    <button
                        key={side}
                        type="button"
                        onClick={on ? undefined : onSelect}
                        aria-current={on ? 'page' : undefined}
                        aria-label={label}
                        className={`${header ? SEGMENT : RAIL_SEGMENT} ${on ? LIT_HALF : idle}`}
                        data-testid={`workspace-switch-${side}`}
                        data-tour={TOUR_ANCHOR[side]}
                    >
                        {header ? <span className="truncate">{label}</span> : (
                            <>
                                <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                                <RailTooltip label={label} />
                            </>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

/**
 * The narrow icon rail at the far left: what is left when the menu is shut. Expand (where the open menu has its
 * collapse control), the switch for someone who builds, New chat and Search, the places and More, and at the bottom
 * the bell and the account. No logo: the top is the control that opens the menu again. The middle
 * scrolls on a low screen. No line at its edge: the menu is one tone.
 */
export default function ShellRail({ t, value, sides, actions, places, onExpand, bell, account }: ShellRailProps) {
    const expand = t('trust_ui.sidebar.expand', 'Expand the sidebar');
    return (
        <nav
            aria-label={t('sidebar.main_navigation', 'Main navigation')}
            className="flex h-full w-14 shrink-0 flex-col items-center border-r border-[var(--ui-border)] bg-[var(--ui-bg-app)] py-3"
            data-testid="shell-rail"
        >
            {/* First, where the open menu has its collapse control: the way back to the open menu. */}
            {onExpand && (
                <button type="button" onClick={onExpand} className={`${RAIL_ITEM} ${RAIL_ITEM_IDLE} mb-2 shrink-0`}
                    aria-label={expand} aria-expanded={false} data-testid="expand-sidebar-control">
                    <PanelLeftOpen className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={expand} />
                </button>
            )}
            {sides.length > 1 && <div className="mb-2 shrink-0"><WorkspaceSwitch t={t} value={value} sides={sides} layout="rail" /></div>}
            <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none]" data-testid="shell-rail-middle">
                {actions}
                {places && <div className="mt-2 flex flex-col items-center gap-1" data-testid="shell-rail-places">{places}</div>}
            </div>
            <div className="mt-1 flex shrink-0 flex-col items-center gap-1">
                {bell}
                {account}
            </div>
        </nav>
    );
}

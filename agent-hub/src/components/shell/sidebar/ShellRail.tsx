import { CodeXml, MessageSquare, PanelLeftOpen } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import beeFlowIcon from '@/assets/BeeFlow-logo-Icon-2026.svg';
import RailTooltip from './RailTooltip';
import { RAIL_ITEM, RAIL_ITEM_IDLE } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

/** Using Bee Flow, or building in it. */
export type Workspace = 'chats' | 'studio';

/** One side this person has, and what choosing it does. */
export interface WorkspaceSide {
    key: Workspace;
    onSelect: () => void;
}

const SIDE: Record<Workspace, { Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; label: readonly [key: string, en: string] }> = {
    chats: { Icon: MessageSquare, label: ['shell.workspace.chat', 'Chat'] },
    studio: { Icon: CodeXml, label: ['studio.sidebar_link', 'Studio'] },
};

/** The tour's anchor for Studio, on its half of the switch whichever side is on screen. */
const TOUR_ANCHOR: Partial<Record<Workspace, string>> = { studio: 'nav-studio' };

/** The name of a side, for the panel's header. */
export function workspaceLabel(t: Translate, side: Workspace): string {
    return t(...SIDE[side].label);
}

export interface ShellRailProps {
    t: Translate;
    /** The side on screen. */
    value: Workspace;
    /** The sides this person has: Chat always, Studio when they have it. One side draws no switch. */
    sides: readonly WorkspaceSide[];
    /** What the top of the menu offers (New chat, Search), as icons. */
    actions?: ReactNode;
    /** The places of the menu and More, as icons; none in Studio. */
    places?: ReactNode;
    brand: { logoUrl: string; altText: string } | null;
    /** Opens the menu again. */
    onExpand?: (() => void) | null;
    /** The notification bell. */
    bell: ReactNode;
    /** The account (its menu opens beside the rail). */
    account: ReactNode;
}

/** The logo on a white tile: the bee is black, and without the tile it vanished on a dark menu. */
function BrandMark({ t, brand, className = '' }: { t: Translate; brand: { logoUrl: string; altText: string } | null; className?: string }) {
    return (
        <img
            src={brand?.logoUrl || beeFlowIcon}
            alt={brand?.altText || t('app.shell_logo_alt', 'Bee Flow')}
            className={`size-8 shrink-0 rounded-[var(--ui-radius-md)] bg-white object-contain p-0.5 ${className}`}
        />
    );
}

const SEGMENT = 'flex h-7 min-w-0 flex-1 items-center justify-center rounded-[var(--ui-radius-sm)] px-3 text-[length:var(--ui-text-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';
/** One half of the upright switch on the rail: the same track and lit half as in the header, as icons. */
const RAIL_SEGMENT = 'group grid size-9 place-items-center rounded-[var(--ui-radius-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
const LIT_HALF = 'bg-[var(--ui-bg-surface)] font-medium text-[var(--ui-text)] shadow-[0_0_0_1px_var(--ui-border)]';

/**
 * The switch between using Bee Flow and building in it, for someone who builds. In the header of the open menu it
 * is two words, in place of the name; on the rail of the shut menu, at its top, the same track stands upright with
 * two icons, so it reads as one switch and not as two more places. One side draws no switch.
 */
export function WorkspaceSwitch({ t, value, sides, layout }: { t: Translate; value: Workspace; sides: readonly WorkspaceSide[]; layout: 'header' | 'rail' }) {
    if (sides.length < 2) return null;
    const header = layout === 'header';
    const idle = 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]';
    return (
        <div role="group" aria-label={t('more_menu.modes', 'Chat and Studio')} data-testid="workspace-switch" data-layout={layout}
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
 * The narrow icon rail at the far left: what is left when the menu is shut. The logo, the switch for someone who
 * builds, expand, New chat and Search, the places and More, and at the bottom the bell and the account. The middle
 * scrolls on a low screen. No line at its edge: the menu is one tone.
 */
export default function ShellRail({ t, value, sides, actions, places, brand, onExpand, bell, account }: ShellRailProps) {
    const expand = t('trust_ui.sidebar.expand', 'Expand the sidebar');
    return (
        <nav
            aria-label={t('sidebar.main_navigation', 'Main navigation')}
            className="flex h-full w-14 shrink-0 flex-col items-center border-r border-[var(--ui-border)] bg-[var(--ui-bg-app)] py-3"
            data-testid="shell-rail"
        >
            <BrandMark t={t} brand={brand} className="mb-2" />
            {sides.length > 1 && <div className="mb-2 shrink-0"><WorkspaceSwitch t={t} value={value} sides={sides} layout="rail" /></div>}
            <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none]" data-testid="shell-rail-middle">
                {onExpand && (
                    <button type="button" onClick={onExpand} className={`${RAIL_ITEM} ${RAIL_ITEM_IDLE}`}
                        aria-label={expand} aria-expanded={false} data-testid="expand-sidebar-control">
                        <PanelLeftOpen className="size-5" strokeWidth={1.75} aria-hidden="true" />
                        <RailTooltip label={expand} />
                    </button>
                )}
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

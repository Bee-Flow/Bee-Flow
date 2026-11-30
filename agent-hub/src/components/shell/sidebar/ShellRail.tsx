import { CodeXml, LayoutGrid, MessageSquare, PanelLeftOpen } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import beeFlowIcon from '@/assets/BeeFlow-logo-Icon-2026.svg';
import RailTooltip from './RailTooltip';

type Translate = (key: string, fallback?: string) => string;

export type Workspace = 'chats' | 'apps' | 'studio';

/** One side this person has, and what choosing it does. */
export interface WorkspaceSide {
    key: Workspace;
    onSelect: () => void;
}

const SIDE: Record<Workspace, { Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; key: string; fallback: string }> = {
    chats: { Icon: MessageSquare, key: 'shell.workspace.chat', fallback: 'Chat' },
    apps: { Icon: LayoutGrid, key: 'toolbox.title', fallback: 'Apps' },
    studio: { Icon: CodeXml, key: 'studio.sidebar_link', fallback: 'Studio' },
};

/** The tour's anchors for Apps (it was the Toolbox row) and Studio sit on their icons. */
const TOUR_ANCHOR: Partial<Record<Workspace, string>> = { apps: 'nav-toolbox', studio: 'nav-studio' };

/** The name of a side, for the panel's header. */
export function workspaceLabel(t: Translate, side: Workspace): string {
    return t(SIDE[side].key, SIDE[side].fallback);
}

export interface ShellRailProps {
    t: Translate;
    /** The side on screen. */
    value: Workspace;
    /** The sides this person has: Chat always, Apps and Studio when they have them. One side draws no switch. */
    sides: readonly WorkspaceSide[];
    /** With the panel shut: what its top offered (New chat, Search), as icons. */
    actions?: ReactNode;
    brand: { logoUrl: string; altText: string } | null;
    /** The panel beside the rail is shut: the rail offers to open it again. */
    panelOpen: boolean;
    onExpand?: (() => void) | null;
    /** The notification bell. */
    bell: ReactNode;
    /** The account (its menu opens beside the rail). */
    account: ReactNode;
}

const ITEM = 'group relative grid size-10 place-items-center rounded-[var(--ui-radius-md)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';

/** The logo on a white tile: the bee is black, and without the tile it vanished on a dark menu. */
export function BrandMark({ t, brand, className = '' }: { t: Translate; brand: { logoUrl: string; altText: string } | null; className?: string }) {
    return (
        <img
            src={brand?.logoUrl || beeFlowIcon}
            alt={brand?.altText || t('app.shell_logo_alt', 'Bee Flow')}
            className={`size-8 shrink-0 rounded-[var(--ui-radius-md)] bg-white object-contain p-0.5 ${className}`}
        />
    );
}

/**
 * The narrow icon rail at the far left. Someone with more than one side (Chat, Apps, Studio) always has it, with the
 * panel of the open side beside it (Tom, 2026-11-29, as in Teams and Slack). A member with Chat alone has one menu
 * and no rail (GUI review 2026-11-30); for them the rail is what is left when the menu is shut: the logo, expand,
 * New chat and Search, and at the bottom the bell and the account. No line at its edge: the menu is one tone.
 */
export default function ShellRail({ t, value, sides, actions, brand, panelOpen, onExpand, bell, account }: ShellRailProps) {
    return (
        <nav
            aria-label={t('shell.workspace.switch', 'Switch between Chat, Apps and Studio')}
            className="flex h-full w-14 shrink-0 flex-col items-center gap-1 bg-[var(--ui-bg-app)] py-3"
            data-testid="shell-rail"
        >
            <BrandMark t={t} brand={brand} className="mb-2" />
            {!panelOpen && onExpand && (
                <button type="button" onClick={onExpand} className={`${ITEM} text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]`}
                    aria-label={t('trust_ui.sidebar.expand', 'Expand the sidebar')} aria-expanded={false} data-testid="expand-sidebar-control">
                    <PanelLeftOpen className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    <RailTooltip label={t('trust_ui.sidebar.expand', 'Expand the sidebar')} />
                </button>
            )}
            {!panelOpen && actions}
            {sides.length > 1 && <div role="group" aria-label={t('shell.workspace.sides', 'Chat, Apps and Studio')} className="flex flex-col items-center gap-1" data-testid="workspace-switch">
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
                            className={`${ITEM} ${on ? 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]'}`}
                            data-testid={`workspace-switch-${side}`}
                            data-tour={on ? undefined : TOUR_ANCHOR[side]}
                        >
                            <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                            <RailTooltip label={label} />
                        </button>
                    );
                })}
            </div>}
            <div className="mt-auto flex flex-col items-center gap-1">
                {bell}
                {account}
            </div>
        </nav>
    );
}

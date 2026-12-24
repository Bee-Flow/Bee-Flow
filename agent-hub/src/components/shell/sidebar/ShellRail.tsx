import { CodeXml, MessageSquare, PanelLeftOpen, Shield } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useVueView } from '@/ui/useVueView';
import { workspaceButtons, type Workspace, type WorkspaceSide, type WorkspaceSwitchProps } from './SidebarNavigation';
import RailTooltip from './RailTooltip';
import { RAIL_ITEM, RAIL_ITEM_IDLE } from './sidebarTokens';

export { workspaceLabel, type Workspace, type WorkspaceSide } from './SidebarNavigation';

type Translate = (key: string, fallback?: string) => string;

const SIDE_ICONS = { chats: MessageSquare, studio: CodeXml, admin: Shield };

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

/**
 * The switch between using Bee Flow, building in it (for someone who builds) and administering it (for someone who
 * may open the admin dashboard). In the header of the open menu it is a word per side, in place of the name; on the
 * rail of the shut menu, at its top, the same track stands upright with an icon per side, so it reads as one switch
 * and not as more places. The lit half says where you are; Chat is the way back. One side draws no switch.
 */
export function WorkspaceSwitch(props: WorkspaceSwitchProps) {
    return props.sides.length < 2 ? null : <WorkspaceGroup {...props} />;
}

function WorkspaceGroup(props: WorkspaceSwitchProps) {
    const { layout, sides, t } = props;
    const prefix = useId() + '-';
    const host = useVueView(() => workspaceButtons(props, prefix));
    const header = layout === 'header';
    return (
        <>
            {!header && (
                <svg width="0" height="0" className="absolute" aria-hidden="true">
                    <defs>
                        {sides.map(({ key }) => {
                            const Icon = SIDE_ICONS[key];
                            return <Icon key={key} id={prefix + key} strokeWidth={1.75} />;
                        })}
                    </defs>
                </svg>
            )}
            <div ref={host} role="group" aria-label={switchLabel(t, sides)} data-testid="workspace-switch" data-layout={layout}
                className={`flex gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-hover)] p-0.5 ${header ? 'min-w-0 flex-1 items-center' : 'flex-col items-center'}`} />
        </>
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

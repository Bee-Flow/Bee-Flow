/** @jsxImportSource vue */
import { IconUse } from '@/ui/IconUse';
import { RAIL_ITEM, RAIL_ITEM_IDLE, ROW, ROW_IDLE } from './sidebarTokens';
import { positionRailTooltip, RAIL_TOOLTIP } from './railTooltipStyle';

type Translate = (key: string, fallback?: string) => string;

const railEvents = { onFocus: positionRailTooltip, onPointerenter: positionRailTooltip };

function tooltip(label: string) {
    return <span aria-hidden="true" data-testid="rail-tooltip" data-rail-tooltip="" class={RAIL_TOOLTIP}>{label}</span>;
}

export interface SidebarActionsProps {
    t: Translate;
    isOpen: boolean;
    onNewChat?: (() => void) | null;
    onOpenSearch?: (() => void) | null;
}

const ACTION_LABEL = 'min-w-0 flex-1 truncate text-[length:var(--ui-text-md)] text-[var(--ui-text)]';

export function actionButtons({ t, isOpen, onNewChat, onOpenSearch }: SidebarActionsProps, prefix: string, shortcut: string) {
    const newChat = t('shell.new_chat', 'New chat');
    const search = t('shell.search', 'Search');
    const searchLabel = `${search} (${shortcut})`;
    const button = isOpen ? `group ${ROW} ${ROW_IDLE}` : `${RAIL_ITEM} ${RAIL_ITEM_IDLE}`;
    const icon = isOpen ? 'size-[18px] shrink-0 text-[var(--ui-text-muted)]' : 'w-5 h-5';
    const events = isOpen ? {} : railEvents;
    return (
        <>
            {onNewChat && (
                <button type="button" onClick={onNewChat} class={button} {...events}
                    aria-label={isOpen ? undefined : newChat} data-testid="sidebar-new-chat" data-tour="nav-new-chat">
                    {IconUse({ id: prefix + 'new-chat', class: icon })}
                    {isOpen ? <span class={ACTION_LABEL}>{newChat}</span> : tooltip(newChat)}
                </button>
            )}
            <button type="button" onClick={onOpenSearch || undefined} class={button} {...events}
                aria-label={isOpen ? undefined : searchLabel} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"
                data-testid="sidebar-search" data-tour="nav-search">
                {IconUse({ id: prefix + 'search', class: icon })}
                {isOpen ? <span class={ACTION_LABEL}>{search}</span> : tooltip(searchLabel)}
                {isOpen && (
                    <kbd class="font-sans text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)] max-md:hidden pointer-coarse:hidden"
                        data-testid="search-shortcut">{shortcut}</kbd>
                )}
            </button>
        </>
    );
}

/** Using Bee Flow, building in it, or administering it. */
export type Workspace = 'chats' | 'studio' | 'admin';

/** One side this person has, and what choosing it does. */
export interface WorkspaceSide {
    key: Workspace;
    onSelect: () => void;
}

export interface WorkspaceSwitchProps {
    t: Translate;
    value: Workspace;
    sides: readonly WorkspaceSide[];
    layout: 'header' | 'rail';
}

const LABELS: Record<Workspace, readonly [key: string, fallback: string]> = {
    chats: ['shell.workspace.chat', 'Chat'],
    studio: ['studio.sidebar_link', 'Studio'],
    admin: ['admin_shell.workspace_admin', 'Admin'],
};

export function workspaceLabel(t: Translate, side: Workspace): string {
    return t(...LABELS[side]);
}

// Three halves (Chat, Studio, Admin) share the header beside the collapse control: about 63 px each, so the padding is
// small enough that "Studio" and "Beheer" fit whole at 13 px.
const SEGMENT = 'flex h-7 min-w-0 flex-1 items-center justify-center rounded-[var(--ui-radius-sm)] px-2 text-[length:var(--ui-text-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]';
/** One half of the upright switch on the rail: the same track and lit half as in the header, as icons. */
const RAIL_SEGMENT = 'group grid size-9 place-items-center rounded-[var(--ui-radius-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
const LIT_HALF = 'bg-[var(--ui-bg-surface)] font-medium text-[var(--ui-text)] shadow-[0_0_0_1px_var(--ui-border)]';

export function workspaceButtons({ t, value, sides, layout }: WorkspaceSwitchProps, prefix: string) {
    const header = layout === 'header';
    const idle = 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]';
    return (
        <>
            {sides.map(({ key, onSelect }) => {
                const current = value === key;
                const label = workspaceLabel(t, key);
                return (
                    <button key={key} type="button" onClick={current ? undefined : onSelect} {...(header ? {} : railEvents)}
                        aria-current={current ? 'page' : undefined} aria-label={label}
                        class={`${header ? SEGMENT : RAIL_SEGMENT} ${current ? LIT_HALF : idle}`}
                        data-testid={`workspace-switch-${key}`} data-tour={key === 'studio' ? 'nav-studio' : undefined}>
                        {header ? <span class="truncate">{label}</span> : (
                            <>
                                {IconUse({ id: prefix + key, class: 'size-5' })}
                                {tooltip(label)}
                            </>
                        )}
                    </button>
                );
            })}
        </>
    );
}

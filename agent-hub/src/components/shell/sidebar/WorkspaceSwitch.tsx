import { CodeXml, LayoutGrid, MessageSquare } from 'lucide-react';
import type { ComponentType } from 'react';

type Translate = (key: string, fallback?: string) => string;

export type Workspace = 'chats' | 'apps' | 'studio';

/** One side of the switch this person has, and what choosing it does. */
export interface WorkspaceSide {
    key: Workspace;
    onSelect: () => void;
}

export interface WorkspaceSwitchProps {
    t: Translate;
    /** The side that is on screen. */
    value: Workspace;
    /** The sides this person has, in order (Chat always; Apps and Studio when they have them). */
    sides: readonly WorkspaceSide[];
    /** Icons above each other, for the collapsed rail. */
    vertical?: boolean;
}

const TOUR_ANCHOR: Partial<Record<Workspace, string>> = { apps: 'nav-toolbox', studio: 'nav-studio' };

const SIDE: Record<Workspace, { Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; key: string; fallback: string }> = {
    chats: { Icon: MessageSquare, key: 'shell.workspace.chat', fallback: 'Chat' },
    apps: { Icon: LayoutGrid, key: 'toolbox.title', fallback: 'Apps' },
    studio: { Icon: CodeXml, key: 'studio.sidebar_link', fallback: 'Studio' },
};

/**
 * The switch under the logo row between Chat (the places and the chats), Apps (applications, forms, webpages and
 * meetings) and Studio (where things are built) (Tom, 2026-11-29). The side that is open shows its icon and its name,
 * the others their icon only. Shown when this person has more than one side; the Studio rail shows the same switch.
 */
export default function WorkspaceSwitch({ t, value, sides, vertical = false }: WorkspaceSwitchProps) {
    if (sides.length < 2) return null;
    return (
        <div
            role="group"
            aria-label={t('shell.workspace.switch', 'Switch between Chat, Apps and Studio')}
            className={`flex gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5 ${vertical ? 'flex-col' : 'w-full'}`}
            data-testid="workspace-switch"
        >
            {sides.map(({ key: side, onSelect }) => {
                const { Icon, key, fallback } = SIDE[side];
                const on = value === side;
                const label = t(key, fallback);
                const wide = on && !vertical;
                return (
                    <button
                        key={side}
                        type="button"
                        onClick={on ? undefined : onSelect}
                        aria-pressed={on}
                        aria-label={label}
                        title={label}
                        className={`flex h-8 items-center justify-center gap-2 rounded-[var(--ui-radius-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${wide ? 'flex-1 px-2.5' : vertical ? 'w-8' : 'w-10'} ${on ? 'bg-[var(--ui-bg-surface)] text-[var(--ui-text)] ring-1 ring-[var(--ui-border)]' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'}`}
                        data-testid={`workspace-switch-${side}`}
                        // The tour's anchors for Studio and for Apps (it was the Toolbox row) are the switch's sides.
                        data-tour={on ? undefined : TOUR_ANCHOR[side]}
                    >
                        <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                        {wide && <span className="truncate text-[length:var(--ui-text-sm)] font-medium">{label}</span>}
                    </button>
                );
            })}
        </div>
    );
}

import { CodeXml, MessageSquare } from 'lucide-react';
import type { ComponentType } from 'react';

type Translate = (key: string, fallback?: string) => string;

export type Workspace = 'chats' | 'studio';

export interface WorkspaceSwitchProps {
    t: Translate;
    /** The side that is on screen. */
    value: Workspace;
    onChats: () => void;
    onStudio: () => void;
    /** Two icons above each other, for the collapsed rail. */
    vertical?: boolean;
}

const SIDE: Record<Workspace, { Icon: ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; key: string; fallback: string }> = {
    chats: { Icon: MessageSquare, key: 'shell.workspace.chat', fallback: 'Chat' },
    studio: { Icon: CodeXml, key: 'studio.sidebar_link', fallback: 'Studio' },
};

/**
 * The switch at the top of the left menu between the everyday side (chats and the places) and Studio, where things
 * are built (Tom, 2026-11-29). Only for someone who has Studio; the Studio rail shows the same switch with Studio on.
 * The side you are on shows its icon, the other side its name: in chats [💬 | Studio], in Studio [Chat | </>].
 */
export default function WorkspaceSwitch({ t, value, onChats, onStudio, vertical = false }: WorkspaceSwitchProps) {
    const sides: Array<[Workspace, () => void]> = [['chats', onChats], ['studio', onStudio]];
    return (
        <div
            role="group"
            aria-label={t('shell.workspace.switch', 'Switch between chats and Studio')}
            className={`inline-flex shrink-0 gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5 ${vertical ? 'flex-col' : ''}`}
            data-testid="workspace-switch"
        >
            {sides.map(([side, go]) => {
                const { Icon, key, fallback } = SIDE[side];
                const on = value === side;
                const label = t(key, fallback);
                return (
                    <button
                        key={side}
                        type="button"
                        onClick={on ? undefined : go}
                        aria-pressed={on}
                        aria-label={label}
                        title={label}
                        className={`grid h-8 place-items-center rounded-[var(--ui-radius-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${on ? 'w-8 bg-[var(--ui-bg-surface)] text-[var(--ui-text)] ring-1 ring-[var(--ui-border)]' : `${vertical ? 'w-8' : 'px-2.5'} text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]`}`}
                        data-testid={`workspace-switch-${side}`}
                        data-tour={side === 'studio' && !on ? 'nav-studio' : undefined}
                    >
                        {/* Upright on the collapsed rail there is no room for a word: icons only. */}
                        {on || vertical ? <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden /> : <span>{label}</span>}
                    </button>
                );
            })}
        </div>
    );
}

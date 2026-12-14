import type React from 'react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';

export interface ContextMenuItem {
    label?: string;
    icon?: React.ReactNode;
    onClick?: () => unknown;
    danger?: boolean;
    separator?: boolean;
    shortcut?: string;
}

interface ContextMenuProps {
    position: { x: number; y: number } | 'anchor' | null;
    anchorRef?: React.RefObject<HTMLElement | null>;
    label?: string;
    items: ContextMenuItem[];
    onClose: () => void;
}

/** Hover, touch and right-click share one portalled, keyboard-navigable menu. */
export default function ContextMenu({ position, anchorRef, label, items, onClose }: ContextMenuProps) {
    return (
        <AnchoredMenu
            open={!!position && items.length > 0}
            role="menu"
            aria-label={label}
            anchorRef={anchorRef}
            anchorPoint={position === 'anchor' ? null : position}
            align={position === 'anchor' ? 'right' : 'left'}
            minWidth={208}
            onClose={onClose}
            className="p-1 text-sm"
        >
            {items.map((item, i) => item.separator
                ? <div role="separator" key={i} className="my-1 border-t border-[var(--border-default)]" />
                : <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => { onClose(); item.onClick?.(); }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 min-h-9 rounded text-left transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        item.danger
                            ? 'text-[var(--error-ink)] hover:bg-[var(--error)]/10'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]'
                    }`}
                >
                    {item.icon && <span aria-hidden="true" className="shrink-0">{item.icon}</span>}
                    <span className="flex-1">{item.label}</span>
                    {item.shortcut && <span className="text-xs text-[var(--text-secondary)] font-mono">{item.shortcut}</span>}
                </button>
            )}
        </AnchoredMenu>
    );
}

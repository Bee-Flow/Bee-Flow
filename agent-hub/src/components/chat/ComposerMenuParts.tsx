/**
 * The parts of ComposerToolsMenu around its rows: the trigger ("+" or a
 * labelled "Tools · 2"), the groups with their dividers and headings, the
 * menu's name, and opening it on a request from outside (a starter chip).
 */
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { TranslateFn } from '../../hooks/useTranslation';

/** A labelled trigger: "Tools", "Tools · 2", or with what it is set to, "Tools · Handbook · +1". */
export interface MenuTriggerLabel {
    label: string;
    count?: number;
    /** What the menu is set to that is worth reading without opening it (the knowledge base a chat is grounded on). */
    detail?: string | null;
}

interface MenuTriggerProps {
    trigger?: MenuTriggerLabel | null;
    open: boolean;
    onToggle: () => void;
    name: string;
    testId: string;
    showDot: boolean;
}

/** The "+" button, or a labelled one ("Tools · 2", "Tools · Handbook"). */
export function MenuTrigger({ trigger = null, open, onToggle, name, testId, showDot }: MenuTriggerProps) {
    return trigger ? (
        <button
            type="button"
            onClick={onToggle}
            aria-haspopup="menu"
            aria-expanded={open}
            data-testid={`${testId}-button`}
            className={`flex h-[34px] items-center gap-1 rounded-full border border-[var(--border-subtle)] px-3 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${open ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]' : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]'}`}
        >
            <span>{trigger.label}</span>
            {trigger.detail && <span className="max-w-[160px] truncate text-[var(--text-primary)]" data-testid={`${testId}-detail`}>· {trigger.detail}</span>}
            {Number(trigger.count) > 0 && <span className="text-[var(--text-tertiary)]" data-testid={`${testId}-count`}>· {trigger.detail ? `+${trigger.count}` : trigger.count}</span>}
        </button>
    ) : (
        <button
            type="button"
            onClick={onToggle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={name}
            title={name}
            data-testid={`${testId}-button`}
            style={{
                position: 'relative',
                // Block-level, not inline-flex: the root is this component's
                // positioning context for the menu and the flyout, and an
                // inline button would add line-box leading to its height,
                // dropping both of them onto the composer row.
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: '34px', height: '34px', borderRadius: '9999px',
                border: '1px solid var(--border-subtle)', padding: 0, cursor: 'pointer',
                background: open ? 'var(--bg-tertiary)' : 'transparent',
                color: open ? 'var(--text-primary)' : 'var(--text-tertiary)',
                transition: 'background 0.15s ease, color 0.15s ease',
            }}
        >
            <Plus
                className={`w-[18px] h-[18px] [transition:transform_0.18s_cubic-bezier(0.22,_1,_0.36,_1)] ${open ? '[transform:rotate(45deg)]' : '[transform:none]'}`}
            />
            {showDot && !open && (
                <span
                    aria-hidden="true"
                    data-testid="composer-tools-dot"
                    className="[position:absolute] [top:2px] [right:2px] w-[6px] h-[6px] [border-radius:9999px] [background:var(--accent-primary)] [box-shadow:0_0_0_2px_var(--bg-primary)]"
                />
            )}
        </button>
    );
}

interface MenuGroupsProps<R extends { id: string; group?: string }> {
    groups: R[][];
    headings?: Partial<Record<string, string>>;
    renderRow: (item: R) => React.ReactNode;
}

/** The rows, group by group: a divider between groups, a heading where one is given. */
export function MenuGroups<R extends { id: string; group?: string }>({ groups, headings = {}, renderRow }: MenuGroupsProps<R>) {
    return <>{groups.map((group, gi) => (
        <React.Fragment key={group[0].id}>
            {gi > 0 && (
                <div className="h-[1px] [margin:5px_9px] [background:var(--border-subtle)]" />
            )}
            {headings[group[0].group || 'mode'] && (
                <div role="presentation" className="px-[9px] pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
                    {headings[group[0].group || 'mode']}
                </div>
            )}
            {group.map(item => <React.Fragment key={item.id}>{renderRow(item)}</React.Fragment>)}
        </React.Fragment>
    ))}</>;
}

/**
 * A request from outside (a starter chip) opens the menu once per new value;
 * 0 is "never asked". Adjusts state while rendering, React's pattern for "a
 * prop changed", so no effect runs a render late.
 */
export function useOpenRequest(openRequest = 0, setOpen: (open: boolean) => void) {
    const [seen, setSeen] = useState(openRequest);
    if (openRequest !== seen) {
        setSeen(openRequest);
        if (openRequest > 0) setOpen(true);
    }
}

/** The menu's accessible name. */
export function menuNameOf(t: TranslateFn, menuLabel: string | undefined): string {
    return menuLabel || t('chat.composer.tools_menu', 'Message tools');
}

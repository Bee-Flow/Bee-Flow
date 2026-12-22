import type { LucideIcon } from 'lucide-react';
import { CountBadge } from './CountBadge';
import { cx, FOCUS_RING, TEXT_MD } from './cx';
import { onRovingKeyDown } from './rovingFocus';

/**
 * Tabs: the sections of one page (project tabs, meeting tabs, Documents /
 * Templates, Agents / Skills). The only tab style: a row of quiet labels, the
 * chosen one on a fill, with no line under the row (GUI review 2026-11-30).
 *
 * Renders the tab list; the caller renders the panel of the chosen tab with
 * `id={tabPanelId(idPrefix, value)}` and `aria-labelledby={tabId(idPrefix, value)}`.
 */
interface TabItem<T extends string> {
    id: T;
    label: string;
    icon?: LucideIcon;
    /** A small dot after the label, for "something changed here" where a count would say too much; the text is what a screen reader hears. */
    dot?: string;
    /** How many there are in this section, quiet after the label; left out while it is zero or unknown. */
    count?: number | null;
}

interface TabsProps<T extends string> {
    items: readonly TabItem<T>[];
    value: T;
    onChange: (id: T) => void;
    /** What the tabs switch between, for a screen reader ("Project sections"). */
    label: string;
    idPrefix: string;
    className?: string;
    /**
     * Wrap onto a second line when the tabs do not fit, instead of scrolling sideways: for a narrow
     * panel with many tabs, where a scrolled row hides tabs without a hint that they are there.
     */
    wrap?: boolean;
    /** A page-level row with a persistent line marking the selected tab. */
    variant?: 'pill' | 'underline';
}

export const tabId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
export const tabPanelId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

export function Tabs<T extends string>({ items, value, onChange, label, idPrefix, className, wrap = false, variant = 'pill' }: TabsProps<T>) {
    const underline = variant === 'underline';
    const ids = items.map((item) => item.id);
    return (
        <div
            role="tablist"
            aria-label={label}
            className={cx(
                'flex min-w-0',
                underline ? 'gap-4 border-b border-[var(--ui-border)]' : 'gap-1 py-1',
                wrap ? 'flex-wrap' : 'overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
                className,
            )}
        >
            {items.map((item) => {
                const selected = item.id === value;
                const Icon = item.icon;
                return (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        data-roving=""
                        onKeyDown={(e) => onRovingKeyDown(e, ids, value, onChange)}
                        id={tabId(idPrefix, item.id)}
                        aria-selected={selected}
                        aria-controls={tabPanelId(idPrefix, item.id)}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => onChange(item.id)}
                        className={cx(
                            'inline-flex shrink-0 items-center whitespace-nowrap transition-colors duration-[var(--ui-motion-fast)]',
                            underline ? 'min-h-11 border-b-2 px-1' : 'h-8 rounded-[var(--ui-radius-md)] px-2.5 pointer-coarse:h-10',
                            selected && (underline ? 'border-current font-semibold' : 'bg-[var(--ui-bg-selected)] font-medium'),
                            !selected && (underline ? 'border-transparent' : 'hover:bg-[var(--ui-bg-hover)]'),
                            selected ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                            TEXT_MD,
                            FOCUS_RING,
                        )}
                    >
                        {Icon && <Icon aria-hidden="true" className="mr-1.5 size-4 shrink-0" />}
                        {item.label}
                        <CountBadge count={item.count} testId={`tab-count-${item.id}`} />
                        {item.dot && (
                            <>
                                <span aria-hidden="true" className="ml-1.5 inline-block size-1.5 -translate-y-0.5 rounded-full bg-[var(--ui-accent)]" data-testid={`tab-dot-${item.id}`} />
                                <span className="sr-only">{`, ${item.dot}`}</span>
                            </>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

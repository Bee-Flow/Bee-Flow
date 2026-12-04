import type { ReactNode } from 'react';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

interface SubTabOption {
    id: string;
    label: string;
}

export interface SubTabsProps {
    value: string;
    onChange: (id: string) => void;
    options: SubTabOption[];
    /** One line about the active view, shown to the right of the pills. */
    description?: string;
    /** Controls pinned to the right end of the row, such as a refresh button. */
    actions?: ReactNode;
    'aria-label': string;
}

/** The views of one report, in the shape of the kit's SegmentedControl (pressed buttons, so a view is one click). */
export function SubTabs({ value, onChange, options, description, actions, 'aria-label': ariaLabel }: SubTabsProps) {
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label={ariaLabel} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5">
                {options.map(o => {
                    const active = o.id === value;
                    return (
                        <button
                            key={o.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onChange(o.id)}
                            className={cx(
                                'inline-flex h-8 cursor-pointer items-center rounded-[var(--ui-radius-sm)] border-0 px-3 font-medium transition-colors',
                                active
                                    ? 'bg-[var(--ui-bg-surface)] text-[var(--ui-text)] ring-1 ring-[var(--ui-border)]'
                                    : 'bg-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                                TEXT_SM, FOCUS_RING,
                            )}
                        >
                            {o.label}
                        </button>
                    );
                })}
            </div>
            {description && <p className={cx('m-0 min-w-0 flex-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</p>}
            {actions}
        </div>
    );
}

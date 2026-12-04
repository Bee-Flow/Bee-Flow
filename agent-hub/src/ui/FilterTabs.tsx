import type React from 'react';
import { cx } from './cx';
import { FilterChip } from './FilterChip';

/**
 * FilterTabs: one choice out of a few that narrows a list (All · Mine · Shared with me; Waiting · Approved 2 ·
 * Rejected 4). A row of FilterChips where exactly one is on, so every list filters the same way on every page.
 * Each option may carry a count (CountBadge) and a glyph.
 */
export interface FilterTabOption<T extends string> {
    id: T;
    label: string;
    count?: number | null;
    icon?: React.ReactNode;
    title?: string;
}

interface FilterTabsProps<T extends string> {
    options: readonly FilterTabOption<T>[];
    value: T;
    onChange: (id: T) => void;
    /** What the row filters, for a screen reader ("Whose meetings"). */
    label: string;
    testId?: string;
    className?: string;
}

export function FilterTabs<T extends string>({ options, value, onChange, label, testId, className }: FilterTabsProps<T>) {
    return (
        <div role="group" aria-label={label} data-testid={testId} className={cx('flex min-w-0 flex-wrap items-center gap-2', className)}>
            {options.map((o) => (
                <FilterChip key={o.id} label={o.label} count={o.count} icon={o.icon} title={o.title} selected={o.id === value}
                    onChange={() => onChange(o.id)} testId={testId ? `${testId}-${o.id}` : undefined} />
            ))}
        </div>
    );
}

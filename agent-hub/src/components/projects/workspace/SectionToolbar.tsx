// The one toolbar every project content tab opens with: the search field, the tab's own filters, and at the right
// its actions (the secondary ones, then the ONE primary action), in one row on the tab's own column. It wraps on a
// narrow screen, the actions staying reachable.

import React from 'react';
import { SearchField } from '@/ui/fields';

export interface SectionToolbarProps {
    /** Kept for the callers: the tab above already names the section, so no tile is drawn here. */
    kind?: string;
    icon?: React.ComponentType<Record<string, unknown>>;
    title: string;
    /** Absent (undefined/null) = not known yet: no chip. */
    count?: number | null;
    search?: string;
    onSearch?: (value: string) => void;
    searchLabel?: string;
    /** What narrows the list beside the search (kind chips, a view switch). */
    filters?: React.ReactNode;
    /** The ONE primary action (filled button). */
    primary?: React.ReactNode;
    /** Secondary actions (outlined buttons, menus). */
    extras?: React.ReactNode;
    testId?: string;
    /** False where the page above already gives the section a heading (the Library): no second one for a screen reader. */
    headed?: boolean;
}

export default function SectionToolbar({ title, count, search, onSearch, searchLabel, filters, primary, extras, testId, headed = true }: SectionToolbarProps) {
    return (
        <div className="flex flex-wrap items-center gap-2" data-testid={testId ?? 'studio-section-header'} role="group" aria-label={title}>
            {/* The tab names the section on screen; a screen reader still gets its heading. */}
            {headed && <h2 className="sr-only">{title}</h2>}
            {onSearch && <SearchField value={search || ''} onChange={onSearch} label={searchLabel || ''} wrapperClassName="w-full sm:w-56" />}
            {filters}
            {count != null && (
                <span data-testid="content-count" className="shrink-0 whitespace-nowrap text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)]">{count}</span>
            )}
            <span className="flex-1" />
            {extras}
            {primary}
        </div>
    );
}

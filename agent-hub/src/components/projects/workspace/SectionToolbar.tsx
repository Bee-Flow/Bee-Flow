// The one header every project content tab opens with: the Studio section
// header (kind tile, title, count, the ONE primary action, extras) and, below
// it, the search box. Below desktop width the actions move to a second row
// so the primary action stays reachable.

import React from 'react';
import { SearchField } from '@/ui/fields';
import { useViewport } from '@/hooks/useViewport';
import { StudioSectionHeader } from './studioParts';

export interface SectionToolbarProps {
    /** One of the two: a kindColors key ('document' | 'meeting' | 'kb' | …) or a lucide glyph. */
    kind?: string;
    icon?: React.ComponentType<Record<string, unknown>>;
    title: string;
    /** Absent (undefined/null) = not known yet: no chip. */
    count?: number | null;
    search?: string;
    onSearch?: (value: string) => void;
    searchLabel?: string;
    /** The ONE primary action (filled button). */
    primary?: React.ReactNode;
    /** Secondary actions (outlined buttons, menus). */
    extras?: React.ReactNode;
    testId?: string;
}

export default function SectionToolbar({ kind, icon, title, count, search, onSearch, searchLabel, primary, extras, testId }: SectionToolbarProps) {
    const { isDesktop } = useViewport();
    const hasActions = Boolean(primary || extras);
    return (
        <div>
            <StudioSectionHeader
                kind={kind} icon={icon} title={title} testId={testId}
                statusChip={count == null ? undefined : (
                    // The header's own chip, so a bare count reads like the other tabs' "2 open" pills.
                    <span data-testid="content-count" className="text-[11px] whitespace-nowrap flex-shrink-0 px-2 py-[3px] rounded-full border border-[var(--border-default)] text-[var(--text-tertiary)]">{count}</span>
                )}
                primary={isDesktop ? primary : undefined}
                extras={isDesktop ? extras : undefined}
            />
            {/* On the page's own column (no inset of its own) and without a line under it. */}
            {(onSearch || (!isDesktop && hasActions)) && <div className="flex flex-wrap items-center gap-2 px-4 py-2 sm:px-8">
                {onSearch && <SearchField value={search || ''} onChange={onSearch} label={searchLabel || ''} wrapperClassName="flex-1 min-w-40 max-w-xs" />}
                {!isDesktop && hasActions && <div className="flex flex-wrap gap-2">{primary}{extras}</div>}
            </div>}
        </div>
    );
}

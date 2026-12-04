// The section list in the sidebar of a StudioShell: one row per section of an
// admin area (AI configuration, Security, Integrations, ...). A row is a
// button, the current one carries aria-current="page", and the caller owns
// the URL: `onSelect` gets the id and navigates.
//
// Wide (md and up) it is a vertical list with optional quiet group labels. Below
// md it turns into one horizontally scrolling row, so it fits the top strip
// that a `StudioShell responsive` gives the sidebar on a phone.

import type { ComponentType, ReactNode } from 'react';
import { SECTION_LBL } from '@/components/shell/sidebar/sidebarTokens';
import { FOCUS_RING_INSET } from '@/ui/cx';
import { SECTION_NAV_LIST, SECTION_NAV_ROW_ACTIVE, SECTION_NAV_ROW_BOX, SECTION_NAV_ROW_IDLE, SECTION_NAV_ROW_LABEL } from './sectionNavRecipe';

interface SectionNavItem {
    id: string;
    label: ReactNode;
    /** A lucide icon or any component that takes a className. */
    icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
    /** Tooltip, when the label alone does not say enough. */
    title?: string;
    /** Eyebrow above the first row of a run of rows with the same group. */
    group?: string;
    /** The group's eyebrow also gets a divider line above it. */
    groupDivider?: boolean;
    /** A small mark after the label (an icon with its own accessible name). */
    mark?: ReactNode;
    testId?: string;
}

interface SectionNavProps {
    items: readonly SectionNavItem[];
    activeId: string;
    onSelect: (id: string) => void;
    /** Accessible name of the <nav>. */
    label: string;
    className?: string;
}

// The rows take the sidebar menu's recipe (sectionNavRecipe), so an inner list
// beside a page reads like the menu.
const ROW = `flex shrink-0 ${SECTION_NAV_ROW_LABEL} ${SECTION_NAV_ROW_BOX} ${FOCUS_RING_INSET} md:w-full md:shrink`;
const ROW_ACTIVE = SECTION_NAV_ROW_ACTIVE;
const ROW_IDLE = SECTION_NAV_ROW_IDLE;
const ICON = 'size-4 shrink-0 text-[var(--ui-text-muted)]';
const EYEBROW = `hidden px-2.5 pb-1 pt-3 ${SECTION_LBL} md:block`;
const DIVIDER = 'mt-2 border-t border-[var(--ui-border)]';

export default function SectionNav({ items, activeId, onSelect, label, className = '' }: SectionNavProps) {
    return (
        <nav
            aria-label={label}
            className={`${SECTION_NAV_LIST} ${className}`}
        >
            {items.map((item, i) => {
                const Icon = item.icon;
                const active = item.id === activeId;
                const startsGroup = item.group && item.group !== items[i - 1]?.group;
                return (
                    <div key={item.id} className="contents">
                        {startsGroup ? <div className={`${EYEBROW} ${item.groupDivider ? DIVIDER : ''}`}>{item.group}</div> : null}
                        <button
                            type="button"
                            onClick={() => onSelect(item.id)}
                            aria-current={active ? 'page' : undefined}
                            title={item.title}
                            data-testid={item.testId}
                            className={`${ROW} ${active ? ROW_ACTIVE : ROW_IDLE}`}
                        >
                            {Icon ? <Icon className={ICON} aria-hidden="true" /> : null}
                            <span className="truncate">{item.label}</span>
                            {item.mark}
                        </button>
                    </div>
                );
            })}
        </nav>
    );
}

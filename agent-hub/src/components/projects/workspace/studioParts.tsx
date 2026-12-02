// Typed doors into the Studio primitives the project pages use.
//
// StudioSectionHeader and DangerZone are still plain JavaScript: TypeScript
// reads a .jsx component's destructured props as REQUIRED, so a .tsx caller
// could not leave out a single optional slot. Their declarations below state
// the props the components document (see each file's docblock) and re-export
// the same component objects (StudioSectionHeader adds only the framed toolbar row below).
// FilterPills and RequireTier are TypeScript and pass through as they are.

import type React from 'react';
import { useContext } from 'react';
import { InProjectFrame } from './frameContext';
import type { UsageAdapter } from '../../shared/UsedByTab.types';
import DangerZoneJsx from '../../shared/DangerZone';
import FilterPillsJsx from '../../shared/FilterPills';
import StudioSectionHeaderJsx from '../../shared/StudioSectionHeader';
import { RequireTier as RequireTierJsx } from '../../licensing/LicenseContext';

type Glyph = React.ComponentType<Record<string, unknown>> | React.ReactElement;

export interface StudioSectionHeaderTab {
    id: string;
    label: React.ReactNode;
    count?: number | string | null;
    tone?: 'neutral' | 'error' | 'warning';
    icon?: Glyph;
    disabled?: boolean;
}

export interface StudioSectionHeaderProps {
    kind?: string;
    icon?: Glyph;
    title?: React.ReactNode;
    onRename?: (next: string) => void;
    renameRequest?: number;
    statusChip?: React.ReactNode;
    tabs?: StudioSectionHeaderTab[];
    activeTab?: string;
    onTab?: (id: string) => void;
    capsule?: React.ReactNode;
    primary?: React.ReactNode;
    extras?: React.ReactNode;
    onBack?: () => void;
    backLabel?: string;
    leading?: React.ReactNode;
    className?: string;
    testId?: string;
}

const StudioSectionHeaderTyped = StudioSectionHeaderJsx as unknown as React.ComponentType<StudioSectionHeaderProps>;

/**
 * Inside the project frame a tab's section header shrinks to its one toolbar
 * row (the actions, at the right end) without the icon tile, the title and the
 * count. A header with a back path (an open team chat) keeps its title.
 */
export function StudioSectionHeader(props: StudioSectionHeaderProps) {
    const framed = useContext(InProjectFrame);
    if (!framed || props.onBack || props.tabs) return <StudioSectionHeaderTyped {...props} />;
    const { capsule, extras, primary, testId, leading } = props;
    if (!capsule && !extras && !primary && !leading) return null;
    return (
        <div className="flex flex-wrap items-center justify-end gap-2 px-4 pt-3 sm:px-8" data-testid={testId}>
            {leading}
            {capsule}
            {extras}
            {primary}
        </div>
    );
}

export const FilterPills = FilterPillsJsx;

interface DangerZoneProps {
    entityName: string;
    /** null = still checking, [] = nothing depends on it. */
    usage?: unknown[] | null;
    adapt?: UsageAdapter | null;
    unchecked?: readonly string[];
    onDelete: (confirmedBreaking: boolean) => Promise<unknown> | unknown;
    kindLabel?: string;
    currentUserId?: string | null;
    notice?: React.ReactNode;
    openLabel?: string;
    requireName?: boolean;
    defaultArmed?: boolean;
    onCancel?: (() => void) | null;
    /** The thing is not something others use: no line about what depends on it. */
    hideUsage?: boolean;
    question?: string;
    confirmLabel?: string;
    className?: string;
}

export const DangerZone = DangerZoneJsx;

export const RequireTier = RequireTierJsx;

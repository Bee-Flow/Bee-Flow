import type { OverviewSession } from './AutomationsOverview/useOverviewSession';
import type { AutomationRowProps } from './AutomationRow';
import type { ProjectContextPillProject } from '@/components/chat/ProjectContextPill';
import type React from 'react';

/** One step of an automation's definition, as the list rows read it. */
export interface AutomationStep {
    id?: string;
    type?: string;
    label?: string;
    icon?: string;
    app?: string;
    appId?: string;
    integrationId?: string;
    tool?: string;
    action?: string;
    [key: string]: unknown;
}

export type DateLike = string | number | Date | null | undefined;

/** What an automation's definition holds, as far as the list rows read it. */
export interface AutomationDefinition {
    trigger?: { id?: string; kind?: string; schedule?: { cron?: string; tz?: string }; appEvent?: { provider: string; event: string } } | null;
    steps?: AutomationStep[] | null;
}

/** An automation (or prompt task) as the library lists it: every member may be missing. */
export interface AutomationRecord {
    id: string;
    title?: string;
    description?: string | null;
    isActive?: boolean;
    isDraft?: boolean;
    liveVersion?: number | null;
    neverLive?: boolean;
    pendingChanges?: number;
    myRole?: string | null;
    lastStatus?: string | null;
    draftTest?: {
        id: string;
        version: number;
        mode: string;
        status: string;
        startedAt: string;
    } | null;
    lastRunAt?: DateLike;
    nextRunAt?: string | null;
    updatedAt?: DateLike;
    createdAt?: DateLike;
    folderId?: string | null;
    triggerType?: string;
    scheduleCron?: string;
    scheduleTz?: string;
    repeatInterval?: string;
    /** The row may carry the full definition (an AutomationDefinition) or none. */
    definition?: unknown;
    [key: string]: unknown;
}

/** The set of automations running right now. */
export interface RunIdSet {
    has(id: string | undefined): boolean;
}

/** One lane of the board. */
export interface OverviewLane {
    id: string;
    label: string;
    rows: AutomationRecord[];
}

/** Builds the props one row, card or tile is given. */
export type RowPropsFn = (a: AutomationRecord) => AutomationRowProps;

export interface AutomationsOverviewProps {
    session?: OverviewSession;
    automations?: AutomationRecord[];
    libraryCount?: number;
    folders?: ProjectContextPillProject[];
    query?: string;
    onClearQuery?: () => void;
    /** Search moves into the toolbar when the library is collapsed. */
    search?: React.ReactNode;
    matchingBlocks?: React.ReactNode;
    hasCreateMenu?: boolean;
    loading?: boolean;
    /** The list read failed: with no rows to show, say so (never "No automations yet"). */
    loadFailed?: boolean;
    onRetry?: (() => unknown) | null;
    activeRunIds?: RunIdSet | null;
    /** The same per-row callbacks the sidebar row gets. */
    rowProps?: RowPropsFn | null;
    onCreate?: (() => void) | null;
    onExplore?: (tab: 'templates' | 'repeating') => void;
    onCreateBlock?: (() => void) | null;
    onCreateFolder?: ((name: string) => unknown) | null;
    canCreate?: boolean;
}

/**
 * "New folder" from the overview's New menu. The sidebar names a folder inline
 * (FolderedAutomationList); a toolbar menu cannot host an input, so the overview
 * gets the same name/commit/cancel as a small dialog instead.
 */
export interface NewFolderDialogProps {
    onCreate: (name: string) => void;
    onClose: () => void;
}

export interface SortHeadProps {
    col: string;
    sort: string;
    reverse?: boolean;
    onSort: (key: string) => void;
    className?: string;
    children?: React.ReactNode;
}

export interface ListViewProps {
    scheduled?: boolean;
    rows: AutomationRecord[];
    rowProps?: RowPropsFn | null;
    activeRunIds?: RunIdSet | null;
    sort: string;
    reverse?: boolean;
    onSort: (key: string) => void;
}

/** The first cell: the trigger tile, the name and one line about it. */
export interface NameCellProps {
    automation: AutomationRecord;
    liveRunning: boolean;
    onSelect?: () => void;
}

export interface ListRowProps {
    scheduled: boolean;
    automation: AutomationRecord;
    props?: AutomationRowProps | null;
    liveRunning: boolean;
}

export interface CardProps {
    automation: AutomationRecord;
    props?: AutomationRowProps | null;
    liveRunning: boolean;
    compact?: boolean;
    hideLifecycle?: boolean;
    folderPath?: string;
}

export interface BoardViewProps {
    batches?: OverviewSession['batches'];
    lanes: OverviewLane[] | null;
    groupBy: string;
    rowProps?: RowPropsFn | null;
    activeRunIds?: RunIdSet | null;
}

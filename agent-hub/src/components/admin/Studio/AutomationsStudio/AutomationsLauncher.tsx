import React, { Suspense, useId, useState } from 'react';
import { History, LayoutTemplate, ScanSearch, Workflow } from 'lucide-react';
import { AutomationHome, type LibraryProps } from '@/components/automation/AutomationListPanes';
import AutomationsOverview from './AutomationsOverview';
import OwnershipReview, { type OwnershipViewer } from './OwnershipReview';
import FindRepeatingWorkTab from './FindRepeatingWorkTab';
import TemplatesTab from './TemplatesTab';
import type { BuilderUrlState } from '@/components/automation/Builder/useBuilderTabUrl';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import scopedStorage from '@/utils/scopedStorage';
import { lazyWithI18n } from '@/utils/lazyWithReload';
import type { RepeatingSuggestion } from '@/api/queries/automation/repeating';
import type { ProjectContextPillProject } from '@/components/chat/ProjectContextPill';
import type { AutomationRowProps } from './AutomationRow';
import type { AutomationRecord, RunIdSet } from './overviewModel';
import { logger } from '@/utils/logger';

// The run history pulls in the whole run viewer: keep it out of the start screen's chunk.
const ExecutionsPanel = lazyWithI18n(() => import('../Executions/ExecutionsPanel'));

/**
 * Right-pane start screen shown when no automation is selected.
 *
 * A tabbed launcher: the library overview
 * first (All automations: list · cards · board), then the ways to make a new
 * one (Find repeating work · Templates) and Runs. There is no "Build with AI"
 * tab any more (owner, 2026-09-28): the + opens a new automation, and its
 * builder has the assistant built in. Nor a Steps tab (same day): building
 * blocks sit in the automations list itself, and the chevron beside every +
 * makes a new one. Panels mount on the first visit and keep their state
 * across switches, including the overview filters and any completed scan.
 * The chosen tab persists per-user via scopedStorage.
 *
 * The default tab is the overview (it has its own empty state with a create
 * button). A saved choice wins; a saved choice for a tab that no longer exists
 * (the retired 'build' and 'steps') falls back to the overview.
 */
// `{ id, key, en }`: the label is a translation key with its English beside
// it, read as t(tab.key, tab.en); the i18n guard checks every key here.
const TABS = [
    { id: 'overview', key: 'automations.tabs.overview', en: 'All automations' },
    { id: 'repeating', key: 'automations.tabs.repeating', en: 'Find repeating work' },
    { id: 'templates', key: 'automations.tabs.templates', en: 'Templates' },
    { id: 'history', key: 'automations.header.view_runs', en: 'Runs' },
] as const;
type LauncherTab = typeof TABS[number]['id'];
const TAB_KEY = 'automationsStartTab';

interface AutomationsLauncherProps {
    library?: LibraryProps;
    viewer?: OwnershipViewer | null;
    runLocation?: {
        view: string | null;
        runId: string | null;
        stepId: string | null;
        navigate: (state: Partial<BuilderUrlState>) => void;
    };
    onCreateAutomation: () => void;
    onOpenAutomation: (id: string) => void;
    onCreateStep?: (() => void) | null;
    onEditingChange?: ((editing: boolean) => void) | null;
    automations?: AutomationRecord[];
    /** The full personal library, independent of the sidebar search. */
    runAutomations?: AutomationRecord[];
    folders?: ProjectContextPillProject[];
    automationRowProps?: ((a: AutomationRecord) => AutomationRowProps) | null;
    onPickTemplate: (templateId: string) => Promise<void>;
    onBuildSuggestion: (s: RepeatingSuggestion | null | undefined) => void;
    onAskSuggestion: (s: RepeatingSuggestion | null | undefined) => void;
    onCreateFolder?: ((name: string) => unknown) | null;
    automationsQuery?: string;
    automationsLoading?: boolean;
    /** The list read failed; the overview says so instead of "No automations yet". */
    automationsLoadFailed?: boolean;
    onRetryAutomations?: (() => unknown) | null;
    activeRunIds?: RunIdSet | null;
    canCreateAutomation?: boolean;
}

function CreationUnavailable() {
    const { t } = useTranslation();
    return (
        <p role="status" className="m-0 py-4 text-sm text-[var(--text-secondary)]">
            {t('automation_library.unavailable', 'You need permission to create automations to use this view.')}
        </p>
    );
}

/** Most recent first. Store only the active tab across sessions. */
function useLauncherTabs(location: AutomationsLauncherProps['runLocation']) {
    const openRuns = location?.view === 'runs' || !!location?.runId;
    const [visited, setVisited] = useState(() => {
        if (openRuns) return ['history'] as LauncherTab[];
        let saved = null;
        try { saved = scopedStorage.getItem(TAB_KEY); } catch (err) { logger.debug('storage best-effort', err); }
        return [TABS.find(tab => tab.id === saved)?.id ?? 'overview'];
    });
    useAdjustOnChange([openRuns, location?.runId], () => {
        if (openRuns) setVisited(previous => ['history', ...previous.filter(id => id !== 'history')]);
    });
    const selectTab = (id: LauncherTab) => {
        if (id !== 'history' && openRuns) location?.navigate({ replace: true });
        setVisited(previous => [id, ...previous.filter(value => value !== id)]);
        try { scopedStorage.setItem(TAB_KEY, id); } catch (err) { logger.debug('storage best-effort', err); }
    };
    return { activeTab: visited[0], selectTab, visited };
}

export default function AutomationsLauncher({
    library, viewer, runLocation, onCreateAutomation, onOpenAutomation, onPickTemplate, onBuildSuggestion, onAskSuggestion,
    // A new building block, offered beside "New automation" in the overview.
    onCreateStep = null, onEditingChange = null,
    // "New folder" — the third entry in the overview's New menu (BFSF-478).
    onCreateFolder = null,
    // The overview tab: the sidebar's (filtered) automations, the filter that
    // produced them, folders for the board's folder lanes, the live-run poll,
    // and the per-row callback builder the sidebar rows use.
    automations = [], runAutomations = automations, automationsQuery = '', automationsLoading = false, automationsLoadFailed = false, onRetryAutomations = null, folders = [], activeRunIds = null,
    automationRowProps = null, canCreateAutomation = true,
}: AutomationsLauncherProps) {
    const prefix = useId();
    const { activeTab, selectTab, visited } = useLauncherTabs(runLocation);

    const tabs = <LauncherControls prefix={prefix} active={activeTab} onSelect={selectTab} viewer={viewer} />;
    const panelProps = (id: LauncherTab) => ({
        role: 'tabpanel', id: `${prefix}-panel-${id}`, 'aria-labelledby': `${prefix}-tab-${id}`, hidden: activeTab !== id,
    });
    const panels = (search?: React.ReactNode) => (
        <div className="@container/launcher h-full flex flex-col min-h-0">
            <div {...panelProps('overview')} className="flex-1 min-h-0">
                {visited.includes('overview') && (
                    <AutomationsOverview
                        session={library?.session}
                        automations={automations} libraryCount={runAutomations.length}
                        query={automationsQuery}
                        onClearQuery={library ? () => library.setSearchQuery('') : undefined}
                        search={search}
                        matchingBlocks={search ? library?.matchingBlocks : null}
                        loading={automationsLoading}
                        loadFailed={automationsLoadFailed}
                        onRetry={onRetryAutomations}
                        folders={folders}
                        activeRunIds={activeRunIds}
                        rowProps={automationRowProps}
                        onCreate={onCreateAutomation}
                        onExplore={id => {
                            selectTab(id);
                            document.getElementById(`${prefix}-tab-${id}`)?.focus();
                        }}
                        onCreateBlock={onCreateStep}
                        onCreateFolder={onCreateFolder}
                        canCreate={canCreateAutomation}
                        hasCreateMenu={!!library}
                    />
                )}
            </div>
            {/* A finished scan, a template search and a run selection survive
                switching tabs. Each panel keeps its own scroll position. */}
            <div {...panelProps('repeating')} className="min-h-0 flex-1 overflow-y-auto">
                {visited.includes('repeating') && (
                    <div className="mx-auto p-5 @[50rem]/launcher:p-8 max-w-5xl">
                        {canCreateAutomation ? <FindRepeatingWorkTab onBuildSuggestion={onBuildSuggestion} onAskSuggestion={onAskSuggestion} /> : <CreationUnavailable />}
                    </div>
                )}
            </div>
            <div {...panelProps('templates')} className="min-h-0 flex-1 overflow-y-auto">
                {visited.includes('templates') && (
                    <div className="mx-auto px-4 py-6 @[50rem]/launcher:p-8 max-w-7xl">
                        {canCreateAutomation ? <TemplatesTab onPickTemplate={onPickTemplate} /> : <CreationUnavailable />}
                    </div>
                )}
            </div>
            <div {...panelProps('history')} className="flex-1 min-h-0">
                {visited.includes('history') && <Suspense fallback={null}>
                    <ExecutionsPanel
                        scope="global" active={activeTab === 'history'}
                        libraryAutomations={runAutomations}
                        initialRunId={runLocation?.runId} initialStepId={runLocation?.stepId}
                        onRunStateChange={(state, { replace }) => runLocation?.navigate({ view: 'runs', ...state, replace })}
                        onOpenEditor={onOpenAutomation}
                        onEditingChange={onEditingChange}
                    />
                </Suspense>}
            </div>
        </div>
    );
    if (library) return <AutomationHome library={library} tabs={tabs}>{panels}</AutomationHome>;
    return (
        <div className="flex flex-col h-full min-h-0">
            {tabs}
            <div className="flex-1 min-h-0">{panels()}</div>
        </div>
    );
}

function LauncherControls({ viewer, ...tabs }: React.ComponentProps<typeof TabBar> & Pick<AutomationsLauncherProps, 'viewer'>) {
    return (
        <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1"><TabBar {...tabs} /></div>
            <OwnershipReview viewer={viewer} />
        </div>
    );
}

/** Which tab an arrow, Home or End key moves to from `at`; -1 for any other key. */
function tabAfterKey(key: string, at: number): number {
    if (key === 'ArrowRight') return (at + 1) % TABS.length;
    if (key === 'ArrowLeft') return (at - 1 + TABS.length) % TABS.length;
    if (key === 'Home') return 0;
    if (key === 'End') return TABS.length - 1;
    return -1;
}

/**
 * The launcher's tab bar, as a tablist: Left/Right and Home/End move between
 * the tabs, and only the selected tab is in the Tab order.
 */
const TAB_ICONS = { overview: Workflow, repeating: ScanSearch, templates: LayoutTemplate, history: History };

function TabBar({ prefix, active, onSelect }: { prefix: string; active: LauncherTab; onSelect: (id: LauncherTab) => void }) {
    const { t } = useTranslation();
    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const to = tabAfterKey(e.key, TABS.findIndex(tab => tab.id === active));
        if (to < 0) return;
        e.preventDefault();
        onSelect(TABS[to].id);
        e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    };
    return (
        <div
            role="tablist"
            aria-label={t('automations.tabs.label', 'Automations views')}
            onKeyDown={onKeyDown}
            className="@container/tabs flex items-stretch justify-center"
            data-tour="automation-start-tabs"
        >
            {TABS.map(tab => {
                const Icon = TAB_ICONS[tab.id];
                const isActive = active === tab.id;
                const label = t(tab.key, tab.en);
                return (
                    <button
                        key={tab.id}
                        type="button"
                        id={`${prefix}-tab-${tab.id}`}
                        role="tab"
                        aria-controls={`${prefix}-panel-${tab.id}`}
                        aria-selected={isActive}
                        aria-label={label}
                        title={label}
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => onSelect(tab.id)}
                        className={`flex items-center justify-center min-w-0 gap-2 h-11 @[62rem]/library:h-[3.875rem] px-2 @[38rem]/tabs:px-1.5 @[40rem]/tabs:px-2 @[43rem]/tabs:px-3.5 border-b-2 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                            isActive ? 'border-[var(--accent-primary)] text-[var(--text-primary)]' : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]/50'
                        }`}
                    >
                        <Icon size={16} aria-hidden="true" className="shrink-0 @[33rem]/tabs:hidden @[38rem]/tabs:block" />
                        <span className={isActive ? 'truncate' : 'hidden truncate @[33rem]/tabs:inline'}>{label}</span>
                    </button>
                );
            })}
        </div>
    );
}

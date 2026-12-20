import { useMemo, useState } from 'react';
import { AutomationFlyout, AutomationListSection, type LibraryProps } from './AutomationListPanes';
import GoLiveDialog from './Builder/header/GoLiveDialog';
import BuilderShell from './Builder/BuilderShell';
import { patternOriginOf } from './Builder/usePatternOrigin';
import { buildMessageFromPattern } from './patternMessage';
import useAutomationLibrary from './useAutomationLibrary';
import useAutomationRouting, { historyRun } from './useAutomationRouting';
import useDescribedBrief from './useDescribedBrief';
import { useDesignerList } from './useDesignerList';
import { createFromTemplate, useDesignerState, type DesignerState, useQuickSwitcher, useStudioChromeSync } from './useDesignerShell';
import { useTranslation } from '../../hooks/useTranslation';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { MoveToFolderDialog } from '../admin/Studio/AutomationsStudio/FolderedAutomationList';
import FileFeedbackDialog from './FileFeedbackDialog';
import DeleteToTrashDialog from '../admin/Studio/AutomationsStudio/DeleteToTrashDialog';
import { useOverviewSession } from '../admin/Studio/AutomationsStudio/AutomationsOverview/useOverviewSession';
import AutomationsLauncher from '../admin/Studio/AutomationsStudio/AutomationsLauncher';
import QuickSwitcher from '../admin/Studio/AutomationsStudio/QuickSwitcher';
import { parseAppRefParam, stickyFrom } from '../admin/Studio/studioRoutes';
import { useEntitlements } from '../licensing/EntitlementsContext';
import useConfirm from '../shared/useConfirm';
import type { AutomationLibrary, AutomationListRow } from './useAutomationLibrary';
import useImportEntries from './useImportEntries';
import type { BuilderTab } from './Builder/useBuilderTabUrl';
import type { AutomationRouting } from './useAutomationRouting';
import type { AppUserLike } from '../projects/workspace/types';
import type { AutomationRowProps } from '../admin/Studio/AutomationsStudio/AutomationRow';
import type { AppRef } from '../admin/Studio/AppStudio/inspector/appDefinition';
import { RepeatingSuggestion } from '../../api/queries/automation/repeating';

/** URL ?view= word → builder tab id. The id stays 'history' (BFSF-343); only the URL and the labels say "runs". */
const viewToTab = (view: string | null): BuilderTab | null => (view === 'runs' ? 'history' : (view === 'settings' || view === 'versions' || view === 'build' ? view : null));

/**
 * Right pane: the start screen, the Automations builder, or a Step builder. */
interface DesignerRightPaneProps {
    home: LibraryProps;
    library: AutomationLibrary;
    routing: AutomationRouting;
    automationsAllowed: boolean;
    selectedAutomationId: string | null;
    activeAppRef: AppRef | null;
    initialBuilderView: string | null;
    visibleAutomations: AutomationListRow[];
    query: string;
    designer: DesignerState;
    initialRunId: string | null;
    initialRunStepId: string | null;
    initialFlowletKey: string | null;
    user: AppUserLike | null;
    rowProps: (a: AutomationListRow) => AutomationRowProps;
    /** The title a "Describe it" brief was given, for the draft its first send creates. */
    seedMetadata: { title: string } | null;
    /** 'describe' while the open build is a Studio "Describe it" brief. */
    initialWorkMode: string | null;
}

const EMPTY_LOCATION = { initialBuilderView: null, initialRunId: null, initialRunStepId: null, initialFlowletKey: null };

function DesignerRightPane({
    designer: d, library, routing, home, automationsAllowed, selectedAutomationId, activeAppRef, initialBuilderView,
    initialRunId, initialRunStepId, initialFlowletKey, user, visibleAutomations, query, rowProps, seedMetadata, initialWorkMode,
}: DesignerRightPaneProps) {
    const { t } = useTranslation();
    const onNewBlock = automationsAllowed ? d.onNewBlock : null;
    const stepBuilderOpen = d.builderStepId !== null && automationsAllowed;
    const builderOpen = (d.builderAutomationId !== null || d.openingBuilder) && automationsAllowed;
    const initialTab = viewToTab(initialBuilderView) ?? d.builderInitialTab;
    if (stepBuilderOpen) {
        return (
            <BuilderShell
                key={`step:${d.builderStepId || `new:${d.newBuilderNonce}`}`}
                mode="step"
                automationId={d.builderStepId || null}
                initialTab={initialTab}
                initialRunId={initialRunId}
                initialRunStepId={initialRunStepId}
                onBuilderStateChange={routing.pushBuilderState}
                onBack={() => { d.setBuilderStepId(null); d.setBuilderInitialTab(null); }}
                onOpenList={() => d.setListFlyoutOpen(true)}
                onAutomationIdResolved={(id) => { if (id) d.setBuilderStepId(id); }}
                onPublished={() => { library.fetchSteps(); }}
                user={user}
            />
        );
    }
    if (builderOpen) {
        // A brief and its inputs belong only to the new builder they seeded.
        const brief = d.builderAutomationId ? {} : {
            initialChatInput: d.presetChatInput, autoSendInput: d.autoSendInput, patternOrigin: d.patternOrigin,
        };
        return (
            <BuilderShell
                // `key` forces a fresh mount when the user switches
                // between automations in the sidebar — without it the
                // builder reuses internal state from the previously-
                // opened automation, which made the second click look
                // like a no-op. New builds key on a per-open nonce so
                // a second Plus never inherits the previous flow's
                // chat/draft (builderAutomationId stays '' for a new
                // build's whole life).
                key={d.builderAutomationId || `new:${d.newBuilderNonce}`}
                automationId={d.builderAutomationId || null}
                initialTab={initialTab}
                initialRunId={historyRun(library.automations, d.builderAutomationId, d.builderInitialTab, initialRunId, initialBuilderView)}
                initialRunStepId={initialRunStepId}
                initialAppRef={activeAppRef}
                onBuilderStateChange={routing.pushBuilderState}
                onBack={() => {
                    d.setBuilderAutomationId(null); d.setBuilderInitialTab(null); d.setOpeningBuilder(false);
                    d.setPresetChatInput(''); d.setAutoSendInput(null); d.setPatternOrigin(null);
                }}
                onOpenList={() => d.setListFlyoutOpen(true)}
                // Workflow-level action inside the editor (BFSF-405); only a
                // persisted automation can be exported.
                onExportJson={selectedAutomationId
                    ? () => library.exportAutomationJson(
                        library.automations.find(a => a.id === selectedAutomationId) || { id: selectedAutomationId, title: '' },
                    )
                    : undefined}
                // Carry the lazily-created id up so the URL/refresh path
                // can reopen a brand-new automation. Never changes the
                // BuilderShell `key`, so it doesn't remount mid-build.
                onAutomationIdResolved={d.setLiveAutomationId}
                onRecoveredDraft={id => {
                    d.setBuilderInitialTab(null);
                    d.setListFlyoutOpen(false);
                    d.setBuilderAutomationId(id);
                    void library.fetchAutomations();
                }}
                // Flowlet (layer) scope ↔ URL. initialFlowletKey restores
                // the drilled-into flowlet on refresh/back; onScopeChange
                // pushes the scope into the path as the user navigates.
                initialScopeKey={initialFlowletKey}
                onScopeChange={routing.handleScopeChange}
                user={user}
                {...brief}
                seedMetadata={seedMetadata}
                initialWorkMode={initialWorkMode}
            />
        );
    }
    return (
        <AutomationsLauncher
            library={home}
            viewer={user}
            runLocation={{
                view: initialBuilderView,
                runId: initialRunId, stepId: initialRunStepId, navigate: routing.pushBuilderState,
            }}
            onCreateAutomation={d.onPlus}
            onOpenAutomation={(id) => { if (automationsAllowed) d.setBuilderAutomationId(id); }}
            onPickTemplate={(templateId: string) => automationsAllowed ? createFromTemplate(templateId, {
                t, automationApi: library.automationApi,
                fetchAutomations: library.fetchAutomations,
                open: (newId) => {
                    d.setBuilderInitialTab(null); // a template opens on the Editor
                    d.setBuilderAutomationId(newId);
                },
            }) : Promise.resolve()}
            // "Build this" — open a fresh builder and auto-fire the spec: the
            // pattern's draft trigger and steps, rhythm and template
            // (patternMessage.ts), so the builder has full context.
            onBuildSuggestion={(s: RepeatingSuggestion|null|undefined) => {
                if (!automationsAllowed) return;
                d.onPlus();
                d.setAutoSendInput(buildMessageFromPattern(s));
                d.setPatternOrigin(patternOriginOf(s));
            }}
            // "Adjust first" — prefill the same spec so the user can edit before sending.
            onAskSuggestion={(s: RepeatingSuggestion|null|undefined) => {
                if (!automationsAllowed) return;
                d.onPlus();
                d.setPresetChatInput(buildMessageFromPattern(s));
                d.setPatternOrigin(patternOriginOf(s));
            }}
            // "New building block", beside "New automation" in the
            // overview's split button.
            onCreateStep={onNewBlock}
            // "New folder" — folders organize the overview too
            // (folder pills + board lanes), so making one belongs
            // in its New menu as well (BFSF-478).
            onCreateFolder={automationsAllowed ? library.createFolder : null}
            // All automations tab — the same rows, filter and
            // per-row actions the sidebar draws, in list / cards /
            // board form.
            automations={visibleAutomations}
            runAutomations={library.automations}
            automationsQuery={query}
            automationsLoading={library.automationsLoading}
            automationsLoadFailed={library.automationsLoadFailed}
            onRetryAutomations={library.fetchAutomations}
            folders={library.folders}
            activeRunIds={library.activeRunIds}
            automationRowProps={rowProps}
            canCreateAutomation={automationsAllowed}
        />
    );
}

interface AITasksDesignerProps {
    initialTaskId?: string | null;
    initialStepId?: string | null;
    initialFlowletKey?: string | null;
    initialBuilderView?: string | null;
    initialRunId?: string | null;
    initialRunStepId?: string | null;
    initialFrom?: string | null;
    onNavigate?: ((path: string, opts?: { replace?: boolean }) => void) | null;
    user?: AppUserLike | null;
    embedded?: boolean;
    onEditingChange?: (editing: boolean) => void;
}

export default function AITasksDesigner({ initialTaskId = null, initialStepId = null, initialFlowletKey = null, initialBuilderView = null, initialRunId = null, initialRunStepId = null, initialFrom = null, onNavigate, embedded = false, user = null, onEditingChange }: AITasksDesignerProps) {
    const { confirm, confirmDialog } = useConfirm();
    // Unified entitlements snapshot — replaces the legacy user?.betaFeatures
    // reads so the UI matches the server's requireCapability gating exactly
    // (super-admins are granted every beta by the resolver itself).
    const ent = useEntitlements();
    const automationsAllowed = !ent.loading && ent.can('automations');
    const designer = useDesignerState(automationsAllowed);
    const overviewSession = useOverviewSession();
    const {
        builderAutomationId, setBuilderAutomationId, setBuilderInitialTab, openingBuilder, setOpeningBuilder,
        liveAutomationId, setLiveAutomationId, movingAutomation, setMovingAutomation, builderStepId, setBuilderStepId,
        listFlyoutOpen, setListFlyoutOpen, searchQuery, setSearchQuery, flyoutFilterRef, automationEditing, onPlus, onNewBlock,
    } = designer;
    const library = useAutomationLibrary({
        confirm, builderAutomationId, openingBuilder, builderStepId, listFlyoutOpen,
        setBuilderAutomationId, setBuilderInitialTab, setBuilderStepId, setOpeningBuilder, setListFlyoutOpen,
    });
    const { automations, folders, moveToFolder } = library;

    // The id of the automation currently open in the editor. Drives the
    // URL path so a refresh (or browser back/forward) reopens it. The builder
    // id wins; a brand-new draft falls back to the id BuilderShell reports once
    // it lazily creates the row.
    const selectedAutomationId = builderAutomationId === '' ? liveAutomationId : builderAutomationId;
    // A switch made in the UI commits before the shell echoes the new path.
    // A tab, run and flowlet from the previous editor must never seed the next one.
    const sameRoute = builderStepId !== null ? builderStepId === initialStepId : selectedAutomationId === initialTaskId;
    useAdjustOnChange([initialTaskId, initialStepId, initialBuilderView], () => setBuilderInitialTab(null));

    // ── ?from=app:… — the button this builder was opened from ──────────────
    // The rule itself lives beside the `?from=` contract in studioRoutes.js —
    // it is about what the token means, not about this component.
    // Kept from render to render: the next value depends on the last one, so it is
    // state adjusted during render (stickyFrom returns the same object when nothing
    // changes, so this settles after at most one extra pass).
    const [fromState, setFromState] = useState<{ automationId: string | null; token: string | null }>(
        () => ({ automationId: initialTaskId || null, token: initialFrom || null }));
    const nextFrom = stickyFrom(fromState, selectedAutomationId) as { automationId: string | null; token: string | null };
    if (nextFrom !== fromState) setFromState(nextFrom);
    const activeFromToken = nextFrom.token;
    const activeAppRef = useMemo(() => parseAppRefParam(activeFromToken), [activeFromToken]);

    // Editing-signal: only the Automations builder requests fullscreen chrome
    // collapse. Editing a regular automation keeps the Studio top-tabs visible
    // so users don't lose their place — automations is a section inside Studio,
    // not a separate screen.
    useStudioChromeSync(automationEditing, onEditingChange, setListFlyoutOpen);

    const routing = useAutomationRouting({
        initialTaskId, initialFlowletKey, initialStepId, embedded, onNavigate,
        initialBuilderView, initialRunId, initialRunStepId,
        automations, selectedAutomationId, builderAutomationId, liveAutomationId,
        builderStepId, builderInitialTab: designer.builderInitialTab, activeFromToken,
        setBuilderAutomationId, setBuilderStepId, setOpeningBuilder, setLiveAutomationId,
    });

    const { seedMetadata, initialWorkMode } = useDescribedBrief(initialTaskId, automationsAllowed, designer);
    const { windmill, openApi } = useImportEntries(designer, library);

    const { quickSwitcherOpen, setQuickSwitcherOpen, onPickFromSwitcher } = useQuickSwitcher({
        embedded, automationsAllowed, openBlock: designer.openBlock, setListFlyoutOpen, setBuilderInitialTab, setBuilderStepId, setBuilderAutomationId,
    });
    const { q, quickSwitcherItems, visibleAutomations, visibleSteps, makeAutomationRowProps, editingBlock, blocksGroup } = useDesignerList({
        designer, library, automationsAllowed, onPickFromSwitcher,
    });
    const listSectionProps = { library, canManage: automationsAllowed, visibleAutomations, visibleStepCount: visibleSteps.length, filtering: !!q };
    const onNewBlockIfAllowed = automationsAllowed ? onNewBlock : null;

    return (
        <div
            className="flex h-full bg-[var(--bg-primary)]"
            // Match the exact conditions that register useQuickSwitcher.
            data-quick-open-owner={embedded && automationsAllowed ? 'automations' : undefined}
        >
            {/* overflow-clip, not -hidden: a clipped box is no scroll container, so a focus jump (BFSF-491) cannot slide the whole builder out of view. */}
            <section className="flex-1 min-w-0 overflow-clip">
                <DesignerRightPane
                    home={{
                        session: overviewSession,
                        importAutomationFile: library.importAutomationFile,
                        searchQuery, setSearchQuery, onPlus,
                        onOpenQuickSwitcher: automationsAllowed ? () => setQuickSwitcherOpen(true) : undefined,
                        onNewBlock: onNewBlockIfAllowed,
                        onImportWindmill: automationsAllowed ? windmill.openDialog : null,
                        onImportWorkflows: automationsAllowed ? windmill.openWorkflows : null,
                        onImportOpenApi: automationsAllowed ? openApi.openDialog : null,
                        canCreate: automationsAllowed,
                        onCreateFolder: automationsAllowed ? library.createFolder : null,
                        matchingBlocks: q && (visibleSteps.length > 0 || library.stepsLoadFailed) ? blocksGroup() : null,
                        list: (
                            <AutomationListSection
                                {...listSectionProps}
                                rowProps={(a: AutomationListRow) => makeAutomationRowProps(a)}
                                afterFolders={blocksGroup()}
                            />
                        ),
                    }}
                    designer={designer}
                    library={library}
                    routing={routing}
                    automationsAllowed={automationsAllowed}
                    selectedAutomationId={selectedAutomationId}
                    activeAppRef={activeAppRef}
                    {...(sameRoute ? { initialBuilderView, initialRunId, initialRunStepId, initialFlowletKey } : EMPTY_LOCATION)}
                    user={user}
                    visibleAutomations={visibleAutomations}
                    query={q}
                    rowProps={(a: AutomationListRow) => makeAutomationRowProps(a)}
                    seedMetadata={seedMetadata}
                    initialWorkMode={initialWorkMode}
                />
            </section>
            {/* BFSF-404: the sidebar above is gone from the tree the moment
                a builder is open — this is the in-editor way back to the
                list + its per-item actions menu, reached via the list icon
                BuilderHeader renders next to "Back to Automations". */}
            <AutomationFlyout
                open={automationEditing && listFlyoutOpen}
                onClose={() => setListFlyoutOpen(false)}
                filterRef={flyoutFilterRef}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                onPlus={onPlus}
                onNewBlock={onNewBlockIfAllowed}
            >
                {/* With a building block open, the blocks lead the list, opened. */}
                <AutomationListSection
                    {...listSectionProps}
                    rowProps={(a: AutomationListRow) => makeAutomationRowProps(a, { fromFlyout: true })}
                    leading={editingBlock ? blocksGroup({ inFlyout: true }) : null}
                    afterFolders={editingBlock ? null : blocksGroup({ inFlyout: true })}
                />
            </AutomationFlyout>
            <QuickSwitcher
                open={quickSwitcherOpen}
                items={quickSwitcherItems}
                onPick={onPickFromSwitcher}
                onClose={() => setQuickSwitcherOpen(false)}
            />
            <MoveToFolderDialog
                automation={movingAutomation}
                folders={folders}
                onPick={(folderId: string|null) => { moveToFolder((movingAutomation as NonNullable<typeof movingAutomation>).id, folderId); setMovingAutomation(null); }}
                onClose={() => setMovingAutomation(null)}
            />
            {/* Confirm-delete for an automation: it moves to the trash, runs kept. */}
            <DeleteToTrashDialog
                automation={library.pendingDeleteAutomation}
                onConfirm={library.confirmDeleteAutomation}
                onCancel={() => library.setPendingDeleteAutomation(null)}
            />
            {automationsAllowed && library.activation && (
                <GoLiveDialog
                    action="activate"
                    automation={library.activation}
                    onCancel={library.cancelActivation}
                    onConfirm={library.confirmActivation}
                    onEdit={library.editActivation}
                />
            )}
            {library.fileFeedback && <FileFeedbackDialog feedback={library.fileFeedback} onClose={() => library.setFileFeedback(null)} />}
            {confirmDialog}
            {windmill.dialog}
            {openApi.dialog}
        </div>
    );
}


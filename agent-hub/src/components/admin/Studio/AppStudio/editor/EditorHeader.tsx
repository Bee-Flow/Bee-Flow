import { ArrowLeft } from 'lucide-react';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { lazy } from '@/utils/lazyWithReload';
import Spinner from '@/components/shared/Spinner';
import DraftHistory from './DraftHistory';
import CodeRebuildCue from '../code/CodeRebuildCue';
import { useAdvancedMode } from './advancedMode';
import { useEditorChrome } from './EditorChromeContext';
import AppIdentity from './header/AppIdentity';
import ConflictDialog from './header/ConflictDialog';
import DeviceSwitch from './header/DeviceSwitch';
import { mayDo } from '../collab/buildRights';
import type { BuildRight } from '../collab/buildRights';
import useWaitingCount from '../collab/useWaitingCount';
import { OwnerPublishes, PendingPublicationBadge, PublishPill, SaveNoticesControl, ViewSegments } from './header/HeaderControls';
import { PANEL_VIEWS, focusAiComposer, publishStateOf, resolvePathTarget } from './header/headerModel';
import type { HeaderApp, HeaderView, PanelView, RevealTarget } from './header/headerModel';
import { MoreMenu, ViewAsMenu } from './header/HeaderMenus';
import { HeaderViewRows, LeaveRolesDialog, PreviewRoleBanner } from './header/HeaderRows';
import { useCommandActions } from './header/useCommandActions';
import type { DefinitionRole } from './header/useCommandActions';
import { useFlushGuards } from './header/useFlushGuards';
import type { FlushResult } from './header/useFlushGuards';
import { useHeaderView } from './header/useHeaderView';
import { usePendingPublication } from './header/usePendingPublication';
import CommandPalette from './CommandPalette';
import { countWiredLogic } from './logicRows';
import { toSaveNotices } from './saveNotices';
import type { SavePayload } from './saveNotices';
import { SaveStatusChip as SaveStatusChipJs } from './SaveStatusPill';
import type { SaveFailureKind } from './saveFailure';
import IconButton from '@/components/shared/IconButton';
import { managedOf, managedRefusalOf } from '@/components/shared/managedPart';
import type { ManagedBannerInfo } from '@/components/shared/managedPart';
import ManagedPartBanner from '@/components/shared/ManagedPartBanner';
import type { AppDefinition } from '../inspector/appDefinition';
import { useAppEditorState } from '../state/appEditorState';
import { listDefinitionRoles } from '../state/definitionOps';
import TestsStatusDot from '../tests/TestsStatusDot';
import { studioAppsApi } from '../studioAppsApi';
import { askForAccess } from '../rbac/privacy/accessAsk';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';

export { PANEL_VIEWS };

// SaveStatusPill is TypeScript now; the alias keeps the compiled text.
const SaveStatusChip = SaveStatusChipJs;
// The Logic view (the logic table and the run log) loads when it opens, not with the canvas.
/** The commands of the palette that are an owner's part, by the right they need (collab/buildRights.ts). */
const OWNER_COMMANDS: Record<string, BuildRight> = { 'cmd-publish': 'publish', 'cmd-versions': 'versions', 'cmd-runs': 'run_log', 'cmd-ai': 'ai_builder' };
const LogicPane = lazy(() => import('./LogicPane'));
// The publish dialog (with the check before publication) and the version history load when opened.
const PublishModal = lazy(() => import('./PublishModal'));
const VersionHistoryModal = lazy(() => import('./header/VersionHistoryModal'));

/**
 * App Studio editor — the top bar (Studio artboard 1b, row 1), and the rows
 * it decides about:
 *
 *   ← · [app tile] name · "Saved · v12" · ● · ‹Edit · Preview · Data · Logic n ·
 *   Roles · Tests› · "⚠ 1 to check" · "View as ▾" · (check runs) · [● LIVE | Publish] · ⋯
 *
 * The dot after the save status is the tests' state (tests/TestsStatusDot).
 * The six segments are one control: Edit and Preview are the canvas's two
 * MODES (AppEditorContext); Data, Logic, Roles and Tests are VIEWS that replace the
 * canvas (EditorViews). The header owns which one is open (header/
 * useHeaderView) and tells the shell through `onViewChange(view)` so it can
 * hide the canvas and the inspector; a mode change from elsewhere (⌘K
 * "Switch to Preview", a hotkey) closes any open view. Under the header, in
 * EDIT view only, it mounts EditorToolRow — undo/redo, the screen pills and
 * the component chips — so the whole editing chrome lives in two rows.
 *
 * "View as ▾" is a capsule that opens a menu (header/HeaderMenus); the
 * publish control is the shared StatusActionPill split over `publishState`
 * (statusOf.app), Live | Publish; ⌘K, version history and "View as role…"
 * sit in the ⋯ menu. The conflict dialog ("changed in another tab") also
 * renders here — the shell owns the conflict state and hands down the two
 * resolutions.
 *
 * All editing controls disable under streamLock; Preview/Close stay live so
 * the user is never trapped while the AI streams.
 *
 * The header lives in the CENTER column, whose width is whatever the chat
 * pane and inspector leave over — so it responds to its OWN width (a named
 * @container/edhead), not the viewport. The fit stages:
 *   wide      — every control with its text label
 *   <1160px   — preview folds secondary labels first to fit the device switch
 *   <1370px   — View as keeps the role name and the publish pill folds its words
 *   <830px    — secondary labels fold, then Preview, then Edit and Data below 565px
 *   <@4xl     — View as keeps an eye icon for owners with roles, then folds into ⋯. The notice keeps
 *               its icon and number (the sentence is its name and tooltip)
 *   <955px    — the save chip keeps its icon (its words become the tooltip)
 *   <44rem    — the kind tile leaves, the gaps narrow, and a failed save keeps
 *               its icon and its action (the sentence is the tooltip)
 *   <36rem    — the save chip shows only while a save is under way
 * The tests dot stays at every width: it is the only place that says a test
 * fails. The row never wraps: a wrapped header put the ⋯ button or the publish
 * pill on a second line and moved everything below it. The tabs never shrink
 * (they take the free space, so they sit centred); the app name and a failed
 * save's sentence are what give way and truncate. Measured in a browser: one
 * line without overlap from a 560px column in the editing view (a 1280px
 * screen with the chat pane and inspector at their defaults leaves 620), and
 * from 706px in the Preview, which has no inspector. The center column clips
 * (AppEditorShell), so nothing can paint over the inspector (which is what
 * the old fixed row did — a positioned header paints ABOVE later static
 * siblings).
 */

export interface EditorHeaderProps {
    app: HeaderApp;
    /** The panel view the editor opens on ('data' for a link to the data model); the canvas when absent. */
    initialView?: PanelView | null;
    onAppUpdated?: (app: HeaderApp) => void;
    onClose?: () => void;
    onCommit: (def: AppDefinition) => void;
    canUndo?: boolean;
    canRedo?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    saveStatus?: string;
    saveError?: string | null;
    /** Why the last save failed (./saveFailure), said in plain words by the save capsule. */
    saveErrorKind?: SaveFailureKind | null;
    saveNotices?: SavePayload | null;
    onFlush?: () => Promise<FlushResult> | FlushResult;
    conflict?: unknown;
    onConflictLoadLatest?: () => void;
    onConflictOverwrite?: () => void;
    onConflictDismiss?: () => void;
    onServerDefinition?: (definition: AppDefinition | null | undefined, version: unknown) => void;
    commandOpen?: boolean;
    onCommandOpenChange?: (open: boolean) => void;
    onViewChange?: ((view: HeaderView) => void) | null;
    logicView?: ReactNode;
}

/**
 * Managed by a Solution stage (design 9). `managed` rides on the row
 * (studioAppsApi.getApp carries it over from the GET). A refused write on a
 * tab opened before the stage took the app over (409 managed_part) turns the
 * same switch. Managed means read-only for real: the canvas is held in
 * Preview, the AI builder and Restore are gone, and Publish becomes the
 * audience picker alone.
 */
function useManaged(app: HeaderApp, mode: string, dispatch: ReturnType<typeof useAppEditorState>['dispatch']) {
    const [refusal, setRefusal] = useState<ManagedBannerInfo | null>(null);
    const managedPart = managedOf(app) ?? refusal?.managed ?? null;
    const isManaged = !!managedPart || refusal != null;
    const noteRefusal = useCallback((err: unknown) => {
        const info = managedRefusalOf(err);
        if (info) setRefusal(info);
        return !!info;
    }, []);
    useEffect(() => {
        if (isManaged && mode === 'edit') dispatch({ type: 'set_mode', mode: 'preview' });
    }, [isManaged, mode, dispatch]);
    return { refusal, managedPart, isManaged, noteRefusal };
}

/**
 * The numbers on the view segments: the wired logic on Logic, and on Roles how many builders'
 * changes wait for the owner.
 */
function useSegmentCounts(definition: AppDefinition | null, appId: string | undefined) {
    const logicCount = useMemo(() => countWiredLogic(definition), [definition]);
    return { logicCount, waitingCount: useWaitingCount(appId) };
}

/** The version history dialog's open state. */
function useVersionsDialog(enabled: boolean) {
    const [versionsOpen, setVersionsOpen] = useState(false);
    const register = useEditorChrome()?.registerOpenVersions;
    const openVersions = useCallback(() => { if (enabled) setVersionsOpen(true); }, [enabled]);
    useLayoutEffect(() => enabled ? register?.(openVersions) : undefined, [enabled, register, openVersions]);
    return { versionsOpen, setVersionsOpen, openVersions };
}

/**
 * A publication that waits for its check, followed here so its end is said with the dialog
 * closed; once it is published the app row is read again for the header.
 */
function useHeaderPending(appId: string, t: TranslateFn, onAppUpdated: EditorHeaderProps['onAppUpdated']) {
    const refreshApp = useCallback(() => {
        studioAppsApi.getApp(appId).then((fresh: { app?: HeaderApp } & HeaderApp) => onAppUpdated?.(fresh?.app || fresh)).catch(() => {});
    }, [appId, onAppUpdated]);
    return usePendingPublication({ appId, t, onPublished: refreshApp });
}

function useRolePreview({ definition, previewRole, dispatch }: Pick<ReturnType<typeof useAppEditorState>, 'definition' | 'previewRole' | 'dispatch'>) {
    // ---- roles (RBAC authoring + view-as-role preview) ---------------------
    // The view-as selector + banner read the definition's mirrored role list
    // ([{ id, name }]); the authoritative model roles are loaded (via useQuery)
    // only inside the Roles view, so the header itself needs no data fetch.
    const roles = listDefinitionRoles(definition) as DefinitionRole[];
    const setPreviewRole = useCallback((roleKey: string | null) => dispatch({ type: 'set_preview_role', role: roleKey || null }), [dispatch]);
    const previewRoleName = previewRole ? (roles.find((r) => r.id === previewRole)?.name || previewRole) : null;
    return { roles, setPreviewRole, previewRoleName };
}

export default function EditorHeader({
    app, initialView = null, onAppUpdated, onClose, onCommit, canUndo, canRedo, onUndo, onRedo, saveStatus, saveError, saveErrorKind = null, saveNotices,
    onFlush, conflict, onConflictLoadLatest, onConflictOverwrite, onConflictDismiss, onServerDefinition,
    commandOpen = false, onCommandOpenChange, onViewChange = null, logicView = null,
}: EditorHeaderProps) {
    const { t } = useTranslation();
    const { definition, version, screenId, mode, streamLock, previewRole, dispatch } = useAppEditorState();
    const { refusal, managedPart, isManaged, noteRefusal } = useManaged(app, mode, dispatch);
    // The shell's chat-pane handles. "Ask the AI builder" must go through
    // focusAiChat — the pane may be collapsed (display:none), and focusing the
    // composer inside it is a silent no-op. Read through a ref so the memoised
    // command list never captures a stale chrome value.
    const chromeHandles = useEditorChrome() as { focusAiChat?: () => void } | null;
    const focusAiRef = useRef<(() => void) | null>(null);
    focusAiRef.current = chromeHandles?.focusAiChat || focusAiComposer;

    const { roles, setPreviewRole, previewRoleName } = useRolePreview({ definition, previewRole, dispatch });
    const roleOptions = { roles, previewRole, setPreviewRole, builder: app.buildRole === 'builder' };
    // THE NUMBER COMES FROM THE SAME MODULE AS THE TABLE. This used to be
    // `countLogicMarks`, which counts only wired NODE_EVENTS, while the Logic
    // tab adds six action surfaces: a data_grid with all its logic in
    // rowActions gave 0 — the segment dropped the number (the signal "nothing
    // to see here") above a table with four rows.
    const { logicCount, waitingCount } = useSegmentCounts(definition, app?.id);
    const { view, dataOpen, logicRunsOnly, pendingView, setPendingView, setRolesDirty, applyView, selectView, leaveRolesAnyway } = useHeaderView(mode, dispatch, onViewChange, initialView);

    const [advanced, setAdvanced] = useAdvancedMode();
    const openRuns = useCallback(() => selectView('logic', { tab: 'runs' }), [selectView]);
    const openLogicFromRuns = useCallback(() => applyView('logic'), [applyView]);

    // ---- what the last save reported ---------------------------------------
    // Each entry keeps the node it points at so "Show me" can jump there; a
    // path that no longer resolves (the user deleted it since) just loses the
    // affordance.
    const notices = useMemo(
        () => toSaveNotices(saveNotices).map((n) => ({ ...n, target: resolvePathTarget(definition, n.path) })),
        [saveNotices, definition],
    );
    const showNotice = (target: RevealTarget) => {
        applyView('edit');
        dispatch({ type: 'set_screen', screenId: target.screenId });
        if (target.nodeId) dispatch({ type: 'select_node', nodeId: target.nodeId });
    };
    const reveal = ({ screenId: target, nodeId }: { screenId?: string | null; nodeId?: string | null }) => {
        applyView('edit');
        if (target) dispatch({ type: 'set_screen', screenId: target });
        if (nodeId) dispatch({ type: 'select_node', nodeId });
    };

    const { publishState, pillStatus } = publishStateOf(app, version);
    const { handleClose, publishOpen, setPublishOpen, preparingPublish, openPublish, openPublishRef } = useFlushGuards({ t, isManaged, onFlush, onClose });
    const { versionsOpen, setVersionsOpen, openVersions } = useVersionsDialog(!streamLock && mayDo(app, 'versions'));
    const pending = useHeaderPending(app.id, t, onAppUpdated);

    const commandActions = useCommandActions({ t, mode, definition, roles, isManaged, dispatch, selectView, setPreviewRole, openVersions, focusAiRef, openPublishRef, advanced, setAdvanced });
    const closeCommand = useCallback(() => onCommandOpenChange?.(false), [onCommandOpenChange]);

    const openAccess = () => { askForAccess(app.id); selectView('roles'); };


    return (
        <>
        <header
            className="@container/edhead relative flex flex-nowrap items-center gap-x-2 @max-[760px]/edcenter:flex-wrap @max-[760px]/edcenter:gap-1 @max-[400px]/edcenter:px-1.5 border-b px-3 py-2 shrink-0 border-[var(--border-default)] bg-[var(--bg-secondary)]"
            data-testid="app-editor-header"
        >
            {/* Back — flushes pending saves first (handleClose). */}
            <IconButton
                ariaLabel={t('app_studio.header.close', 'Close editor')}
                title={t('app_studio.header.back_to_apps', 'Back to Apps')}
                size="md"
                onClick={handleClose}
            >
                <ArrowLeft />
            </IconButton>

            <AppIdentity app={app} icon={(definition?.meta as { icon?: string } | undefined)?.icon} locked={streamLock} isManaged={isManaged} ownerOnly={!mayDo(app, 'settings')} noteRefusal={noteRefusal} onAppUpdated={onAppUpdated} />

            <SaveStatusChip status={saveStatus} version={version} />

            {/* Opens the Tests view, as its segment does (not while the AI streams). Kept at every width: it is
                the only place that says a test fails. */}
            <div className="flex shrink-0">
                <TestsStatusDot appId={app.id} disabled={streamLock} onOpen={() => selectView('tests')} />
            </div>

            <ViewSegments view={view} onSelect={selectView} isManaged={isManaged} streamLock={streamLock} editing={mode === 'edit'} logicCount={logicCount} waitingCount={waitingCount} />

            {view === 'preview' && (canUndo || canRedo) && (
                <DraftHistory canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
            )}
            {view === 'preview' ? <DeviceSwitch /> : null}

            <SaveNoticesControl status={saveStatus} error={saveError} errorKind={saveErrorKind} onRetry={onFlush} notices={notices} onShow={showNotice} />

            <ViewAsMenu {...roleOptions} previewRoleName={previewRoleName} previewing={view === 'preview'} />

            {mayDo(app, 'code_write') ? <CodeRebuildCue appId={app.id} /> : null}

            <PendingPublicationBadge pending={pending} onOpen={() => { void openPublish(); }} />

            {!mayDo(app, 'publish')
                ? <OwnerPublishes />
                : <PublishPill publishState={publishState} pillStatus={pillStatus} isManaged={isManaged} disabled={streamLock || preparingPublish} onPublish={openPublish} />}

            {/* The versions and the run log are the owner's (collab/buildRights.ts): a builder's menu leaves them out. */}
            <MoreMenu roleOptions={roleOptions} streamLock={streamLock} onOpenCommand={() => onCommandOpenChange?.(true)} onOpenVersions={mayDo(app, 'versions') ? openVersions : undefined} advanced={advanced} onAdvancedChange={setAdvanced} onOpenRuns={mayDo(app, 'run_log') ? openRuns : undefined} />

            {/* ---- Publish modal ---- */}
            {/* Mounted only while open: PublishModal runs react-query
                (useOrgDirectory) for the group picker, so keeping it out of the
                tree until needed avoids requiring a QueryClient for the whole
                editor chrome (same rationale as TablesManager in DataView). */}
            {publishOpen ? (
                <Suspense fallback={null}>
                    <PublishModal
                        open={publishOpen}
                        onClose={() => setPublishOpen(false)}
                        app={app}
                        managed={isManaged}
                        onPublished={onAppUpdated}
                        // The live draft, not app.definition — publish validates what
                        // the canvas holds, so a blocker's path resolves against it.
                        definition={definition}
                        onRevealNode={reveal}
                        // The public page tab edits the draft; Apply saves it first.
                        onCommit={onCommit}
                        onFlush={onFlush}
                        // Publish told to wait: the header follows it (and the dialog shows it while open).
                        pending={pending}
                        onPending={pending.follow}
                        onPendingSeen={pending.dismiss}
                    />
                </Suspense>
            ) : null}

            {versionsOpen && mayDo(app, 'versions') ? (
                <Suspense fallback={<Spinner className="pointer-events-none fixed inset-0 z-50 justify-center" label={t('app_studio.header.versions_loading', 'Loading versions…')} />}>
                    <VersionHistoryModal
                        open={versionsOpen}
                        onClose={() => setVersionsOpen(false)}
                        app={app}
                        isManaged={isManaged}
                        noteRefusal={noteRefusal}
                        onServerDefinition={onServerDefinition}
                        onAppUpdated={onAppUpdated}
                        // The draft on screen is saved first, so the entry kept before the restore holds it.
                        onFlush={onFlush}
                    />
                </Suspense>
            ) : null}

            <ConflictDialog open={!!conflict} onLoadLatest={onConflictLoadLatest} onOverwrite={onConflictOverwrite} onDismiss={onConflictDismiss} />

            <LeaveRolesDialog open={pendingView != null} onConfirm={leaveRolesAnyway} onCancel={() => setPendingView(null)} />

            {/* ---- Command palette (⌘K) ---- */}
            <CommandPalette open={!!commandOpen} onClose={closeCommand} actions={commandActions.filter((c) => !Object.hasOwn(OWNER_COMMANDS, c.id) || mayDo(app, OWNER_COMMANDS[c.id]))} />
        </header>

        {/* A Solution stage manages this app: read-only, and where to change it. */}
        {isManaged ? <ManagedPartBanner managed={managedPart} notDeployed={refusal?.reason === 'not_deployed'} /> : null}

        {previewRole ? <PreviewRoleBanner app={app} onAccess={view === 'edit' || view === 'preview' ? openAccess : undefined}
            previewRole={previewRole} previewRoleName={previewRoleName} onExit={() => setPreviewRole(null)} /> : null}

        <HeaderViewRows
            view={view} app={app} definition={definition} screenId={screenId} streamLock={streamLock} dispatch={dispatch}
            dataOpen={dataOpen}
            renderLogic={() => logicView ?? (
                <Suspense fallback={null}>
                    <LogicPane app={app} definition={definition} onCommit={onCommit} saveNotices={saveNotices} disabled={streamLock} onReveal={reveal} runsOnly={logicRunsOnly} onOpenLogic={openLogicFromRuns} />
                </Suspense>
            )}
            onCommit={onCommit} canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo}
            onLeaveData={() => applyView('edit')}
            onOpenAccess={openAccess}
            onRolesDirtyChange={(key, d) => setRolesDirty((prev) => (prev[key] === d ? prev : { ...prev, [key]: d }))}
        />
        </>
    );
}

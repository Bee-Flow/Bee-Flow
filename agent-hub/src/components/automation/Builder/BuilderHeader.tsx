import {
    ArrowLeft, Bot, Box, ClipboardList, Clock, FolderOpen, Layers, List, Mail, MousePointerClick,
    PanelLeftClose, PanelLeftOpen, Redo2, Sparkles, Stethoscope, Undo2, Webhook,
} from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { modKeyLabel } from '@/utils/platform';
import { setStudioMenuHidden, useStudioMenuHidden } from '@/hooks/useStudioChrome';
import { useAutomationCounts } from '@/api/queries/automation/meta';
import { IconPicker as IconPickerJsx } from './flow/stepIcons';
import type { OrgGroup } from '../../shared/VisibilityCapsule.types';
import type { BuilderTab } from './useBuilderTabUrl';
import LiveActions, { SavingPill, blocksPublish, needsReview, type SavingState } from './header/LiveActions';
import LiveStatusPill from './header/LiveStatusPill';
import AgentLiveHint from './header/AgentLiveHint';
import { liveStateOf, type LiveRow } from './header/liveState';
import { canEditAutomation, mayStartRun } from '@/api/queries/automation/runAccess';
import { CategoryField, StepActionCluster, type StepRow, type StepSharing } from './header/StepCluster';
import TestRunMenu, { type RunTriggerOption } from './header/TestRunMenu';
import TitleField, { type HeaderScope } from './header/TitleField';
import ViewSwitcher, { ViewMenu } from './header/ViewSwitcher';
import WorkflowMenu from './header/WorkflowMenu';

type Fn = (() => void) | null | undefined;

const IconPicker = IconPickerJsx;

export interface BuilderHeaderProps {
    title?: string;
    triggerKind?: string | null;
    /** The persisted row (automation mode): live state, versions, counts. */
    automation?: (LiveRow & { id?: string | null; updatedAt?: string | null; canStart?: boolean | null; myRole?: string | null }) | null;
    /** Fallbacks for a caller that passes no row. */
    isActive?: boolean;
    isDraft?: boolean;
    canActivate?: boolean;
    canDiagnose?: boolean;
    busy?: boolean;
    onBack?: Fn;
    /** Where back goes when the builder is hosted elsewhere ("Back to playbook"). */
    backLabel?: string | null;
    /** Opens the automations / Steps list as a slide-over (BFSF-404). */
    onOpenList?: Fn;
    /** Export the open workflow as JSON (BFSF-405); the menu is hidden without it. */
    onExportJson?: Fn;
    onActivate?: Fn;
    onDeactivate?: Fn;
    /** "Make vN live": POST /:id/publish. */
    onPublish?: Fn;
    onDryRun?: ((from: string | null) => void) | null;
    onRunLive?: ((from: string | null) => void) | null;
    /** A run is starting or going (or the form overlay is open): Dry run and Run live wait for it. */
    runBlocked?: boolean;
    triggers?: RunTriggerOption[];
    primaryTriggerLabel?: string;
    onDiagnose?: Fn;
    onRename?: ((next: string) => void) | null;
    scope?: HeaderScope | null;
    onExitScope?: Fn;
    onDeleteLayer?: Fn;
    diagnoseAnchorRef?: RefObject<HTMLButtonElement | null>;
    savingState?: SavingState;
    tab?: BuilderTab;
    onTabChange?: ((tab: BuilderTab) => void) | null;
    onUndo?: Fn;
    onRedo?: Fn;
    onAssistant?: Fn;
    assistantOpen?: boolean;
    canUndo?: boolean;
    canRedo?: boolean;
    /** 'step' = a reusable Step (kind='block'): Publish replaces Activate / Test. */
    mode?: 'automation' | 'step';
    step?: StepRow | null;
    orgGroups?: readonly OrgGroup[];
    onPublishStep?: Fn;
    onSetStepSharing?: ((s: StepSharing) => void) | null;
    onSetStepExpose?: ((on: boolean) => void) | null;
    onSetStepIcon?: ((name: string) => void) | null;
    onSetStepCategory?: ((c: string) => void) | null;
    /** BuildTab renders this bar itself; kept for its call site. */
    flush?: boolean;
    tabsSlot?: ReactNode;
    /** Compact "what this automation does" next to the status (Editor only). */
    infoSlot?: ReactNode;
    /** The strip UNDER the bar (AppRefBreadcrumb / UsedByButtonsCapsule). */
    breadcrumbSlot?: ReactNode;
    /** Legacy: the shell's old status word; the pill derives its own now. */
    statusLabel?: string;
    statusBadgeClass?: string;
}

const ICON_BTN = 'w-[30px] h-[30px] rounded-lg grid place-items-center text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] transition disabled:opacity-40 disabled:hover:bg-transparent';

/**
 * The builder's top bar (handoff 5, artboard 5a): 52px, three columns.
 *   left    back · trigger tile · name (inline rename) · status in plain
 *           language ("Draft · never live", "Live · v3" + "editing v5 · 2
 *           changes not live yet", "Paused")
 *   middle  Editor · Settings · Runs n · Versions n
 *   right   undo/redo (Editor) or "Saved automatically" (Settings) · Test ·
 *           the one primary: Activate / Make vN live, Pause as the quiet
 *           secondary while live
 * Fit stages read the bar's OWN width (`@container/bar`), never the
 * viewport. Small bars get less, not smaller: the pending line only shows
 * from 1700px (it rides on the status pill's tooltip below that), the save
 * word and Pause beside a primary keep only their icon below 1400px, the
 * summary button goes below 1320px, Test keeps only its icon below 1180px and
 * the view segments fold into one menu below 1080px. The 24px column gap
 * keeps the name off the centred tabs at every width.
 *
 * Step mode (kind='block') keeps its icon picker, category and Publish
 * cluster. A flowlet scope turns the name into a breadcrumb; the status and
 * the actions stay whole-automation.
 *
 * A phone-width bar (under 640px) folds further instead of squeezing: the
 * menu toggle, trigger tile and canvas undo/redo go, the status keeps only
 * its dot and the primary only its icon, and the right column takes the
 * room it needs (no centring) while the name truncates.
 */
export default function BuilderHeader(props: BuilderHeaderProps) {
    const {
        title = '', triggerKind, automation = null, isActive = false, isDraft = false, canActivate = true,
        canDiagnose = false, busy = false, onBack, backLabel = null, onOpenList, onExportJson, onActivate, onDeactivate, onPublish,
        onDryRun, onRunLive, runBlocked = false, triggers = [], primaryTriggerLabel = 'Primary trigger', onDiagnose, onRename,
        scope = null, onExitScope, onDeleteLayer, diagnoseAnchorRef, savingState = 'idle', tab = 'build', onTabChange,
        onUndo, onRedo, canUndo = false, canRedo = false, mode = 'automation', step = null, orgGroups = [],
        onPublishStep, onSetStepSharing, onSetStepExpose, onSetStepIcon, onSetStepCategory,
        tabsSlot = null, infoSlot = null, breadcrumbSlot = null, onAssistant, assistantOpen = false,
    } = props;
    const { t } = useTranslation();
    const isStepMode = mode === 'step';
    const viewOnly = !canEditAutomation(automation);

    const row: LiveRow = automation || { isActive, isDraft };
    const countsId = !isStepMode && automation?.id ? automation.id : null;
    const stamp = `${automation?.version ?? ''}:${automation?.liveVersion ?? ''}:${automation?.isActive ? 1 : 0}:${automation?.updatedAt ?? ''}`;
    const { data: counts } = useAutomationCounts(countsId, stamp);
    const live = liveStateOf(row, counts?.pendingChanges ?? null);

    const back = backLabel || t('automations.header.back', 'Back to Automations');
    const menuHidden = useStudioMenuHidden();
    const hideMenu = t('automations.header.hide_menu', 'Hide the Studio menu');
    const showMenu = t('automations.header.show_menu', 'Show the Studio menu');
    const mod = modKeyLabel();
    const modifier = mod === '⌘' ? mod : `${mod}+`;
    const assistantLabel = t('automations.assistant.open', 'Ask the assistant (⌘J)').replace('⌘', modifier);
    const browse = isStepMode ? t('automations.header.browse_steps', 'Browse Steps') : t('automations.header.browse', 'Browse automations');

    return (
        // The container sits on the wrapper so the bar's own grid can answer it too.
        <div className="@container/bar">
            <div className="grid grid-cols-[minmax(0,auto)_1fr_auto] @max-[850px]/bar:grid-cols-[minmax(0,1fr)_auto] @max-[850px]/bar:gap-y-1.5 @max-[850px]/bar:py-2 items-center gap-x-6 @max-[1280px]/bar:gap-x-3 @max-[640px]/bar:gap-x-2 min-h-[52px] px-3.5 @max-[640px]/bar:px-2 bg-[var(--bg-card)] border-b border-[var(--border-default)] text-[12px] text-[var(--text-primary)] min-w-0">
                <div className="flex items-center gap-2.5 @max-[640px]/bar:gap-1 min-w-0 overflow-hidden">
                    {/* A host with its own back button (the playbook run page)
                        passes no onBack, so the room never shows two arrows. */}
                    {onBack && (
                        <button type="button" onClick={() => onBack()} title={back} aria-label={back} className={`${ICON_BTN} flex-shrink-0`}>
                            <ArrowLeft size={16} />
                        </button>
                    )}
                    {onOpenList && (
                        <button type="button" onClick={() => onOpenList()} title={browse} aria-label={browse} className={`${ICON_BTN} flex-shrink-0`}>
                            <List size={16} />
                        </button>
                    )}
                    {onOpenList && (
                        <button type="button" onClick={() => setStudioMenuHidden(!menuHidden)} aria-pressed={menuHidden}
                            title={menuHidden ? showMenu : hideMenu} aria-label={menuHidden ? showMenu : hideMenu}
                            data-testid="studio-menu-toggle" className={`${ICON_BTN} flex-shrink-0 @max-[640px]/bar:hidden`}>
                            {menuHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                        </button>
                    )}
                    {tabsSlot}
                    {isStepMode ? (
                        <IconPicker
                            value={step?.icon || ''}
                            onChange={(name: string) => onSetStepIcon?.(name)}
                            title={t('automations.header.step_icon_title', 'Choose a symbol for this Step')}
                            buttonClassName="w-7 h-7 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] grid place-items-center flex-shrink-0 text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition"
                            placeholder={<Box size={14} className="text-[var(--text-primary)]" />}
                        />
                    ) : (
                        <div data-testid="trigger-tile" className="@max-[640px]/bar:hidden w-7 h-7 rounded-lg grid place-items-center flex-shrink-0 bg-[color-mix(in_srgb,var(--type-trigger)_16%,transparent)] text-[var(--type-trigger)]">
                            <TriggerGlyph kind={triggerKind} scoped={!!scope} size={14} />
                        </div>
                    )}
                    <TitleField title={title || (isStepMode ? t('automations.library.newBlock', 'New building block') : t('studio_misc.overview.new_automation', 'New automation'))} scope={scope} onRename={onRename} onExitScope={onExitScope} onDeleteLayer={onDeleteLayer} />
                    {isStepMode ? (
                        <>
                            <CategoryField value={step?.category || ''} onCommit={onSetStepCategory} />
                            <span className="text-[11px] uppercase tracking-wide font-medium px-2 py-0.5 rounded-full flex-shrink-0 bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                                {step?.publishedVersion != null ? t('automations.header.step_published', 'Published') : t('automations.header.step_draft', 'Draft')}
                            </span>
                        </>
                    ) : (
                        <LiveStatusPill live={live} />
                    )}
                    {infoSlot && <div className="flex-shrink-0 @max-[1320px]/bar:hidden">{infoSlot}</div>}
                </div>

                <div className="flex justify-center">
                    {onTabChange && (isStepMode
                        ? <ViewMenu tab={tab} onTabChange={onTabChange} />
                        : <ViewSwitcher tab={tab} onTabChange={onTabChange} counts={{ runs: counts?.runs7d ?? null, versions: counts?.versions ?? null }} />)}
                </div>

                {/* No min-w-0: the right cluster keeps its natural width and the name
                    gives way instead (the cluster used to overflow leftwards over the
                    view switcher at 1024px, while at 1440px the name was cut at half
                    the bar with room to spare: the old 1fr_auto_1fr split). */}
                <div className="flex items-center gap-2 @max-[640px]/bar:gap-1 justify-end @max-[850px]/bar:col-span-full @max-[850px]/bar:flex-wrap">
                    {tab === 'build' && onUndo && (
                        <div className="flex items-center gap-0.5 @max-[640px]/bar:hidden">
                            <button type="button" onClick={() => onUndo()} disabled={!canUndo} className={ICON_BTN}
                                aria-label={t('automations.header.undo', 'Undo')}
                                // The canvas undo, not a saved version.
                                title={t('automations.header.undo_title', 'Undo your last canvas change (⌘Z). This is not a saved version.').replace('⌘', modifier)}>
                                <Undo2 size={15} />
                            </button>
                            <button type="button" onClick={() => onRedo?.()} disabled={!canRedo} className={ICON_BTN}
                                aria-label={t('automations.header.redo', 'Redo')}
                                title={t('automations.header.redo_title', 'Redo your last undone canvas change (⌘⇧Z)').replace('⌘', modifier).replace('⇧', mod === '⌘' ? '⇧' : 'Shift+')}>
                                <Redo2 size={15} />
                            </button>
                        </div>
                    )}
                    {!isStepMode && onAssistant && <button type="button" onClick={() => onAssistant()} aria-pressed={assistantOpen}
                        title={assistantLabel} aria-label={assistantLabel} aria-keyshortcuts="Control+j Meta+j"
                        className="inline-flex items-center min-h-9 gap-1.5 rounded-lg border border-[var(--border-default)] px-2.5 py-1.5 text-[color-mix(in_srgb,var(--type-ai)_82%,var(--text-primary))] hover:bg-[var(--bg-tertiary)] aria-pressed:bg-[var(--type-ai)]/10 aria-pressed:border-[var(--type-ai)]/40">
                        {/* The word stays at every width (owner, 2026-11-04): a sparkle alone is not a door anybody reads as "ask for help". */}
                        <Sparkles size={13} /><span className="whitespace-nowrap">{t('automations.assistant.title', 'Assistant')}</span><kbd className="@max-[1600px]/bar:hidden text-xs">{mod} J</kbd>
                    </button>}
                    <SavingPill state={savingState} settled={tab === 'settings'} readOnly={live.managed || viewOnly} />
                    {viewOnly ? (
                        <>
                            <span className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
                                {t('automation_canvas.view_access', 'View only')}
                            </span>
                            <WorkflowMenu onExportJson={onExportJson} />
                        </>
                    ) : isStepMode ? (
                        <StepActionCluster
                            busy={busy}
                            step={step}
                            orgGroups={orgGroups}
                            onPublishStep={onPublishStep}
                            onSetStepSharing={onSetStepSharing}
                            onSetStepExpose={onSetStepExpose}
                        />
                    ) : (
                        <>
                            {canDiagnose && (
                                <button
                                    ref={diagnoseAnchorRef}
                                    type="button"
                                    onClick={() => onDiagnose?.()}
                                    disabled={busy}
                                    aria-label={t('automations.header.diagnose', 'Diagnose')}
                                    title={t('automations.header.diagnose_title', 'Probe the trigger pipeline (subscription, credentials, Gmail, filter)')}
                                    className={ICON_BTN}
                                >
                                    <Stethoscope size={15} />
                                </button>
                            )}
                            <TestRunMenu busy={busy} draftBlocked={needsReview(savingState)} runBlocked={runBlocked} onDryRun={onDryRun} onRunLive={onRunLive} canRunLive={mayStartRun(automation)} triggers={triggers} primaryLabel={primaryTriggerLabel} />
                            <LiveActions
                                live={live}
                                busy={busy}
                                saving={blocksPublish(savingState)}
                                canActivate={canActivate}
                                versionsView={tab === 'versions'}
                                onActivate={onActivate}
                                onPublish={onPublish}
                                onDeactivate={onDeactivate}
                            />
                            <WorkflowMenu onExportJson={onExportJson} />
                        </>
                    )}
                </div>
            </div>
            {!viewOnly && !isStepMode && <AgentLiveHint automationId={automation?.id} triggerKind={triggerKind} live={live} busy={busy} onPublish={onPublish} />}
            {breadcrumbSlot}
        </div>
    );
}

/** The trigger's symbol (a flowlet scope shows layers); each branch names its icon. */
function TriggerGlyph({ kind, scoped, size }: { kind?: string | null; scoped: boolean; size: number }) {
    if (scoped) return <Layers size={size} />;
    if (kind === 'schedule') return <Clock size={size} />;
    if (kind === 'webhook') return <Webhook size={size} />;
    if (kind === 'form') return <ClipboardList size={size} />;
    if (kind === 'manual') return <MousePointerClick size={size} />;
    if (kind === 'app_event') return <Mail size={size} />;
    if (kind === 'agent_call') return <Bot size={size} />;
    if (kind === 'file' || kind === 'files') return <FolderOpen size={size} />;
    return <Sparkles size={size} />;
}

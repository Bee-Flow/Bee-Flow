import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildHeaderProps, secondaryTriggerOptions } from './builderHeaderState';
import { makeBuilderSend } from './builderSend';
import BuilderShellView from './BuilderShellView';
import BuildTab from './BuildTab';
import BuilderLoading from './BuilderLoading';
import { WebhookActions } from './webhooks/webhookContext';
import { EditorQueue } from './EditorQueue';
import useEditorNavigationGuard from '@/hooks/useEditorNavigationGuard';
import DraftRecovery from './DraftRecovery';
import CoworkOwnedNotice from './CoworkOwnedNotice';
import { isEmptyDraft } from './emptyDraft';
import { triggerAppRef } from './flow/appRefLabel';
import { isBlankDefinition } from './flow/normalizeDefinition';
import { unwrapRow } from './unwrapRow';
import useAutoLabelSteps from './useAutoLabelSteps';
import useAutomationPersistence, { makeBlockSkeleton } from './useAutomationPersistence';
import useBuilderChatPanel from './useBuilderChatPanel';
import useBuilderHotkeys from './useBuilderHotkeys';
import useBuilderHydration from './useBuilderHydration';
import useBuilderLifecycle from './useBuilderLifecycle';
import useBuilderReview from './useBuilderReview';
import useBuilderRuns from './useBuilderRuns';
import { useAssistantAsk, useSettingsSection, useWorkModePrefs } from './useBuilderShellState';
import useBuilderTabUrl from './useBuilderTabUrl';
import useFlowletActions from './useFlowletActions';
import useFlowletScope from './useFlowletScope';
import useManagedPart from './useManagedPart';
import useNdvState from './useNdvState';
import useEditorStepLink from './useEditorStepLink';
import usePatternOrigin from './usePatternOrigin';
import VersionsTab from './versions/VersionsTab';
import { useOrgGroupsQuery } from '@/api/queries/orgGroups';
import useAutomationApi from '@/hooks/useAutomationApi';
import useAutomationBuilderStream from '@/hooks/useAutomationBuilderStream';
import useTranslation from '@/hooks/useTranslation';
import useConfirm from '../../shared/useConfirm';
import type { FlowDefinition, FlowStep } from './flow/types';
import { type CanAutoSendArgs, type BuilderShellProps } from './BuilderShell.types';
import { breadcrumbSlot, historySlot } from './BuilderShell.helpers';

export function canAutoSend({ autoSendInput, automationId, messageCount }: CanAutoSendArgs) {
    return !!autoSendInput && !automationId && (messageCount || 0) === 0;
}


/** The org groups a Step shares with, until the query has answered. */
const NO_GROUPS: never[] = [];

export default function BuilderShell({ automationId, onBack, onOpenList = null, onExportJson = null, user, initialChatInput = '', autoSendInput = null, onAutomationIdResolved = null, initialScopeKey = null, onScopeChange = null, mode = 'automation', onPublished = null, initialTab = null, initialRunId = null, initialRunStepId = null, onBuilderStateChange = null, initialAppRef = null,
    onRecoveredDraft, onTurnEnd = null, forcedTier = null, backLabel = null, forceAssistantOpen = false, seedMetadata = null, patternOrigin = null, initialWorkMode = null }: BuilderShellProps) {
    const api = useAutomationApi();
    // Step mode (kind='block'): same builder, but persistence targets the
    // /api/step router, the root is an input/output contract (no real trigger),
    // and there's no activate/run/AI-chat — you Publish to roll changes out.
    const isStep = mode === 'step';
    const apiGetOne = isStep ? api.getStep : api.getAutomation;
    const apiCreateOne = isStep ? api.createStep : api.createAutomation;
    const apiUpdateOne = isStep ? api.updateStep : api.updateAutomation;
    const { state, send, stop: stopBuild, hydrate, hydrateLastRun, setDraft, markServerConfirmed, acceptExternalDraft, dismissExternalDraft, dismissProposal, dismissPlan, executeStep, stopRun, setRunResult, followRun, continueRun, clearError, setValidation } = useAutomationBuilderStream({ automationId });
    const { serverAutomation, setServerAutomation, coworkItemId, loadProblem, retryLoad } = useBuilderHydration({
        state, automationId, apiGetOne, unwrapRow, isStep, hydrate, hydrateLastRun, onAutomationIdResolved,
    });
    // `built` for a pattern-born build: on finalize, activate or publish, never on the first draft save.
    const markPatternBuilt = usePatternOrigin(isStep ? null : patternOrigin);

    // ── Managed by a Solution stage (design 9) — see useManagedPart ────────
    const { managedPart, managedNotDeployed, viewOnly, readOnly, readOnlyRef, noteManagedRefusal } = useManagedPart({ serverAutomation, isStep });
    // One in-app confirm for the whole builder — published through
    // BuilderConfirmContext so panels and hooks alike can ask a question
    // without falling back to the browser's own dialog.
    const { confirm, confirmDialog } = useConfirm();
    // Node Detail View (NDV) — the focused editor for ONE step; see useNdvState.
    const { ndvStepId, setNdvStepId, ndvDensity, setNdvDensity, ndvMode, setNdvMode, openNdv, closeNdv } = useNdvState();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    /**
     * Dismissing the fatal-error pill has to clear BOTH error sources, because
     * the pill renders both (`error || state.error`). A failed Execute step
     * raises `state.error` inside the stream hook, which the local `setError`
     * cannot reach — so the dismiss button rendered, did nothing, and the
     * error stayed until the next send or execute. That is a good part of why
     * one node's failure felt like the whole workflow was stuck on it
     * (BFSF-370).
     */
    const handleDismissFatal = useCallback(() => { setError(null); clearError(); }, [clearError]);

    const editorStep = !initialRunId && (!initialTab || initialTab === 'build') ? initialRunStepId : null;
    const runStep = editorStep ? null : initialRunStepId;
    const { tab, setTab, reportBuilderState, openRunInRuns } = useBuilderTabUrl({
        initialTab, initialRunId, initialRunStepId: runStep, onBuilderStateChange,
    });

    const {
        assistantOpen, setAssistantOpen,
        chatWidth, onChatResizeStart,
        chatInput, setChatInput,
        modelTiers, tierForSend, setTierForPicker,
        messagesContainerRef, messagesBodyRef, messagesEndRef,
        onMessagesScroll,
    } = useBuilderChatPanel({
        forceAssistantOpen, initialChatInput, forcedTier, editingStep: !!ndvStepId, running: state.running, hasMessages: !!state.messages?.length,
        // Only once the definition is known: an automation that is still loading is not empty.
        emptyDraft: !isStep && (!automationId || !!serverAutomation || !isBlankDefinition(state.draft))
            && isEmptyDraft((!isBlankDefinition(state.draft) ? state.draft : serverAutomation?.definition) as FlowDefinition | null),
    });

    const { t } = useTranslation();
    // A Playbook stage (forced tier) and any other auto-send open in 'build'; a Studio "Describe it" brief in 'describe'.
    const { workMode, setWorkMode, alwaysPlanLarge, setAlwaysPlanLarge } = useWorkModePrefs({
        automationId, streamAutomationId: state.automationId, startMode: forcedTier ? 'build' : initialWorkMode || (autoSendInput ? 'build' : null),
    });
    const { assistantContext, setAssistantContext, askAssistant, stepByIdForAssistant: stepByIdForAssistantRef } = useAssistantAsk({
        readOnlyRef, ndvStepId, setTab, setAssistantOpen, setChatInput, t,
    });

    // A 409 ai_act_check_required from Activate / Make vN sends the person to the AI Act section.
    const { settingsSection, openSettingsAt } = useSettingsSection(tab, setTab);


    // Step mode: the sharing menu offers "specific groups" within the org, so
    // load the caller's org groups (same /auth/groups endpoint as KBs/Agents).
    // A refusal or a failed read leaves the menu on Personal/Org only.
    const { data: orgGroupsData } = useOrgGroupsQuery(isStep);
    const orgGroups = orgGroupsData ?? NO_GROUPS;

    // Step mode seeds a block skeleton so a brand-new Step opens with its
    // input + output contract already on the canvas (there is no trigger
    // picker step for Steps).
    const blockSeed = useMemo(() => (isStep ? makeBlockSkeleton() : null), [isStep]);
    // `isBlankDefinition` rather than a truthiness check: an automation whose row
    // was poisoned with `{}` (see BFSF-318) would otherwise be adopted as a
    // real definition and defeat the seed, leaving the canvas unable to
    // produce a well-formed graph. Treating it as absent lets the normal seed
    // path win, and the next save writes a valid definition — so affected
    // automations self-heal on open.
    const effectiveDef = !isBlankDefinition(state.draft) ? state.draft as FlowDefinition
        : !isBlankDefinition(serverAutomation?.definition) ? serverAutomation?.definition as FlowDefinition
        : blockSeed;

    // The button in an app this builder belongs to. Two sources, and the URL
    // wins: `?from=` is where the person came from RIGHT NOW, while the
    // trigger's stored back-pointer is where the automation was made from. They
    // are normally the same; when they differ, the trail that got you here is
    // the one that has to lead back.
    const appRef = initialAppRef || triggerAppRef(effectiveDef);

    // The id the SERVER knows. The usage capsule asks the index about this
    // automation, and that index only exists once the automation does — a
    // builder that is still creating has nothing to ask.
    const persistedAutomationId = state.automationId || automationId || serverAutomation?.id || null;


    const { scopeKey, setScopeKey, scopedDef, reviewIssue } = useFlowletScope({
        effectiveDef, initialScopeKey, onScopeChange, setNdvStepId,
    });

    const allSteps = useMemo(() => {
        if (!scopedDef) return [];
        // definition.triggers[] (scoped multi-trigger slice — webhook/app_event
        // additional entry points) must resolve here too, or clicking a
        // secondary trigger node opens an empty inspector.
        return [scopedDef.trigger, ...(scopedDef.triggers || []), ...(scopedDef.steps || [])].filter(Boolean) as FlowStep[];
    }, [scopedDef]);

    // Per-id lookups for the node-attached panels (settings / output).
    const stepById = useCallback((id: string | null | undefined) => allSteps.find(s => s.id === id) || null, [allSteps]);
    const runStepById = useCallback((id: string) => (state.steps || []).find(s => s.stepId === id && !s.parentStepId) || null, [state.steps]);

    useEditorStepLink(editorStep, tab === 'build' && !!effectiveDef, stepById, openNdv, reportBuilderState);
    useLayoutEffect(() => { stepByIdForAssistantRef.current = stepById; });

    const turnBaseRef = useRef(null);

    // "Build it directly" — when the parent opens a fresh builder with an
    // autoSendInput spec (from a suggestion card), fire it once automatically
    // so the user watches the builder construct the automation instead of
    // having to press Send. Guarded so React StrictMode's double-mount and
    // re-renders can't double-fire; only on a brand-new builder with no
    // existing conversation. The fresh `key` mount per open resets the ref.
    const autoSentRef = useRef(false);
    const fireAutoSend = useEffectEvent(() => {
        if (!autoSendInput || !canAutoSend({ autoSendInput, automationId, messageCount: (state.messages || []).length })) return;
        autoSentRef.current = true;
        onSend(autoSendInput);
    });
    useEffect(() => {
        if (!autoSentRef.current) fireAutoSend();
    }, [autoSendInput, automationId]);

    // The falling edge of a turn, for a host that drives this builder: the
    // server's own verdict (`lastDone.finalized`, from its terminal `done`),
    // an abort, or an HTTP/stream error. Fires once per turn.
    const wasRunningRef = useRef(false);
    const reportTurnEnd = useEffectEvent(() => {
        if (turnBaseRef.current) draftHistory.checkpoint(turnBaseRef.current);
        turnBaseRef.current = null;
        if (state.lastDone?.finalized) markPatternBuilt();
        onTurnEnd?.({
            finalized: !!(state.lastDone && state.lastDone.finalized),
            aborted: !!state.aborted,
            error: state.error || null,
            automationId: state.automationId || automationId || null,
            messageCount: (state.messages || []).length,
        });
    });
    useEffect(() => {
        if (state.running) { wasRunningRef.current = true; return; }
        if (!wasRunningRef.current) return;
        wasRunningRef.current = false;
        reportTurnEnd();
    }, [state.running]);

    // Persistence, runs and the automation's lifecycle live in their own hooks
    // (useAutomationPersistence, useBuilderRuns, useBuilderLifecycle); the
    // shell wires them together and hands the result to BuilderShellLayout.
    const {
        savingState, ensureAutomationCreated, onSaveStep, draftHistory, onVisualEditRoot,
        onVisualEdit, syncServerRow, forceSaveNow, onSaveAutomation, saveSafely, queue, failure, pendingTitle, noteActionRefusal,
    } = useAutomationPersistence({
        api, isStep, apiCreateOne, apiUpdateOne, unwrapRow, state, serverAutomation, setServerAutomation,
        hydrate, setDraft, markServerConfirmed, setValidation, noteManagedRefusal, readOnlyRef,
        effectiveDef, scopeKey, setScopeKey, t,
    });
    // Defined after the persistence hook it saves through; the auto-send effect above only calls it once mounted.
    const onSend = makeBuilderSend({
        readOnlyRef, forceSaveNow: () => queue.hasChanges ? forceSaveNow() : null, state, serverAutomation, effectiveDef, ensureAutomationCreated, setError, workMode,
        alwaysPlanLarge, autoSendInput, forcedTier, tierForSend, assistantContext, ndvStepId, scopeKey, seedMetadata,
        turnBaseRef, send,
    });
    const {
        formTest, handleExecuteStep, handleRetryFromStep, onDryRun, onRunLive, onFormTestRun, onFollowRun, closeFormTest,
        openFormOverlay, runBlocked, onRestartWithAnswers, onWebhookTest,
    } = useBuilderRuns({
        // Both drawer layouts leave the canvas and its outcome banner visible.
        canvasVisible: tab === 'build' && !scopeKey,
        api, state, effectiveDef, executeStep, followRun, continueRun, setRunResult,
        ensureAutomationCreated, flushDraft: forceSaveNow, noteManagedRefusal: noteActionRefusal, busy, setBusy, setError, confirm, setTab,
    });
    const {
        aiActGate, setAiActGate, retryAfterAiAct, diagnoseAnchorRef, goLive, cancelGoLive, confirmGoLive,
        onActivate, onPublish, onDeactivate,
        diagnoseOpen, setDiagnoseOpen, diagnoseLoading, diagnoseError, diagnoseResult, onDiagnose,
        onPublishStep, onSetStepSharing, onSetStepExpose, onSetStepIcon, onSetStepCategory,
    } = useBuilderLifecycle({
        api, state, serverAutomation, setServerAutomation, unwrapRow, ensureAutomationCreated,
        markPatternBuilt, flushDraft: forceSaveNow, noteManagedRefusal: noteActionRefusal, openSettingsAt, readOnlyRef, setBusy, setError, onPublished,
    });

    // Auto-name newly added steps (label + symbol) with the fast tier, debounced
    // on structural changes and never touching a field the user set by hand.
    //
    // OFF while the chat builder is running. It fires 2s after each structural
    // change, which is exactly the cadence at which the AI adds steps, so it
    // was renaming steps the builder was still writing — and every rename went
    // through onVisualEditRoot, moving the local draft out of step with
    // `lastServerDraft` until its own debounced PUT landed. The next `draft`
    // event from the stream then read that gap as the user editing underneath
    // the AI and raised the accept-or-keep-mine banner, on a canvas the user
    // could not touch. The builder names its own steps anyway; anything it
    // leaves blank is picked up by the pass that runs once the turn ends.
    useAutoLabelSteps({ def: effectiveDef, api, apply: onVisualEditRoot, enabled: !state.running && !readOnly });

    const { layerAgent, onBuildLayer, onRefineLayer, onRename, scope, onExitScope, onDeleteLayer } = useFlowletActions({
        effectiveDef, scopeKey, setScopeKey, ensureAutomationCreated, onVisualEditRoot, onSaveAutomation, confirm, readOnlyRef,
    });

    /**
     * Escape closes whichever modal/panel is on top, in priority order.
     * Returning early on each branch keeps the precedence explicit and
     * keeps Esc context-aware without a separate focus tracker.
     */
    const onEscape = useCallback(() => {
        if (formTest) { closeFormTest(); return; }
        if (ndvStepId) closeNdv();
    }, [formTest, closeFormTest, ndvStepId, closeNdv]);

    useBuilderHotkeys({
        enabled: loadProblem !== 'denied' && (!automationId || !!serverAutomation),
        onUndo: readOnly ? undefined : draftHistory.undo,
        onRedo: readOnly ? undefined : draftHistory.redo,
        onSave: readOnly ? undefined : saveSafely,
        onDryRun: viewOnly ? undefined : onDryRun,
        runBlocked: runBlocked || savingState === 'error',
        onEscape,
        onAssistant: () => askAssistant(),
    });


    const { applyingProposal, catalogNonce, clearReview, applyProposal } = useBuilderReview({
        state, serverAutomation, effectiveDef, dismissPlan, dismissProposal, onVisualEditRoot, onSaveAutomation, t,
    });

    const aidForHistory = state.automationId || automationId;

    // The "Start from" choice in the header's run menu: every additional
    // trigger by name, plus what to call the primary one.
    const secondaryTriggers = useMemo(() => secondaryTriggerOptions(effectiveDef, t), [effectiveDef, t]);
    const askLeave = () => confirm({
        title: t('automation_canvas.discard_title', 'Discard your unsaved changes?'),
        description: t('automation_canvas.leave_body', 'Saving failed. If you leave now, you will lose the changes in this tab.'),
        confirmLabel: t('automation_canvas.leave_confirm', 'Discard and leave'),
        cancelLabel: t('automation_canvas.leave_cancel', 'Keep editing'),
        destructive: true,
    });
    const canLeave = useEditorNavigationGuard(target => {
        if (!queue.hasChanges) return true;
        // Switching views or opening a flowlet in the same editor keeps its queue mounted.
        const id = state.automationId || automationId;
        const root = id && `/app/studio/automations/${isStep ? 'steps/' : ''}${id}`;
        if (root && target && (target.split('?')[0] === root || target.startsWith(`${root}/`))) return true;
        return queue.canLeave(forceSaveNow, askLeave);
    });
    const afterSave = (action: (() => void | Promise<void>) | null | undefined, leaving = false) => action && (async () => {
        if (await (leaving ? canLeave() : queue.canLeave(forceSaveNow))) await action();
    });
    const headerProps = buildHeaderProps({
        serverAutomation: pendingTitle && serverAutomation ? { ...serverAutomation, title: pendingTitle } : serverAutomation,
        effectiveDef, isStep, readOnly, viewOnly, managedPart, busy, tab, setTab, draftHistory, assistantOpen, askAssistant,
        onBack: afterSave(onBack, true), backLabel, onOpenList: afterSave(onOpenList), onExportJson: afterSave(onExportJson), onActivate, onDeactivate, onDryRun, onRunLive, runBlocked: runBlocked || savingState === 'error', onDiagnose, onRename, mode,
        orgGroups, onPublishStep, onSetStepSharing, onSetStepExpose, onSetStepIcon, onSetStepCategory, scope, onExitScope,
        onDeleteLayer, diagnoseAnchorRef, savingState: savingState === 'error' && !queue.dirty ? 'stale' : savingState, onPublish, triggers: secondaryTriggers,
        breadcrumbSlot: breadcrumbSlot({ appRef, isStep, persistedAutomationId, readOnly: readOnly && !viewOnly, managedPart, managedNotDeployed }),
    }, t);

    // The steps of a Cowork task open in that task, never in this builder.
    if (coworkItemId !== null) return <CoworkOwnedNotice itemId={coworkItemId} onBack={onBack} />;

    if (loadProblem === 'denied' || (automationId && !serverAutomation)) {
        return <BuilderLoading problem={loadProblem} onBack={onBack} onRetry={retryLoad} />;
    }

    return (
        <EditorQueue.Provider value={queue}>
        <WebhookActions.Provider value={{
            canEdit: !viewOnly, blocked: runBlocked || savingState === 'error',
            test: onWebhookTest, openRun: openRunInRuns, prepare: forceSaveNow,
        }}>
        <BuilderShellView
            onConflict={noteActionRefusal}
            BuildTab={BuildTab}
            VersionsTab={VersionsTab}
            layout={{
                confirm, confirmDialog, aiActGate, setAiActGate, retryAfterAiAct, goLive, cancelGoLive, confirmGoLive,
                serverAutomation: tab === 'settings' && serverAutomation && effectiveDef
                    ? { ...serverAutomation, definition: effectiveDef } : serverAutomation,
                state, tab, setTab,
                recovery: savingState === 'error' && <DraftRecovery
                    row={serverAutomation} queue={queue} failure={failure} retry={saveSafely} reload={apiGetOne} create={apiCreateOne}
                    onOpenCopy={isStep ? undefined : onRecoveredDraft}
                    onReplace={row => { syncServerRow(row); closeNdv(); closeFormTest(); handleDismissFatal(); setTab('build'); }}
                />,
                headerProps, diagnoseOpen, diagnoseResult, diagnoseLoading, diagnoseError, setDiagnoseOpen, diagnoseAnchorRef,
                onOpenSection: openSettingsAt,
                onReview: target => {
                    if (target.kind === 'run') openRunInRuns(target.id);
                    else { setTab('build'); reviewIssue(target.path); }
                },
                onSaveAutomation, settingsSection, workMode, setWorkMode, isStep, setServerAutomation, onDryRun, t,
            }}
            build={{
                headerProps, mode, state, user, onSend, workMode, setWorkMode, alwaysPlanLarge, setAlwaysPlanLarge,
                assistantContext, chatWidth, onChatResizeStart, formTest, onFormTestRun, onFollowRun, onCloseFormTest: closeFormTest,
                onOpenFormOverlay: openFormOverlay, onOpenRun: openRunInRuns, onRestartWithAnswers,
                // The persisted row: the webhook trigger's node panel needs its id to list/create webhook URLs (BFSF-320).
                automation: serverAutomation,
                rootDef: effectiveDef, scopedDef, scopeKey, setScopeKey, onVisualEditRoot, chatInput, setChatInput, modelTiers,
                selectedTier: tierForSend, setSelectedTier: setTierForPicker, onApplyProposal: applyProposal, applyingProposal,
                catalogNonce, onStopBuild: stopBuild, messagesContainerRef, messagesBodyRef, messagesEndRef, onMessagesScroll,
                ndvStepId, ndvDensity, setNdvDensity, ndvMode, onNdvModeChange: setNdvMode, openNdv, closeNdv, stepById,
                runStepById, onSaveStep, onVisualEdit, onExecuteStep: handleExecuteStep, onRetryFromStep: handleRetryFromStep,
                onStopRun: stopRun, onDismissFatal: handleDismissFatal, onDiagnose, acceptExternalDraft,
                dismissExternalDraft, onBuildLayer, onRefineLayer, layerAgentState: layerAgent.state,
            }}
            {...{ readOnly, assistantOpen, setAssistantOpen, setAssistantContext, askAssistant, error, clearReview, syncServerRow }}
            // Mounted HIDDEN by the layout rather than conditionally, see there.
            history={historySlot({
                automationId: aidForHistory,
                isStep,
                active: tab === 'history',
                initialRunId,
                initialRunStepId: runStep,
                onRunStateChange: reportBuilderState,
                onOpenEditor: (sid?: string | null) => { setTab('build'); if (sid) openNdv(sid); },
            })}
        />
        </WebhookActions.Provider>
        </EditorQueue.Provider>
    );
}

// BuilderErrorBanner moved to FloatingValidationPill.jsx — the redesign
// surfaces these records as a sticky bottom-right pill on the Build tab
// instead of a top-of-canvas row that pushes content down.


import { Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppAssistantWelcome from './AppAssistantWelcome';
import BuildRequestReview from './BuildRequestReview';
import { briefText, type PreparedBrief } from '../creation/designBrief';
import type { WelcomePickKind } from './AppAssistantWelcome';
import { planModeFor, useAppWorkModePrefs } from './appWorkModes';
import BuilderComposer from './BuilderComposer';
import { draftContextFor } from './useComposerDraft';
import type { EditorChrome } from './builderPaneModel';
import BuilderTranscript from './BuilderTranscript';
import { useBuildCue } from './useBuildCue';
import { useBuilderTurn } from './useBuilderTurn';
import type { AppMetaUpdate, TurnEnd } from './useBuilderTurn';
import type { AppBuilderSendOptions } from '@/hooks/useAppBuilderStream';
import { useTurnControls } from './useTurnControls';
import { useTeamChoice, useTeamOption } from './useTeamBuild';
import { restoredTurnChange } from './restoredChange';
import ValidationNotice from './ValidationNotice';
import useAppTables from '../bi/useAppTables';
import useModelTierSelection from '@/hooks/useModelTierSelection';
import useStickToBottom from '@/hooks/useStickToBottom';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import type { BuildPhaseInfo } from '../editor/BuildCueContext';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { useAppEditorState } from '../state/appEditorState';
import { findNode, findScreen } from '../state/definitionOps';
import type { ToolDraft } from '../editor/ghostCellDraft';

export { canAutoSendApp } from './builderPaneModel';

/**
 * App Studio — the AI builder chat pane (the editor shell's left `chatSlot`).
 *
 * Owns the conversational side of an AI turn and wires it into the editor's
 * single-authority data flow (useBuilderTurn: send locks the canvas, drafts
 * apply transiently, done commits ONE history entry, an error unlocks and
 * keeps the last draft). useTurnControls starts turns; useBuildCue publishes
 * what the build is doing to the canvas; BuilderComposer is the composer.
 */
export interface BuilderChatPaneProps {
    appId: string;
    /** Seeds the composer once (prefill; the user sends). */
    initialPrompt?: string;
    initialBrief?: PreparedBrief;
    /**
     * A brief this pane SENDS itself, once at mount, with planMode 'never' —
     * the hook a page that drives the builder (Studio Playbooks) needs;
     * `initialPrompt` only prefilled and no host could start a turn.
     */
    autoSend?: string | null;
    /** A tier pinned for every send of this mount; the picker shows it and cannot persist a change (Playbooks build on Fast). */
    forcedTier?: string | null;
    /** ({ finalized, stopped, awaitingPlan, error, code }) once per turn, from the stream's done or error. */
    onTurnEnd?: ((end: TurnEnd) => void) | null;
    /**
     * ({ id, name, description, icon }) whenever a draft changes the
     * definition's meta — the AI's app_set_meta, or the finalize-time naming
     * net. The editor header reads the app ROW's name (the manual rename
     * path), so without this the title the AI chose only appears after a
     * reload.
     */
    onAppUpdated?: ((update: AppMetaUpdate) => void) | null;
}

function PaneHeader() {
    const { t } = useTranslation();
    return (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-default)] bg-[var(--bg-card)] px-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--type-ai)_14%,transparent)] text-[var(--type-ai)]">
                <Sparkles size={14} aria-hidden="true" />
            </span>
            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {t('app_studio.builder.chat.title', 'Assistant')}
            </span>
        </div>
    );
}

/** A new brief or remix should remain editable even when the previous app had its assistant collapsed. */
function useOpenDraft(prompt: string, focus?: () => void) {
    const opened = useRef(false);
    useEffect(() => {
        if (!prompt || !focus || opened.current) return;
        opened.current = true;
        focus();
    }, [prompt, focus]);
}

function useBuildScroll(running: boolean) {
    // Follow the build — a new tool-call row, the plan card, markdown that
    // lands a beat late — but only while the reader is at the bottom. The old
    // hard `scrollTop = scrollHeight` on [messages, running] did neither: it
    // fired before the content was laid out, and it yanked anyone who had
    // scrolled up to re-read (owner, 2026-09-16).
    const listRef = useRef<HTMLDivElement>(null);
    const listBodyRef = useRef<HTMLDivElement>(null);
    const { onScroll, forceStick } = useStickToBottom({ containerRef: listRef, contentRef: listBodyRef });
    useEffect(() => { if (running) forceStick(); }, [running, forceStick]);
    return { listRef, listBodyRef, onScroll };
}

export default function BuilderChatPane({ appId, initialPrompt = '', initialBrief, autoSend = null, forcedTier = null, onTurnEnd = null, onAppUpdated = null }: BuilderChatPaneProps) {
    const { t } = useTranslation();
    const { definition, screenId, selectedNodeId, selectedNodeIds, streamLock, dispatch } = useAppEditorState();
    const chrome = useEditorChrome() as EditorChrome | null;

    // Same tier machinery as the automations builder (shared hook + selector);
    // the choice persists per user and rides every turn incl. plan approvals.
    // taskType must NOT be 'direct_chat' — that list carries the chat-only
    // tiers (Flow, Swarm), which this builder can't run. 'automation' is the
    // builder task type: same non-chat filter, and it keeps the org's custom
    // tiers (they can only opt into the chat task types, so any other value
    // would strip them from the picker entirely).
    const { modelTiers, selectedTier, setSelectedTier } = useModelTierSelection({ storageKey: 'appBuilderTier', taskType: 'automation' });
    const tierForSend = forcedTier || selectedTier || 'auto';

    // The work mode rides every turn: the mode itself and the plan-first
    // setting derived from it. A pinned-tier mount (Playbooks) keeps today's
    // behaviour: no mode and no planMode on a typed message (the model
    // decides, as before); its auto-sent brief sets planMode 'never' itself.
    const { workMode, setWorkMode, alwaysPlanLarge, setAlwaysPlanLarge } = useAppWorkModePrefs();
    const [teamChosen, chooseTeam] = useTeamChoice(appId);
    // A small targeted ask (an idea, a Fix): never worth the plan-first flow.
    const smallAsk = useMemo<AppBuilderSendOptions>(
        () => (forcedTier ? { planMode: 'never' } : { workMode: 'build', planMode: 'never' }),
        [forcedTier],
    );

    // Refs for the stream callbacks — SSE events fire between renders.
    const definitionRef = useRef(definition);
    const screenIdRef = useRef(screenId);
    const chromeRef = useRef(chrome);
    useEffect(() => {
        definitionRef.current = definition;
        screenIdRef.current = screenId;
        chromeRef.current = chrome;
    });

    const { stream, lastChange, setLastChange, changeOpen, setChangeOpen, reveal, doneInfoRef, beginTurn } = useBuilderTurn({ appId, t, dispatch, definitionRef, chromeRef, onTurnEnd, onAppUpdated });
    const { messages, running, send, stop, lastValidation, pendingPlan, reviewQuestions, phases, checkpoints, continuation, turn, engine, toolDraft, todos } = stream;
    // "Team" (several agents led by a coordinator) is WHO builds, beside how to work: an entry in the picker of the
    // depths where the server offers it. A pinned-tier mount (a playbook drives the build) never gets it.
    const team = useTeamOption({ offered: stream.teamEnabled && !forcedTier, chosen: teamChosen, workMode, onChoose: chooseTeam });
    const modeOptions = useMemo<AppBuilderSendOptions>(
        () => (forcedTier ? {} : { workMode, planMode: planModeFor(workMode, alwaysPlanLarge), ...(team.active ? { team: true } : {}) }),
        [forcedTier, workMode, alwaysPlanLarge, team.active],
    );
    // Picking a depth is picking the assistant by itself again.
    const pickTier = useCallback((tier: string) => { setSelectedTier(tier); chooseTeam(false); }, [setSelectedTier, chooseTeam]);
    // After a reload the live summary is gone: the last reply's saved ids give it back (./restoredChange.ts).
    const shownChange = useMemo(() => lastChange ?? restoredTurnChange(messages, definition), [lastChange, messages, definition]);

    // A turn is being prepared (the pre-turn flush is still saving). The canvas
    // isn't locked yet, so this is what keeps the UI closed until it is.
    const [starting, setStarting] = useState(false);
    const busy = running || streamLock || starting;
    const { startTurn, retryLastTurn, approvePlan, startTeamPlan, cancelStart } = useTurnControls({
        busy, send, tierForSend, modeOptions, autoSend, messageCount: messages.length, pendingPlan: pendingPlan as { planId?: unknown } | null,
        dispatch, setStarting, beginTurn, definitionRef, screenIdRef, chromeRef, selectedNodeId, selectedNodeIds,
    });

    // Stop covers both halves of a busy pane: a running stream, and a start
    // still waiting on the pre-turn save (stop() alone ignores that one).
    const onStop = useCallback(() => { cancelStart(); stop(); }, [cancelStart, stop]);

    // "Discuss" on the plan card just moves the user to the composer to talk it
    // over before building — the card stays put.
    const composerRef = useRef<HTMLTextAreaElement>(null);
    useOpenDraft(initialPrompt, chrome?.focusAiChat);
    const focusComposer = useCallback(() => { composerRef.current?.focus?.(); }, []);

    // "What changed" click-to-select: jump to a node the turn touched. Resolve
    // its screen from the final draft so the canvas follows.
    const selectChangedNode = useCallback((nodeId: string) => {
        const def = shownChange?.finalDef;
        if (!def || !nodeId) return;
        const found = findNode(def, nodeId);
        if (found) {
            if (found.screen?.id) dispatch({ type: 'set_screen', screenId: found.screen.id });
            dispatch({ type: 'select_node', nodeId });
        } else if (findScreen(def, nodeId)) {
            // The id is a screen itself (a brand-new screen) — just go there.
            dispatch({ type: 'set_screen', screenId: nodeId });
        }
    }, [shownChange, dispatch]);

    // "Undo turn" is good for exactly one click: the turn's single history
    // entry. Once it is undone the summary describes state that no longer
    // exists, and a second undo would swallow the user's OWN previous edit —
    // so the summary (and with it the button) goes away.
    const undoTurn = useCallback(() => {
        chromeRef.current?.undoTurn?.();
        setLastChange(null);
    }, [setLastChange]);

    // "Revert to checkpoint": the version-history modal lives in EditorHeader
    // and isn't reachable from the chat pane, so point the user at it. (Noted
    // as a leftover — a chrome.openVersions handle would let us open it here.)
    const revertToCheckpoint = useCallback(() => {
        toast.info(t('studio_apps_edit.chat.revert_hint', 'Open “Version history” in the editor header to restore a checkpoint.'));
    }, [t]);

    const { listRef, listBodyRef, onScroll } = useBuildScroll(running);
    const { tables, isLoading: tablesLoading, isError: tablesFailed } = useAppTables(appId);
    const tableCount = tablesLoading || tablesFailed ? null : tables.length;
    const showWelcome = messages.length === 0 && !running && !pendingPlan && !reviewQuestions?.length;
    const [pendingBrief, setPendingBrief] = useState(initialBrief);
    const [include, setInclude] = useState(true);
    const review = showWelcome && !chrome?.aiDraft ? pendingBrief : undefined;
    const onPickWelcome = useCallback((text: string, kind: WelcomePickKind) => {
        startTurn(text, undefined, kind === 'idea' ? smallAsk : undefined);
    }, [startTurn, smallAsk]);
    // A team run takes no pictures: a message with one goes to the assistant itself, and the person is told.
    const sendOptionsFor = useCallback((attached: string[]): AppBuilderSendOptions | undefined => {
        if (!attached.length) return undefined;
        if (!team.active) return { images: attached };
        toast.info(t('studio_team.no_images', 'A team build takes no pictures, so the assistant handles this message by itself.'));
        return { images: attached, team: false };
    }, [team.active, t]);
    const teamPlan = useMemo(
        () => ({ waitingTeamPlan: stream.waitingTeamPlan, onStartTeamPlan: startTeamPlan, onChangeTeamPlan: focusComposer }),
        [stream.waitingTeamPlan, startTeamPlan, focusComposer],
    );
    const fixAll = useCallback(() => startTurn('Fix the validation errors in this app so it passes checks, without removing working features.', undefined, smallAsk), [startTurn, smallAsk]);
    const currentPhase = phases.length ? phases[phases.length - 1] as BuildPhaseInfo : null;
    const { waitingForFirstToken } = useBuildCue({ running, messages, turn, engine, toolDraft: toolDraft as ToolDraft | null, todos, currentPhase, reveal, doneInfoRef, definitionRef, chromeRef });

    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--bg-secondary)]">
            <PaneHeader />

            {/* Messages */}
            <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 custom-scrollbar">
                {review && <BuildRequestReview brief={review} mode={workMode} planLarge={alwaysPlanLarge} include={include} toggle={setInclude} />}
                {showWelcome && !review && (
                    <AppAssistantWelcome
                        definition={definition}
                        selectedNodeId={selectedNodeId}
                        tableCount={tableCount}
                        onPick={busy ? undefined : onPickWelcome}
                        workMode={workMode}
                        onWorkModeChange={forcedTier ? null : setWorkMode}
                    />
                )}
                {!showWelcome && (
                    <div ref={listBodyRef} className="flex w-full flex-col gap-4">
                        <BuilderTranscript
                            messages={messages} running={running} busy={busy} pendingPlan={pendingPlan}
                            currentPhase={currentPhase} continuation={continuation}
                            lastChange={shownChange} changeOpen={changeOpen} onToggleChange={() => setChangeOpen((o) => !o)}
                            onSelectChanged={selectChangedNode} onUndoTurn={lastChange && chrome?.undoTurn ? undoTurn : null}
                            onRevert={checkpoints.length ? revertToCheckpoint : null} onRetry={retryLastTurn}
                            onApprovePlan={approvePlan} onDiscussPlan={focusComposer} waitingForFirstToken={waitingForFirstToken}
                            reviewQuestions={reviewQuestions} onAnswerQuestions={(text) => startTurn(text)}
                            teamPlan={teamPlan}
                        />
                    </div>
                )}
            </div>

            <ValidationNotice
                validation={lastValidation}
                running={running}
                onFix={(message, nodeId) => startTurn(`Fix: ${message}`, nodeId ? { nodeId } : undefined, smallAsk)}
                onFixAll={Array.isArray(lastValidation?.errors) && lastValidation.errors.length > 0 ? fixAll : null}
                disabled={busy}
            />

            <BuilderComposer
                initialPrompt={initialBrief?.request ?? initialPrompt}
                prepared={!!review}
                busy={busy}
                composerRef={composerRef}
                onSend={async (text, attached) => {
                    const message = review && include && text ? briefText(review, text) : text;
                    const sent = await startTurn(message, draftContextFor(chrome?.aiDraft, text), sendOptionsFor(attached));
                    if (sent && pendingBrief) setPendingBrief(undefined);
                    return sent;
                }}
                onStop={onStop}
                modelTiers={modelTiers}
                tier={tierForSend}
                onTierChange={pickTier}
                forcedTier={forcedTier}
                workMode={workMode}
                onWorkModeChange={forcedTier ? null : setWorkMode}
                alwaysPlanLarge={alwaysPlanLarge}
                onAlwaysPlanLargeChange={setAlwaysPlanLarge}
                draft={chrome?.aiDraft}
                teamOption={team.option}
            />
        </div>
    );
}

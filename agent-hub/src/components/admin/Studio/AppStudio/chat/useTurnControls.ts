import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import type { Dispatch, RefObject } from 'react';
import { boundTableIdFor, canAutoSendApp } from './builderPaneModel';
import type { EditorChrome } from './builderPaneModel';
import { approvalWorkMode } from './appWorkModes';
import type { AppBuilderSendOptions } from '@/hooks/useAppBuilderStream';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';
import { flushFailureText } from '../editor/saveFailure';

type Send = (textOrOpts: string | AppBuilderSendOptions, maybeOpts?: AppBuilderSendOptions) => unknown;

interface TurnControlInputs {
    busy: boolean;
    send: Send;
    tierForSend: string;
    /**
     * What every typed turn carries: the work mode and the plan-first setting
     * derived from it. A pinned-tier mount passes `{ planMode: 'never' }` only.
     */
    modeOptions: AppBuilderSendOptions;
    autoSend: string | null;
    messageCount: number;
    pendingPlan: { planId?: unknown } | null;
    dispatch: Dispatch<AppEditorAction>;
    setStarting: (starting: boolean) => void;
    beginTurn: () => void;
    definitionRef: RefObject<AppDefinition | null>;
    screenIdRef: RefObject<string | null>;
    chromeRef: RefObject<EditorChrome | null>;
    selectedNodeId: string | null;
    selectedNodeIds: Set<string>;
    activePart?: { nodeId: string; id: string } | null;
}

function selectedPart(part: TurnControlInputs['activePart'], anchor: string | null, ids: string[]) {
    return part && part.nodeId === anchor && ids.length === 1 ? { selectedPartId: part.id } : {};
}

type FlushResult = Awaited<ReturnType<NonNullable<EditorChrome['flush']>>>;

/**
 * The gate every turn passes: save the pending local edit, then lock the
 * canvas and run.
 */
function useLockedStart({ dispatch, setStarting, beginTurn, chromeRef }: Pick<TurnControlInputs, 'dispatch' | 'setStarting' | 'beginTurn' | 'chromeRef'>) {
    const { t } = useTranslation();
    // Bumped whenever a pending start is cancelled (Stop during the pre-turn
    // flush), so a flush that resolves afterwards knows it was called off.
    const startGenRef = useRef(0);

    // Persist any pending local edit BEFORE the AI reads the app, then lock and
    // fire `run`. The builder reads the definition from the DB, and locking
    // pauses autosave, so an unsaved edit would be invisible to the AI and then
    // overwritten by the turn's markSaved. The lock therefore lands only AFTER
    // flush() resolves — locking first would strand the in-flight edit; until
    // then `starting` stands in for it so no second turn can begin.
    // flush() never rejects: a failed save RESOLVES `{ ok: false }` (invalid
    // draft, version conflict, managed app). Starting anyway would let the
    // turn's markSaved replace the canvas and silently drop that edit, so the
    // turn does not start. Resolves true when the turn was started.
    const lockAndRun = useCallback(async (run: () => void): Promise<boolean> => {
        setStarting(true);
        const gen = startGenRef.current;
        let flushed: FlushResult = null;
        try {
            flushed = await chromeRef.current?.flush?.();
        } catch {
            flushed = { ok: false };
        }
        if (gen !== startGenRef.current) return false;
        if (flushed && flushed.ok === false) {
            setStarting(false);
            toast.error(t('studio_apps_turn.not_started', '{reason} So the AI did not start; your message is still in the box.', {
                reason: flushFailureText(flushed, t),
            }));
            return false;
        }
        beginTurn();
        dispatch({ type: 'set_stream_lock', streamLock: true });
        setStarting(false);
        run();
        return true;
    }, [dispatch, beginTurn, setStarting, chromeRef, t]);

    /** Stop pressed while the pre-turn flush is still saving: call the start off. */
    const cancelStart = useCallback(() => {
        startGenRef.current += 1;
        setStarting(false);
    }, [setStarting]);

    return { lockAndRun, cancelStart };
}

/**
 * Starting AI turns: a typed message, an idea, a per-issue Fix, a
 * plan approval, "Try again" and a host's auto-sent brief all go through the
 * SAME streamLock/flush/commitTurn flow.
 */
export function useTurnControls({
    busy, send, tierForSend, modeOptions, autoSend, messageCount, pendingPlan, dispatch, setStarting, beginTurn,
    definitionRef, screenIdRef, chromeRef, selectedNodeId, selectedNodeIds, activePart,
}: TurnControlInputs) {
    const { lockAndRun, cancelStart } = useLockedStart({ dispatch, setStarting, beginTurn, chromeRef });
    // For retry-after-error: a typed turn re-sends its text, an approval
    // re-approves the SAME (edited) plan — re-sending the original text would
    // run the wrong turn and propose a fresh plan.
    const lastTurnRef = useRef<
        | { kind: 'turn'; text: string; extraContext: unknown; sendOptions: AppBuilderSendOptions | undefined }
        | { kind: 'approval'; planId: unknown; editedPlan: unknown }
        | null
    >(null);

    // Refs so startTurn reads the LIVE selection without re-binding every chip.
    const selectionRef = useRef({ selectedNodeId, selectedNodeIds, activePart });
    useEffect(() => { selectionRef.current = { selectedNodeId, selectedNodeIds, activePart }; });

    // The editor's current focus (selection / screen / bound table), merged
    // with any `extraContext` override (e.g. a per-issue Fix targeting a node).
    const buildContext = useCallback((extraContext?: unknown) => {
        const def = definitionRef.current;
        const { selectedNodeId: anchor, selectedNodeIds: ids, activePart: part } = selectionRef.current;
        const idList = ids instanceof Set ? [...ids] : [];
        // In the Data area the open tab goes along: the server then gives the turn the data tools of that tab.
        const dataView = chromeRef.current?.dataArea?.() ?? null;
        return {
            screenId: screenIdRef.current,
            selectedNodeIds: idList,
            ...(!dataView && selectedPart(part, anchor, idList)),
            boundTableId: boundTableIdFor(def, anchor || idList[idList.length - 1] || null),
            ...(dataView ? { dataView } : {}),
            ...(extraContext && typeof extraContext === 'object' ? extraContext : dataView && chromeRef.current?.dataFocus?.()),
        };
    }, [definitionRef, screenIdRef, chromeRef]);

    /**
     * Start one AI turn with `text`, threading editor focus as context.
     * `sendOptions` override the mode's defaults (e.g. an idea or a Fix
     * sends `workMode:'build'` + `planMode:'never'`). Goes through the SAME streamLock/flush/commitTurn
     * flow as a typed message.
     */
    const startTurn = useCallback((text: unknown, extraContext?: unknown, sendOptions?: AppBuilderSendOptions): Promise<boolean> => {
        const message = typeof text === 'string' ? text.trim() : '';
        // An attached picture is a complete ask on its own ("build this"), so a
        // turn needs text OR images.
        const attached = Array.isArray(sendOptions?.images) ? sendOptions.images.filter(Boolean) : [];
        if ((!message && !attached.length) || busy) return Promise.resolve(false);
        // Remember the turn so a retryable error (Wave 6c) can re-run it verbatim.
        const merged: AppBuilderSendOptions = { ...modeOptions, ...(sendOptions || {}) };
        lastTurnRef.current = { kind: 'turn', text: message, extraContext, sendOptions: merged };
        const context = buildContext(extraContext);
        return lockAndRun(() => send(message, { modelTier: tierForSend, context, ...merged }));
    }, [busy, send, buildContext, lockAndRun, tierForSend, modeOptions]);

    // A host's brief, sent once at mount (canAutoSendApp): the pane is fresh
    // (no messages, nothing in flight), so this is the first turn of a phase.
    // The ref survives re-renders and StrictMode's double effect; a new phase
    // is a new mount (the host's `key`). Rehydrated history that lands later
    // does not undo a send already made.
    const autoSentRef = useRef(false);
    const sendBrief = useEffectEvent(() => startTurn(autoSend, undefined, { planMode: 'never', workMode: undefined }));
    useEffect(() => {
        if (autoSentRef.current) return;
        if (!canAutoSendApp({ autoSend, messageCount, busy })) return;
        autoSentRef.current = true;
        sendBrief();
    }, [autoSend, busy, messageCount]);

    /**
     * Build what the user confirmed: send the (possibly edited) plan. Same
     * lock/flush/commit flow as a turn, and remembered so "Try again" after a
     * failed approval approves the same plan again.
     */
    const runApproval = useCallback((planId: unknown, editedPlan: unknown) => {
        lastTurnRef.current = { kind: 'approval', planId, editedPlan };
        const context = buildContext();
        return lockAndRun(() => send({
            plan: { planId, action: 'approve', plan: editedPlan },
            modelTier: tierForSend,
            context,
            // A plan approval keeps the everyday words of 'describe'; every
            // other mode approves as 'plan'. No mode for a pinned-tier mount.
            ...(modeOptions.workMode ? { workMode: approvalWorkMode(modeOptions.workMode) } : {}),
        }));
    }, [send, buildContext, lockAndRun, tierForSend, modeOptions]);

    // "Try again" on a retryable error item: re-run the last turn verbatim.
    const retryLastTurn = useCallback(() => {
        const lt = lastTurnRef.current;
        if (!lt || busy) return;
        if (lt.kind === 'approval') runApproval(lt.planId, lt.editedPlan);
        else startTurn(lt.text, lt.extraContext, lt.sendOptions);
    }, [busy, startTurn, runApproval]);

    /** Approve the (possibly edited) plan from the PlanCard. */
    const approvePlan = useCallback((editedPlan: unknown) => {
        if (busy || !pendingPlan) return;
        runApproval(pendingPlan.planId, editedPlan);
    }, [busy, pendingPlan, runApproval]);

    /**
     * Start the team plan that waits for the person (several agents under a coordinator). The
     * request names the plan by its id only: the server runs the plan it kept. Same lock/flush/commit
     * flow as a turn; a start that failed is started again from its card, so nothing is kept for "Try again".
     */
    const startTeamPlan = useCallback((planId: string) => {
        if (busy || !planId) return;
        lastTurnRef.current = null;
        // The start is a team's turn whatever the picker says now; "Just advise" builds nothing, so it starts as a plan.
        const workMode = modeOptions.workMode && modeOptions.workMode !== 'discuss' ? modeOptions.workMode : 'plan';
        lockAndRun(() => send({ team: true, teamStart: { planId }, workMode, modelTier: tierForSend }));
    }, [busy, lockAndRun, send, tierForSend, modeOptions.workMode]);

    return { startTurn, retryLastTurn, approvePlan, startTeamPlan, cancelStart };
}

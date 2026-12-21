import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { BuilderMessage, BuilderTodo, BuilderTurn, BuilderValidation } from '../builderStream';
import { finalizeStreaming, openTurn } from '../builderStream';
import type { AppBuilderSendOptions, BuilderToolDraft, ReviewQuestion, ReviewQuestionChange } from './types';
import { restoreTeamRun, waitingPlanId } from './team';
import { restoredMessageFilter } from './images';

/** The saved-session snapshot GET /builder/session/:appId hands back. */
interface RestoredSnapshot {
    messages?: BuilderMessage[];
    sessionId?: string | null;
    lastValidation?: BuilderValidation | null;
    pendingPlan?: unknown;
    checkpoints?: unknown;
    todos?: unknown;
    reviewQuestions?: unknown;
    /** The team plan that waits for the person's start (the server keeps it; here only its id matters). */
    teamPlan?: unknown;
}

const isChange = (c: unknown): c is ReviewQuestionChange => !!c && typeof c === 'object'
    && (['test', 'path', 'before', 'after'] as const).every((k) => typeof (c as Record<string, unknown>)[k] === 'string');

function reviewQuestion(value: unknown): ReviewQuestion | null {
    if (!value || typeof value !== 'object') return null;
    const { id, prompt, header, options, changes } = value as ReviewQuestion;
    if (typeof id !== 'string' || typeof prompt !== 'string' || !Array.isArray(options)
        || options.some(option => typeof option !== 'string') || (header != null && typeof header !== 'string')) return null;
    const row: ReviewQuestion = { id, prompt, options, ...(header != null ? { header } : {}) };
    if (changes === undefined) return row;
    if (!Array.isArray(changes) || !changes.length || !changes.every(isChange)) return null;
    row.changes = changes.map(({ test, path, before, after }) => ({ test, path, before, after }));
    return row;
}

/** Keep the decision whole. Losing even one question or expectation would make approval misleading. */
export function cleanReviewQuestions(raw: unknown): ReviewQuestion[] | null {
    if (!Array.isArray(raw) || !raw.length) return null;
    const list = raw.map(reviewQuestion);
    if (list.every((q): q is ReviewQuestion => q !== null)) return list;
    return [{ id: '', prompt: '', options: [], incomplete: true }];
}

export interface RestoreSetters {
    sessionIdRef: MutableRefObject<string | null>;
    setMessages: Dispatch<SetStateAction<BuilderMessage[]>>;
    setSessionId: Dispatch<SetStateAction<string | null>>;
    setLastValidation: Dispatch<SetStateAction<BuilderValidation | null>>;
    setPendingPlan: Dispatch<SetStateAction<unknown>>;
    setReviewQuestions: Dispatch<SetStateAction<ReviewQuestion[] | null>>;
    setCheckpoints: Dispatch<SetStateAction<unknown[]>>;
    setTodos: Dispatch<SetStateAction<BuilderTodo[]>>;
    setWaitingTeamPlan?: Dispatch<SetStateAction<string | null>>;
}

/** Rehydrate the transcript, plan, checkpoints and checklist from a saved snapshot. */
export function applyBuilderSnapshot(snap: RestoredSnapshot, s: RestoreSetters, { historyOnly = false } = {}): void {
    if (Array.isArray(snap.messages)) {
        // A reply of a team run carries the run as it was kept: only a well-formed one is shown again.
        const restored: BuilderMessage[] = snap.messages.filter(restoredMessageFilter())
            .map(({ thinkingParts: _privateParts, ...m }) =>
                (m.teamRun === undefined ? m : { ...m, teamRun: restoreTeamRun(m.teamRun) ?? undefined }));
        // A turn may have started while this request was in flight —
        // restore the history IN FRONT of it, never over it.
        s.setMessages((live) => (live.length ? [...restored, ...live] : restored));
    }
    // The live action owns its session, decisions, diagnostics and checklist,
    // even if it already finished by the time the earlier snapshot arrives.
    if (historyOnly) return;
    if (snap.sessionId) {
        s.sessionIdRef.current = snap.sessionId;
        s.setSessionId(snap.sessionId);
    }
    if (snap.lastValidation) s.setLastValidation(snap.lastValidation);
    // A build interrupted mid-approval left a plan on the snapshot
    // (top-level, trim-safe) — surface the card again so a refresh
    // doesn't lose the pending plan.
    if (snap.pendingPlan && typeof snap.pendingPlan === 'object') {
        s.setPendingPlan(snap.pendingPlan);
    }
    // A team plan that waited for a start still waits after a reload.
    s.setWaitingTeamPlan?.(waitingPlanId(snap.teamPlan));
    const restoredQuestions = cleanReviewQuestions(snap.reviewQuestions);
    if (restoredQuestions) s.setReviewQuestions(restoredQuestions);
    if (Array.isArray(snap.checkpoints)) {
        s.setCheckpoints(snap.checkpoints.filter((c: unknown) => c && typeof c === 'object'));
    }
    // The checklist the model was ticking survives a refresh.
    if (Array.isArray(snap.todos)) {
        s.setTodos(snap.todos
            .filter((t: BuilderTodo) => t && typeof t.text === 'string')
            .map((t: BuilderTodo) => ({ text: t.text, done: !!t.done })));
    }
}

/** The pieces of one `send(...)` call, normalised from `send(text, opts)` / `send(opts)`. */
export interface ParsedSend {
    options: AppBuilderSendOptions;
    message: string;
    isApproval: boolean;
    images: string[];
}

export function parseSendArgs(
    textOrOpts: string | AppBuilderSendOptions,
    maybeOpts?: AppBuilderSendOptions,
): ParsedSend {
    let options: AppBuilderSendOptions; let text: string | undefined;
    if (textOrOpts && typeof textOrOpts === 'object') {
        options = textOrOpts;
        text = typeof options.message === 'string' ? options.message : '';
    } else {
        text = textOrOpts;
        options = maybeOpts || {};
    }
    const message = typeof text === 'string' ? text.trim() : '';
    const isApproval = !!(options.plan && typeof options.plan === 'object');
    const images = Array.isArray(options.images) ? options.images.filter((u) => typeof u === 'string' && u) : [];
    return { options, message, isApproval, images };
}

export interface ActionStartSetters {
    /** Whether a draft has landed in this action; reset here, set by the draft callback. */
    draftLandedRef: MutableRefObject<boolean>;
    lastToolCallRef: MutableRefObject<unknown>;
    phasesTotalRef: MutableRefObject<number>;
    setRunning: Dispatch<SetStateAction<boolean>>;
    setLastValidation: Dispatch<SetStateAction<BuilderValidation | null>>;
    setPendingPlan: Dispatch<SetStateAction<unknown>>;
    setReviewQuestions: Dispatch<SetStateAction<ReviewQuestion[] | null>>;
    setPhases: Dispatch<SetStateAction<unknown[]>>;
    setCheckpoints: Dispatch<SetStateAction<unknown[]>>;
    setContinuation: Dispatch<SetStateAction<{ phase: unknown; total: number | null } | null>>;
    setTurn: Dispatch<SetStateAction<BuilderTurn | null>>;
    setToolDraft: Dispatch<SetStateAction<BuilderToolDraft | null>>;
    setMessages: Dispatch<SetStateAction<BuilderMessage[]>>;
}

/** A fresh user action: clean plan/phase/checkpoint slate, a new turn record, the user's bubble and a streaming assistant bubble. */
export function startBuilderAction(s: ActionStartSetters, p: ParsedSend): void {
    const { options, message, isApproval, images } = p;
    s.draftLandedRef.current = false;
    s.setRunning(true);
    s.setLastValidation(null);
    // A fresh user action starts a clean plan/phase/checkpoint slate. The
    // approval turn clears the pending card (the build is starting).
    s.setPendingPlan(null);
    s.setReviewQuestions(null);
    s.setPhases([]);
    s.setCheckpoints([]);
    s.setContinuation(null);
    s.phasesTotalRef.current = 0;
    // A fresh turn record: the waiting card counts from here. (The
    // checklist is NOT cleared — the model keeps ticking the same list
    // across turns; app_set_plan replaces it when it restructures.)
    s.setTurn(openTurn(options.modelTier));
    s.setToolDraft(null);
    // The previous turn's last call must not order THIS turn's first reveal.
    s.lastToolCallRef.current = null;
    // Push the user's message (a textless approval still gets a "Build it"
    // bubble so the transcript reads), any pictures they attached, then a
    // fresh streaming assistant bubble.
    const userBubble = message || (isApproval ? 'Build it' : '');
    s.setMessages((msgs) => [
        // A previously aborted turn may have left isStreaming behind —
        // settle it so its thinking block stops pulsing.
        ...finalizeStreaming(msgs),
        ...(userBubble ? [{ role: 'user' as const, content: userBubble }] : []),
        ...images.map((dataUrl) => ({ kind: 'image', dataUrl, caption: 'You attached this', fromUser: true })),
        { role: 'assistant' as const, content: '', thinkingParts: [], isStreaming: true },
    ]);
}

/**
 * A plan approval clears the plan card when it starts. One that failed before
 * any draft landed built nothing, so the card (edits included) comes back and
 * the user can approve again instead of facing an empty pane.
 */
export function restoreUnbuiltPlan(
    { failed, draftLanded, parsed, setPendingPlan }: { failed: boolean; draftLanded: boolean; parsed: ParsedSend; setPendingPlan: Dispatch<SetStateAction<unknown>> },
): void {
    if (!failed || draftLanded || !parsed.isApproval || !parsed.options.plan) return;
    const approved = parsed.options.plan as { planId?: unknown; plan?: unknown };
    setPendingPlan({ planId: approved.planId, plan: approved.plan });
}

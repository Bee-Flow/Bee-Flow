/**
 * The state of one Investigate run inside a direct-chat turn (routes/ai/directChat/streamTurn.js): its id, its
 * limits and timers, the abort signal every model call of the run carries, the counters, the snapshot and the
 * event channel.
 *
 * Stop: `signal` aborts when the person stops (the turn's client abort) or when the hard stop fires,
 * HARD_STOP_GRACE_MS after the time limit. The soft stop (time or tokens) is polled with checkSoftStop: no new step
 * or round starts after it.
 *
 * `emit` restores the Privacy Shield placeholders in every string of an event before it goes out, with the same
 * token map getter the turn's streamed text uses (usecases/ai/directChat/streamCallbacks.js); the snapshot itself
 * stays tokenised.
 *
 * The host. Direct chat runs the engine on its own turn and leaves `host` null: every default below is the chat's.
 * Another host (an App Studio AI step, usecases/ai/appStudioInvestigate/appInvestigate.mts) runs the same plan, research,
 * review core on a headless turn and puts here what differs: the tier permission, provider and routing facts of the
 * person the run acts for (`modelDeps`), the usage row of each model call (`logCall`), and a guard every model call
 * goes through (`guardCall`: a per-call time-out), and what its researchers should know of its own tools
 * (`researcherBrief`). Tools and the forced-tool call are the deps of the phase
 * (researchPhase.mts ResearchDeps), progress is the turn's `send`.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { ResearchLimits } from './researchLimits.mts';
import type { RoleModel, RoleModelDeps } from './researchModels.mts';
import type { ResearchCall, UsageFields } from './researchUsage.mts';
import { emptySnapshot, mapStrings, type ResearchSnapshot } from './researchSnapshot.mts';

const nodeRequire = createRequire(import.meta.url);

/** A tool definition as the turn's tool stack holds it. */
export interface ToolDef { type?: string; name?: string; function?: { name?: string; description?: string; parameters?: unknown } }

/** A chat message as the turn holds it (content is text or content parts). */
export interface TurnMessage { role: string; content?: unknown; tool_calls?: unknown; tool_call_id?: string; [key: string]: unknown }

/**
 * What the research phase reads and changes of the direct-chat turn (routes/ai/directChat/turnState.js). Loosely
 * typed on purpose: the turn is the route's own object, and this file only names the fields it uses.
 */
export interface ResearchTurn {
    req: unknown;
    res: { end(): unknown; writableEnded?: boolean };
    send(event: string, data?: unknown): unknown;
    clientAbort: AbortController;
    clientGone: boolean;
    userId: string;
    message?: string | null;
    convId?: string | null;
    piiTokenMap?: unknown;
    /** The resolved Privacy Shield of the turn (its DLP allow-listed hosts classify the role models' providers). */
    orgShield?: unknown;
    userOrgId?: unknown;
    userOrgForTiers?: unknown;
    resolvedTier: string;
    modelId: string;
    adapter: unknown;
    config: unknown;
    apiKey: unknown;
    apiUrl: string;
    tiers: unknown;
    timezone?: string | null;
    directChatTools: ToolDef[];
    messages: TurnMessage[];
    volatileMessage: { content?: unknown } | null | undefined;
    chatOptions: Record<string, unknown>;
    resolvedHistory?: unknown;
    formAnswers?: unknown;
    askFormUi?: boolean;
    askForm: unknown;
    attachments?: unknown;
    persistedAttachments?: unknown;
    webSearches: unknown[];
    fullContent: string;
    research: ResearchRun | null;
}

/** What a host other than direct chat changes of a run (see the header); null for direct chat. */
export interface ResearchRunHost {
    /** Tier permission, provider and routing facts for the role models (default: the chat's, researchModels.mts). */
    modelDeps?: RoleModelDeps;
    /** The usage row of one model call, in place of the chat's research row (researchUsage.mts). Never throws. */
    logCall?: (call: ResearchCall, fields: UsageFields) => Promise<void> | void;
    /** Every model call of the run goes through it; `call` gets the signal to send (default: the run's signal). */
    guardCall?: <T>(modelId: string, call: (signal: AbortSignal | undefined) => Promise<T>) => Promise<T>;
    /** Lines every researcher's system prompt ends with: how the host's own tools are meant (their columns, their rules). */
    researcherBrief?: string;
}

export interface ResearchRun {
    runId: string;
    /** The host's overrides; null for direct chat. */
    host: ResearchRunHost | null;
    startedAt: number;
    limits: ResearchLimits;
    signal: AbortSignal;
    hardStop: AbortController;
    deadlineAt: number | null;
    softStop: 'time' | 'tokens' | null;
    tokensUsed: number;
    usage: { calls: number; inputTokens: number; outputTokens: number };
    snapshot: ResearchSnapshot;
    seenUrls: Set<string>;
    readUrls: Set<string>;
    readFiles: Set<string>;
    /** The turn's own model (the Investigate tier), captured before the writer may swap it. */
    turnModel: RoleModel;
    /** Role models resolved this run, per wanted tier (researchModels.mts). */
    models: Map<string, Promise<RoleModel>>;
    /** The tier and model the writer uses, once chosen (researchWriter.mts). */
    writer: { tier: string; modelId: string } | null;
    /** A provider error is reported to org health once per run, not per step. */
    providerProblemRaised: boolean;
    /** The person's integration credentials for the tools, read once per run (utils/routeHelpers getUserAuth). */
    userAuth: Promise<unknown> | null;
    emit(event: string, data: Record<string, unknown>): void;
    /** The Privacy Shield placeholders of a text restored, for what the person sees (the way `emit` does). */
    restore(text: string): string;
    release(): void;
}

interface Untokeniser { restore(text: string): string }

function displayRestorer(turn: ResearchTurn): (text: string) => string {
    try {
        const { createUntokeniser } = nodeRequire('../../../../core/dlp/untokeniseStream') as { createUntokeniser: (m: () => unknown) => Untokeniser };
        const dlpRunner = nodeRequire('../../../../core/dlp/dlpRunner') as { getTurnTokenMap: (c: unknown, m: unknown) => Record<string, string> };
        const untok = createUntokeniser(() => dlpRunner.getTurnTokenMap(turn.convId, turn.piiTokenMap));
        return (text) => untok.restore(text);
    } catch {
        return (text) => text;
    }
}

/** The turn's own model, as a role model (the fallback every role ends on). */
export function turnRoleModel(turn: ResearchTurn): RoleModel {
    return {
        tier: turn.resolvedTier, modelId: turn.modelId, adapter: turn.adapter, config: turn.config,
        apiKey: turn.apiKey, apiUrl: turn.apiUrl, options: null,
    };
}

export function createResearchRun(turn: ResearchTurn, limits: ResearchLimits, releaseSlot: () => void, now: number = Date.now(), host: ResearchRunHost | null = null): ResearchRun {
    const runId = randomUUID();
    const hardStop = new AbortController();
    const deadlineAt = limits.maxMinutes > 0 ? now + limits.maxMinutes * 60_000 : null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (deadlineAt !== null) {
        timer = setTimeout(() => hardStop.abort(new Error('research_hard_stop')), deadlineAt - now + limits.hardStopGraceMs);
        timer.unref?.();
    }
    const restore = displayRestorer(turn);
    let released = false;
    const turnModel = turnRoleModel(turn);
    return {
        runId, host, startedAt: now, limits,
        signal: AbortSignal.any([turn.clientAbort.signal, hardStop.signal]),
        hardStop, deadlineAt, softStop: null, tokensUsed: 0,
        usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
        snapshot: emptySnapshot(runId, now, null),
        seenUrls: new Set(), readUrls: new Set(), readFiles: new Set(),
        turnModel, models: new Map(), writer: null, providerProblemRaised: false, userAuth: null,
        emit(event, data) {
            try { turn.send(event, mapStrings(data, restore)); } catch { /* the stream is gone: nothing to tell */ }
        },
        restore,
        release() {
            if (released) return;
            released = true;
            if (timer) clearTimeout(timer);
            // A researcher still running (a sibling of a step that threw) stops with the turn, not detached.
            if (!hardStop.signal.aborted) hardStop.abort(new Error('research_released'));
            releaseSlot();
        },
    };
}

/**
 * One model call of the run, through the host's guard when it has one. `call` gets the signal to send: the run's own,
 * or the run's and the guard's together, so a person's stop, the hard stop and the guard's time-out all end it.
 */
export function runCall<T>(run: Pick<ResearchRun, 'host' | 'signal'>, modelId: string, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const guard = run.host?.guardCall;
    if (!guard) return call(run.signal);
    return guard(modelId, (own) => call(own ? AbortSignal.any([run.signal, own]) : run.signal));
}

/** The soft stop, once: time or tokens used up. No new step or round starts after it. */
export function checkSoftStop(run: ResearchRun, now: number = Date.now()): 'time' | 'tokens' | null {
    if (run.softStop) return run.softStop;
    let hit: 'time' | 'tokens' | null = null;
    if (run.deadlineAt !== null && now >= run.deadlineAt) hit = 'time';
    else if (run.limits.maxTokens > 0 && run.tokensUsed >= run.limits.maxTokens) hit = 'tokens';
    if (hit) {
        run.softStop = hit;
        if (!run.snapshot.limitsHit.includes(hit)) run.snapshot.limitsHit.push(hit);
    }
    return hit;
}

/** The person stopped the turn or left. */
export function clientStopped(turn: Pick<ResearchTurn, 'clientGone' | 'clientAbort'>): boolean {
    return turn.clientGone || turn.clientAbort.signal.aborted;
}

/** An AbortError, the shape the turn's error handler treats as a cancel. */
export function abortError(): Error {
    const e = new Error('The investigation was stopped');
    e.name = 'AbortError';
    return e;
}

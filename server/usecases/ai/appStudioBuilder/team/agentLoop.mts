/**
 * One agent of a team run at work: its own draft of the app, the builder's prompt with the team
 * note, the builder's build loop, and how the loop ended.
 *
 * An agent IS a builder turn (the loop, the tools, the repair ladders, the validation after each
 * change are the builder's own, routes/ai/appStudioBuilder/buildLoop.js), with three differences:
 *
 *   - its tool calls pass the team's gate (./agentGate.mts): only its own tools, only its own parts;
 *   - its saves stay in its own draft until its part is finished (./landing.mts). The data agent
 *     is the exception: a table is created in the database when it is made, and that agent works
 *     alone, so it saves as a normal turn of the person does;
 *   - what it sends goes to the run, not to the chat: the run shows a row per agent. Only the
 *     coordinator's words and steps reach the chat as an assistant's would.
 *
 * Every agent acts as the person who started the run: a builder's run builds with a builder's
 * rights, and what the owner must confirm waits for the owner.
 */

import { createRequire } from 'node:module';
import { makeAgentGate } from './agentGate.mts';
import type { AgentDraft, GateHost } from './agentGate.mts';
import { agentMenu } from './agentTools.mts';
import { readBase, stagedSaves } from './landing.mts';
import type { StagedAgent } from './landing.mts';
import type { AgentKind } from './teamPlan.mts';
import type { PartDeps } from '../../../studioApps/saveParts.mts';
import { builderPartSaves } from '../builderSaves.mts';
import { joinReply } from '../turnRecord.mts';
import { msg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type Send = (event: string, data: Record<string, unknown>) => void;

/** The model of a run: every agent uses the one the person's turn resolved to. */
export interface RunModel {
    adapter: unknown;
    cfg: Obj;
    modelId: string;
    tier: Obj;
    resolvedTier: string;
}

/** What the route hands the run: the builder's own loop and turn set-up, which live beside the route. */
export interface LoopDeps {
    runBuildLoop(turn: Obj, ctx: Obj): Promise<void>;
    loadTurnDataModel(draft: Obj, ownerId: string): Promise<void>;
    attachCrossTurnState(draft: Obj, opts: { priorSnapshot?: unknown; message?: string | null }): void;
    /** The builder's prompt for one turn (usecases/ai/appStudioBuilder/promptAssembly.js by default). */
    assembleTurnPrompt?(opts: Obj): Promise<{ profile: Obj; tools: unknown[]; messages: unknown[]; contextPlan?: unknown; storedHistory?: unknown[] }>;
}

/** What every agent loop of a run shares. */
export interface LoopHost {
    appId: string;
    orgId?: string | null;
    /** The person who started the run. */
    actorId: string;
    role: 'owner' | 'builder';
    sessionId: string;
    /** The person's message: the brief every agent's naming and screen rules read. */
    request: string;
    locale: string | null;
    model: RunModel;
    deps: LoopDeps;
    partDeps: PartDeps;
    gate: GateHost;
    /** The run was stopped (by the person, or by a ceiling): no loop starts another round. */
    stopped(): boolean;
    /** The client's abort: an in-flight model call ends when the person stops the run. */
    abort: AbortController;
}

export interface LoopSpec {
    id: string;
    kind: AgentKind;
    /** The machine notes of this loop (the team note first). */
    notes: string[];
    /** The words of the turn: the person's message for the coordinator, the part for an agent. */
    message: string;
    /** Its saves wait in its draft until the part is finished; false for the data agent. */
    staged: boolean;
    /** The saved conversation the coordinator continues; null for every other loop. */
    history?: unknown;
    /** Checked editor focus for the first coordinator request; workers omit it. */
    editorContext?: Obj | null;
    /** Validated screen ids from the plan, never the caller’s editor focus. */
    assignedScreens?: string[];
    /** Where the loop's events go. */
    send: Send;
    /** A step of the loop that changed the draft passed the gate. */
    plan?: (args: unknown, draft: AgentDraft) => Promise<Obj>;
    /**
     * The question card of the work modes that ask first (../workMode.mts): the tool on the menu and
     * the state its handler in the build loop reads. Absent: the loop asks nothing.
     */
    questions?: { tool: unknown; state: Obj };
    /** The model of this loop; absent: the run's own (the person's tier). */
    model?: RunModel;
    /** Work on the draft before the model's first round (the screens of an approved plan); answers why it cannot start, or null. */
    prepare?: (draft: AgentDraft) => Promise<Msg | null>;
    /** Further notes that need the turn's profile (the look of a new app); a model call they make counts in `usageTotals`. */
    moreNotes?: (ctx: NotesContext) => Promise<string[]>;
}

export interface NotesContext {
    profile: Obj;
    draftWrap: AgentDraft;
    usageTotals: { inputTokens: number; outputTokens: number };
}

export type LoopEnd = 'finished' | 'failed' | 'stopped';

export interface LoopResult {
    end: LoopEnd;
    /** Why it did not finish, for the person: a sentence by key. */
    error: Msg | null;
    /** It finished because its rounds ran out, not because its model said so. */
    ranOut: boolean;
    /** What the agent said when it ended. */
    report: string;
    proseParts: string[];
    turn: Obj;
    draft: AgentDraft;
    /** The agent's staged work, to land; null for a loop that saved as it went. */
    staged: StagedAgent | null;
    usageTotals: { inputTokens: number; outputTokens: number };
    storedHistory: unknown[];
    startedAt: number;
    /** The model the loop ran on. */
    modelId: string;
}

const MAX_ITERATIONS = 24;

function freshTurn(): Obj {
    return {
        iter: 0, lastFinalized: false, toolCallCount: 0, mutatingToolCalls: 0, validationErrorCount: 0, modelEndedTurn: false,
        builtThisTurn: false, proposedPlan: null, reviewQuestions: null, heldChange: null, testRun: null, lastPhaseIndex: null,
        lastValidation: null, persistBroken: false, clientGone: false,
    };
}

/** What a draft is opened for: whose it is, and whether its saves wait in it. */
export type DraftSpec = Pick<LoopSpec, 'id' | 'kind' | 'staged'> & { history?: unknown };

/** The agent's own draft of the app as it is stored now. Null when the app is gone. */
export async function openDraft(host: LoopHost, spec: DraftSpec): Promise<{ draft: AgentDraft; staged: StagedAgent | null } | null> {
    const read = await readBase(host.partDeps, host.appId);
    if (!read) return null;
    const { app, base } = read;
    const draft: AgentDraft = {
        userId: app.userId, orgId: app.organizationId ?? host.orgId ?? null, appId: app.id, version: base.version,
        // The conversation is shared. The provider key is derived separately for each role.
        builderSessionId: host.sessionId,
        def: structuredClone(base.definition), modelSupportsVision: false,
    };
    if (host.role === 'builder') Object.assign(draft, { buildRole: 'builder', actorId: host.actorId });
    let staged: StagedAgent | null = null;
    if (spec.staged) {
        staged = { id: spec.id, draft, base, stagedOps: [] };
        draft.partSaves = stagedSaves(staged);
    } else if (host.role === 'builder') draft.partSaves = builderPartSaves(host.actorId);
    try {
        await host.deps.loadTurnDataModel(draft, app.userId);
    } catch (err) {
        (nodeRequire('../../../../utils/bestEffort') as { fallback: (where: string, e: unknown) => void }).fallback('usecases/ai/appStudioBuilder/team/agentLoop:openDraft', err);
    }
    // A builder's run reads as the builder: the linked tables as that person may see them (./actorView.mts).
    await host.gate.view?.attach(draft);
    host.deps.attachCrossTurnState(draft, { priorSnapshot: spec.history ?? null, message: host.request });
    return { draft, staged };
}

function assembler(host: LoopHost): NonNullable<LoopDeps['assembleTurnPrompt']> {
    return host.deps.assembleTurnPrompt
        ?? (nodeRequire('../promptAssembly') as { assembleTurnPrompt: NonNullable<LoopDeps['assembleTurnPrompt']> }).assembleTurnPrompt;
}

/** The context the builder's loop runs in, with the team's gate around every call. */
async function loopContext(host: LoopHost, spec: LoopSpec, draft: AgentDraft, state: { error: Msg | null; proseParts: string[]; usageTotals: { inputTokens: number; outputTokens: number } }) {
    const model = spec.model ?? host.model;
    const assembled = await assembler(host)({
        agentKind: spec.kind, assignedScreens: spec.assignedScreens, send: spec.send, userId: host.actorId, modelId: model.modelId, resolvedTier: model.resolvedTier, draftWrap: draft,
        priorSnapshot: spec.history ?? null, isApproval: false, planMode: 'never', editorContext: spec.editorContext ?? null, inboundImages: [],
        modelSupportsVision: false, effectiveMessage: spec.message, imageTools: [], personLanguage: host.locale, proseParts: state.proseParts,
        designNotes: async ({ profile }: { profile: Obj }) => [...spec.notes, ...(spec.moreNotes ? await spec.moreNotes({ profile, draftWrap: draft, usageTotals: state.usageTotals }) : [])],
    });
    const own = agentMenu(assembled.tools as Array<{ function?: { name?: string } }>, spec.kind);
    const tools = spec.questions ? [...own, spec.questions.tool as { function?: { name?: string } }] : own;
    const gate = makeAgentGate({
        ...host.gate,
        ...(spec.plan ? { plan: (args: unknown) => (spec.plan as NonNullable<LoopSpec['plan']>)(args, draft) } : {}),
        ...(spec.questions ? { alsoAllowed: new Set(['app_ask_questions']) } : {}),
    }, spec);
    const iterationBudget = Math.min(Number(assembled.profile.maxIterations) || MAX_ITERATIONS, MAX_ITERATIONS);
    const ctx: Obj = {
        res: { get writableEnded() { return host.stopped(); } },
        send: spec.send,
        // The builder's own error of a model round (its code says which): the person reads that its model stopped.
        sendError: (code: string) => { state.error ??= modelFailure(code); },
        messages: assembled.messages, contextPlan: assembled.contextPlan, agentKind: spec.kind, adapter: model.adapter, cfg: model.cfg, modelId: model.modelId, tier: model.tier,
        screenWork: spec.kind === 'build' ? { ids: spec.assignedScreens ?? [], dryRunDenied: 0 } : undefined,
        profile: assembled.profile, tools, toolNameSet: new Set(tools.map((t) => String(t.function?.name ?? ''))),
        iterationBudget, draftWrap: draft, userId: host.actorId, modelSupportsVision: false, approvedPlanForTurn: null,
        writeCheckpoint: async () => undefined, usageTotals: state.usageTotals, proseParts: state.proseParts, clientAbort: host.abort,
        ...(spec.questions ? { workMode: spec.questions.state } : {}),
        locale: host.locale, beforeCall: (name: string, args: unknown) => gate.beforeCall(name, args, draft), applyCall: gate.applyCall,
    };
    return { ctx, iterationBudget, storedHistory: assembled.storedHistory ?? [] };
}

function modelFailure(code: string) {
    if (code === 'model_busy') return msg('why_model_busy');
    if (code === 'context_full') return msg('why_context_full');
    return msg('why_model', { code });
}

/**
 * How the loop ended. A loop that ran out of rounds is `ranOut`: the run lands its part only when
 * that part is valid as it stands (the builder's own rule for a turn that ran out of rounds).
 */
function endOf(host: LoopHost, turn: Obj, error: Msg | null, iterationBudget: number): { end: LoopEnd; error: Msg | null; ranOut: boolean } {
    if (host.stopped()) return { end: 'stopped', error: null, ranOut: false };
    if (error || turn.persistBroken) return { end: 'failed', error: error ?? msg('why_save'), ranOut: false };
    if (turn.repeatedRefusal) {
        const cause = turn.repeatedRefusal === 'placement' ? 'why_placement'
            : turn.repeatedRefusal === 'tests' ? 'why_test_save' : 'why_refused';
        return { end: 'failed', error: msg(cause), ranOut: false };
    }
    const held = turn.heldChange as { prompt?: unknown } | null;
    if (held) return { end: 'failed', error: msg('why_needs_you', { what: String(held.prompt ?? '').slice(0, 300) }), ranOut: false };
    // A question card is out: the turn ended there on purpose, and the person's answer comes back as the next message.
    if (turn.modelEndedTurn || turn.reviewQuestions) return { end: 'finished', error: null, ranOut: false };
    if (Number(turn.iter) >= iterationBudget) return { end: 'finished', error: null, ranOut: true };
    return { end: 'failed', error: msg('why_stopped_early'), ranOut: false };
}

/** Run one agent loop to its end. Never throws for a failure of the agent: the result says how it ended. */
export async function runAgentLoop(host: LoopHost, spec: LoopSpec): Promise<LoopResult> {
    const startedAt = Date.now();
    const state = { error: null as Msg | null, proseParts: [] as string[], usageTotals: { inputTokens: 0, outputTokens: 0 } };
    const turn = freshTurn();
    const modelId = (spec.model ?? host.model).modelId;
    const opened = await openDraft(host, spec);
    if (!opened) {
        return { end: 'failed', error: msg('why_gone'), ranOut: false, report: '', proseParts: [], turn, draft: { def: {} }, staged: null, usageTotals: state.usageTotals, storedHistory: [], startedAt, modelId };
    }
    const { draft, staged } = opened;
    let iterationBudget = MAX_ITERATIONS;
    let storedHistory: unknown[] = [];
    try {
        state.error = spec.prepare ? await spec.prepare(draft) : null;
        if (!state.error) {
            const built = await loopContext(host, spec, draft, state);
            ({ iterationBudget, storedHistory } = built);
            await host.deps.runBuildLoop(turn, built.ctx);
        }
    } catch (err) {
        (nodeRequire('../../../../telemetry/log') as { error: (...a: unknown[]) => void }).error(`[AppStudioTeam] agent ${spec.id} failed:`, err);
        state.error = state.error ?? msg('why_internal');
    }
    const { end, error, ranOut } = endOf(host, turn, state.error, iterationBudget);
    return { end, error, ranOut, report: joinReply(state.proseParts), proseParts: state.proseParts, turn, draft, staged, usageTotals: state.usageTotals, storedHistory, startedAt, modelId };
}

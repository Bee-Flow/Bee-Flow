/**
 * A team run: several AI agents build ONE app at the same time, under one coordinator.
 *
 *   coordinator   reads the request. A small change it makes itself. For anything larger it writes
 *                 a plan (./teamPlan.mts): the parts, who builds each, the contract they share.
 *                 The run then makes the planned screens (empty), and the coordinator sets what
 *                 belongs to the whole app (name, look, navigation).
 *   agents        each builds its own part in its own draft (./agentLoop.mts). The data model
 *                 comes first; the others start when what they wait for has landed, at most
 *                 `parallel` at a time (./schedule.mts). A finished part is saved in one go
 *                 (./landing.mts); a part that failed or was stopped is left as it was.
 *   checks        the run checks the whole app (./checks.mts) and hands each failure back to the
 *                 agent that owns the failing part, for a bounded number of rounds.
 *   summary       one report for the person: who built what, what the checks said, what is left.
 *
 * The plan's acceptance and handing out the parts are in ./runPlan.mts, the checks, the fix rounds
 * and the summary in ./runClosing.mts; this file is the run itself and its agents.
 *
 * Where the person approves the plan first (./planApproval.mts) a run is two requests: the one
 * that plans ends with the plan waiting and nothing written, and the one that starts runs the
 * plan as it was kept. The agents work on their own model tier when one is named for them
 * (appStudio/teamBuildPolicy.mts teamAgentTier); the coordinator keeps the person's.
 *
 * Who may write what is the run's registry (./ownership.mts), checked on every tool call
 * (./agentGate.mts). The run lives in the request that started it: when the person stops it (the
 * stream closes) or a ceiling is reached, no agent starts another round and no unfinished part
 * is saved.
 *
 * The plumbing is the research swarm's (core/swarms/swarmRuntime.js): agents side by side that
 * share one tool stack and one model resolution, a snapshot of the run for the chat, and a usage
 * row per agent under one run id (`swarm_run_id`), so the cost of a run is read the same way.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { COORDINATOR, Ownership } from './ownership.mts';
import type { AgentKind, PlannedAgent, TeamPlan } from './teamPlan.mts';
import { openDraft, runAgentLoop } from './agentLoop.mts';
import type { LoopHost, LoopResult, RunModel, Send } from './agentLoop.mts';
import { runInOrder } from './schedule.mts';
import { RunBudget } from './runBudget.mts';
import type { CheckResult, Finding } from './checks.mts';
import type { AgentDraft, ApplyCall, TeamRequest } from './agentGate.mts';
import type { PartDeps } from '../../../studioApps/saveParts.mts';
import { aiDraftCheck } from '../builderSaves.mts';
import { defaultPartDeps } from '../../../studioApps/partDeps.mts';
import { acceptPlan, beginApprovedPlan, coordinatorNotes, handOver, questionCard } from './runPlan.mts';
import { finalize, integrate, noteGaps, say, summarize } from './runClosing.mts';
import { codeNames } from './assignment.mts';
import { logLoopUsage, settle } from './runSaving.mts';
import { plannedWork, savedTestName, TEST_SAVES } from './agentWork.mts';
import { makeActorView } from './actorView.mts';
import type { AgentRow, LeftItem, TeamRunInput, TeamRunResult, TeamSnapshot, TeamSummary } from './runTypes.mts';
import { agentName, msg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

export type { AgentRow, AgentRowState, LeftItem, TeamDeps, TeamRunInput, TeamRunResult, TeamSnapshot, TeamSummary } from './runTypes.mts';

const STEP_EVENTS = new Set(['message', 'thinking_start', 'thinking', 'thinking_stop', 'thinking_summary', 'context_window', 'round_start', 'prompt_progress', 'tool_draft', 'review_questions']);

/** One team run: its registry, its rows in the chat, its budget, and how an agent's work is saved. */
export class TeamRun {
    readonly runId: string;
    readonly rows = new Map<string, AgentRow>();
    readonly requests: TeamRequest[] = [];
    readonly left: LeftItem[] = [];
    readonly failedFixes = new Map<string, Msg>();
    readonly budget: RunBudget;
    readonly partDeps: PartDeps;
    readonly apply: ApplyCall;
    readonly host: LoopHost;
    readonly ownership = new Ownership();
    plan: TeamPlan | null = null;
    /** The plan of this request waits for the person's start: nothing of this request is written. */
    awaiting: { planId: string; replans: number } | null = null;
    /** The coordinator's question card is out: the request ends there, and nothing of it is written. */
    questionsOut = false;
    stoppedBy: 'person' | 'budget' | null = null;
    waitsForOwner = 0;
    changed = false;
    checks: CheckResult[] = [];
    findings: Finding[] = [];
    rounds = 0;
    designNotes: string[] = [];
    /** The agents whose own work landed: they can act on what the checks find in it. */
    readonly finished = new Set<string>();
    /** The rows of agents that said they were finished without building all they were given (./assignment.mts). */
    readonly unfinished = new Set<string>();
    /** The code components the app declared before the run: a component of this run is any other. */
    codeBefore: ReadonlySet<string> = new Set();
    /** One landing at a time (./runSaving.mts). */
    landing: Promise<unknown> = Promise.resolve();
    private loops = 0;
    private readonly asked = new Set<string>();

    readonly input: TeamRunInput;

    constructor(input: TeamRunInput) {
        this.input = input;
        this.runId = input.runId ?? `team_${randomUUID()}`;
        const { deps, limits, model } = input;
        this.partDeps = deps.partDeps ? deps.partDeps() : { ...defaultPartDeps(), check: aiDraftCheck };
        this.apply = deps.apply ?? (nodeRequire('../../../../appStudio/builderTools') as { applyToolCall: ApplyCall }).applyToolCall;
        const costOf = deps.costOf ?? ((m: string, i: number, o: number) => (nodeRequire('../../../../core/llm/modelCosts') as { computeCost: (m: string, i: number, o: number) => number }).computeCost(m, i, o));
        this.budget = new RunBudget(limits, (m, i, o) => costOf(m, i, o));
        this.host = {
            appId: input.appId, orgId: input.orgId, actorId: input.actorId, role: input.role, sessionId: input.sessionId, request: input.request, locale: input.locale,
            model, deps, partDeps: this.partDeps, abort: input.abort, stopped: () => this.isStopped(),
            gate: {
                ownership: this.ownership,
                request: (r) => this.keepRequest(r),
                needsPerson: (from, prompt) => this.left.push(msg('left_needs_you', { agent: this.nameOf(from), what: prompt.slice(0, 300) })),
                apply: this.apply,
                closed: () => this.closedBecause(),
                // A builder's run reads as the builder (./actorView.mts); an owner's run needs no view.
                ...(input.role === 'builder' ? { view: makeActorView(input.actorId, deps.describeLinked) } : {}),
            },
        };
    }

    /** Why the coordinator's turn takes no call any more: its plan waits for the person, or its questions do. */
    private closedBecause(): string | null {
        if (this.awaiting) return 'The plan waits for the person\'s start, and nothing is built before it. End your turn now with one or two sentences about the plan.';
        return this.questionsOut ? 'Your questions are with the person, and nothing is planned or built before they answer. End your turn now.' : null;
    }

    /** The model the agents work on: the tier named for them, else the person's own. */
    agentModel(): RunModel {
        return this.input.agentModel ?? this.input.model;
    }

    /** The tiers the coordinator picked that could not be used here. */
    readonly tiersMissing = new Set<string>();
    private readonly tierModels = new Map<string, Promise<RunModel | null>>();

    /** Whether the coordinator's plan decides the tier of each agent. */
    private planPicksTiers(): boolean {
        return this.input.agentTiers?.rule.kind === 'plan';
    }

    /** The tier a planned agent will work on, as the plan lists it (before its model is resolved). */
    plannedTier(agent: PlannedAgent): string | null {
        const rule = this.input.agentTiers?.rule;
        if (rule?.kind === 'plan') return agent.tier ?? null;
        if (rule?.kind === 'tier') return this.input.agentModel?.resolvedTier || null;
        return this.input.model.resolvedTier || null;
    }

    /**
     * The model a piece of work runs on: the tier the coordinator picked for it, resolved once per
     * run. A tier the person may not use, or one without a model here, falls back to the person's
     * own (`missing` names it). Without a plan that picks, the run's agent model as before.
     */
    async modelFor(agent: PlannedAgent): Promise<{ model: RunModel; tier: string | null; missing: string | null }> {
        const person = this.input.model;
        const tiers = this.input.agentTiers;
        if (!tiers || !this.planPicksTiers() || !agent.tier) {
            const model = this.agentModel();
            return { model, tier: model.resolvedTier || null, missing: null };
        }
        if (agent.tier === person.resolvedTier) return { model: person, tier: agent.tier, missing: null };
        if (!this.tierModels.has(agent.tier)) this.tierModels.set(agent.tier, tiers.resolve(agent.tier).catch(() => null));
        const model = await this.tierModels.get(agent.tier);
        if (model) return { model, tier: agent.tier, missing: null };
        this.tiersMissing.add(agent.tier);
        return { model: person, tier: person.resolvedTier || null, missing: agent.tier };
    }

    /** The tiers named for the agents that could not be used here, for the card. */
    tierMissing(): string | null {
        return this.input.agentTierMissing ?? ([...this.tiersMissing].join(', ') || null);
    }

    isStopped(): boolean {
        const { res, abort } = this.input;
        if (!this.stoppedBy && (res.writableEnded || res.destroyed || abort.signal.aborted)) this.stoppedBy = 'person';
        return this.stoppedBy !== null;
    }

    /** The row an agent works under: its own, or the one it shares with other work of the same agent (./teamPlan.mts `worker`). */
    rowOf(agentId: string): AgentRow | undefined {
        return this.rows.get(this.plan?.agents.find((a) => a.id === agentId)?.worker ?? agentId);
    }

    titleOf(agentId: string): string {
        return this.plan?.agents.find((a) => a.id === agentId)?.title ?? this.rows.get(agentId)?.title ?? agentId;
    }

    /** An agent by the name the person reads. */
    nameOf(agentId: string): string | Msg {
        const planned = this.plan?.agents.find((a) => a.id === agentId);
        return agentName(planned ?? this.rows.get(agentId) ?? { kind: 'build', title: agentId });
    }

    private keepRequest(r: TeamRequest): void {
        const key = `${r.from}|${r.claim ?? ''}|${r.need}`;
        if (this.asked.has(key)) return;
        this.asked.add(key);
        this.requests.push(r);
    }

    // ── What the chat sees ───────────────────────────────────────────────

    addRow(id: string, kind: AgentKind, title: string, plan: { screens?: string[]; after?: string[]; tier?: string | null } = {}): AgentRow {
        const row: AgentRow = { id, kind, title, state: 'waiting', activity: null, steps: 0, parts: 0, error: null, screens: plan.screens ?? [], after: plan.after ?? [], tier: plan.tier ?? null, tierMissing: null };
        this.rows.set(id, row);
        return row;
    }

    emit(row: AgentRow, patch: Partial<AgentRow> = {}, activityStep?: { name: string; ok: boolean }): void {
        Object.assign(row, patch);
        this.input.send('team_agent', { ...row, ...(activityStep ? { activityStep } : {}) });
    }

    snapshot(result: TeamSummary | null = null): TeamSnapshot {
        return {
            modelUsage: this.budget.measurements(),
            runId: this.runId, plan: this.plan?.summary ?? null, agents: [...this.rows.values()].map((r) => ({ ...r })), checks: this.checks, result,
            awaiting: this.awaiting?.planId ?? null, agentTierMissing: this.tierMissing(),
        };
    }

    /** Where the events of one agent loop go: its row, the run's budget, and (the coordinator's) the chat. `saved`: the names of the tests it saves. */
    sendOf(row: AgentRow, opts: { toChat: boolean; staged: boolean; modelId?: string; saved?: Set<string> }): Send {
        const loopKey = `${row.id}#${this.loops += 1}`;
        const modelId = opts.modelId ?? this.input.model.modelId;
        return (event, data) => {
            if (event === 'model_queue') return this.emit(row, { waitingForModel: data.waiting === true });
            if (event === 'usage') {
                this.noteUsage(loopKey, data, modelId, row);
                // Only expose the team's aggregate estimate, never internal per-loop prices.
                if (opts.toChat) {
                    const { estimatedCost: _cost, ...publicUsage } = data;
                    this.input.send('usage', publicUsage);
                }
                return;
            }
            if (event === 'review_questions' && opts.toChat) this.questionsOut = true;
            if (event === 'tool_call') this.noteStep(row, data, opts.saved);
            // A draft an agent saved itself (the data model's) is a saved state of the app, like a landing: the editor shows it whole.
            if (event === 'draft' && !opts.staged) this.input.send(event, { ...data, landed: row.id });
            else if (event === 'data_model' || (opts.toChat && (STEP_EVENTS.has(event) || event === 'tool_call'))) this.input.send(event, data);
        };
    }

    /** A step of an agent: on its row, with what it left waiting for the owner and the test it saved. */
    private noteStep(row: AgentRow, data: Obj, saved?: Set<string>): void {
        if (typeof data.result === 'string' && data.result.includes('"waitsForOwner"')) this.waitsForOwner += 1;
        if (saved && data.ok !== false && TEST_SAVES.has(String(data.name))) saved.add(savedTestName(data.arguments));
        // Share the verb and outcome for translation, never the specialist's
        // arguments or results. The legacy label still works on older clients.
        const step = typeof data.name === 'string' && /^app_[a-z0-9_]{1,90}$/.test(data.name)
            ? { name: data.name, ok: data.ok !== false } : undefined;
        this.emit(row, { steps: row.steps + 1, activity: typeof data.label === 'string' ? data.label : row.activity }, step);
    }

    private noteUsage(loopKey: string, data: Obj, modelId: string, row: AgentRow): void {
        this.budget.note(loopKey, {
            inputTokens: Number(data.inputTokens) || 0, outputTokens: Number(data.outputTokens) || 0,
            modelUsage: data.modelUsage as AgentRow['modelUsage'],
            // A custom price resolver takes precedence over the catalogue.
            estimatedCost: this.input.deps.costOf ? undefined : data.estimatedCost as number | undefined,
        }, modelId, row.id);
        const used = this.budget.used();
        row.modelUsage = this.budget.measurements(row.id);
        this.input.send('team_usage', {
            tokens: used.tokens, costCents: used.costCents, modelUsage: this.budget.measurements(),
            agentId: row.id, agentUsage: row.modelUsage,
        });
        if (this.stoppedBy || !this.budget.over()) return;
        // The ceiling of the run is reached: no agent starts another round, and the rounds in flight end here too.
        this.stoppedBy = 'budget';
        this.input.abort.abort();
    }

    /** The app as it is stored now, in a draft that saves as the person does. */
    async personDraft(): Promise<AgentDraft | null> {
        return (await openDraft(this.host, { id: COORDINATOR, kind: 'coordinator', staged: false }))?.draft ?? null;
    }

    /** The coordinator's turn ended with its plan (or its questions) waiting for the person: its usage counts, nothing of it is saved. */
    closeWaiting(row: AgentRow, result: LoopResult): void {
        logLoopUsage(this, row, result);
        this.emit(row, { state: result.end === 'stopped' ? 'stopped' : 'done', activity: null });
    }

    // ── The agents ───────────────────────────────────────────────────────

    /** The names of the plan's screens by id, for the words of a note. */
    planDef(): Obj {
        return { screens: (this.plan?.agents ?? []).flatMap((a) => a.screens.map((s) => ({ id: s.id, name: s.name }))) };
    }

    async runPlanned(agent: PlannedAgent): Promise<boolean> {
        const row = this.rowOf(agent.id) as AgentRow;
        const plan = this.plan as TeamPlan;
        // An agent with several pieces of work shows the one it is at, and stays at work until its last.
        this.emit(row, { state: 'working', kind: agent.kind, title: agent.title, error: null });
        const more = plan.agents.slice(plan.agents.indexOf(agent) + 1).some((a) => (a.worker ?? a.id) === row.id);
        return plannedWork(this, agent, row, { message: `Build your part of the app: ${agent.title}.`, more });
    }

    /** The agents that never started because the coordinator did not get as far as handing out the parts. */
    dropWaiting(): void {
        for (const row of this.rows.values()) if (row.state === 'waiting') this.emit(row, { state: this.stoppedBy ? 'stopped' : 'skipped' });
    }

    async runAgents(): Promise<void> {
        const plan = this.plan as TeamPlan;
        await runInOrder(plan.agents, {
            parallel: this.input.limits.parallel,
            run: (agent) => this.runPlanned(agent),
            stopped: () => this.isStopped(),
            skipped: (agent, because) => {
                const row = this.rowOf(agent.id) as AgentRow;
                // Earlier work of the same agent failed or was stopped: its row says so already.
                if (row.state === 'failed' || row.state === 'stopped') return;
                // In a stopped run nothing waits for anything any more: what did not start was stopped.
                this.emit(row, because === null || this.isStopped() ? { state: 'stopped' } : { state: 'skipped', error: msg('why_waits', { agent: this.nameOf(because) }) });
            },
        });
    }
}

/**
 * Run a team build to its end. The lease of the app and the stream are the caller's.
 *
 * Three kinds of request: one that plans and ends with the plan waiting (`approval`, and the
 * coordinator planned), one that starts an approved plan (`startPlan`), and one that does both at
 * once (no approval), as well as the coordinator's own small change, which needs no plan.
 */
export async function runTeamBuild(input: TeamRunInput): Promise<TeamRunResult> {
    const run = new TeamRun(input);
    const start = await run.personDraft();
    if (!start) throw new Error('The app no longer exists.');
    run.ownership.start(start.def);
    run.codeBefore = new Set(codeNames(start.def));
    input.send('team_started', {
        runId: run.runId, agentTierMissing: input.agentTierMissing ?? null,
        limits: { parallel: input.limits.parallel, maxAgents: input.limits.maxAgents, fixRounds: input.limits.fixRounds },
    });

    // The coordinator: a small change itself, the plan, or what belongs to the whole app once the plan starts.
    const row = run.addRow(COORDINATOR, 'coordinator', 'Coordinator');
    run.emit(row, { state: 'working' });
    const coordinator = await runAgentLoop(run.host, {
        id: COORDINATOR, kind: 'coordinator', staged: true, history: input.priorSnapshot, message: input.request,
        editorContext: coordinatorEditorContext(input),
        notes: coordinatorNotes(input),
        send: run.sendOf(row, { toChat: true, staged: true }),
        plan: (args, draft) => acceptPlan(run, args, draft),
        prepare: (draft) => beginApprovedPlan(run, draft),
        ...questionCard(input),
        moreNotes: async (ctx) => {
            run.designNotes = input.deps.designNotes ? await input.deps.designNotes(ctx) : [];
            return run.designNotes;
        },
    });
    const failed = coordinator.end === 'failed' ? coordinator.error : null;
    const questions = Array.isArray(coordinator.turn.reviewQuestions) ? coordinator.turn.reviewQuestions as unknown[] : null;
    if ((run.awaiting && run.plan) || questions) {
        // The plan, or the questions before it, wait for the person: nothing of this request is written to the app.
        run.closeWaiting(row, coordinator);
        const waitingPlan = run.awaiting && run.plan ? { ...run.awaiting, plan: run.plan } : null;
        return { coordinator, snapshot: run.snapshot(null), summary: null, finalized: false, failed, finalDraft: start, changed: false, waitingPlan, questions };
    }
    const settled = await settle(run, row, coordinator);
    if (settled && run.plan && !run.isStopped()) {
        const now = await run.personDraft();
        if (now) {
            handOver(run, now.def);
            await run.runAgents();
        }
    }
    run.dropWaiting();
    return closeRun(run, coordinator, failed);
}

/** A plan start uses the saved approval and cannot take fresh editor instructions. */
function coordinatorEditorContext(input: TeamRunInput): TeamRunInput['editorContext'] {
    return input.startPlan ? null : input.editorContext ?? null;
}

/** The end of a run that built: the checks of the whole app, the save, and the summary for the person. */
async function closeRun(run: TeamRun, coordinator: LoopResult, failed: Msg | null): Promise<TeamRunResult> {
    const built = run.changed && !failed;
    if (built) await integrate(run);
    const closing = built ? await finalize(run, coordinator.proseParts) : { finalized: false, draft: await run.personDraft() };
    if (closing.draft) noteGaps(run, closing.draft.def);
    const summary = run.plan || run.changed ? summarize(run, closing.finalized) : null;
    if (summary) {
        await say(run, summary, coordinator.proseParts);
        run.input.send('team_summary', { ...summary });
    }
    return { coordinator, snapshot: run.snapshot(summary), summary, finalized: closing.finalized, failed, finalDraft: closing.draft, changed: run.changed, waitingPlan: null, questions: null };
}

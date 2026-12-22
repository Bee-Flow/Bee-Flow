import { readModelUsage, type ModelUsage } from './contextUsage';
import type { BuilderStreamData } from '../builderStream';
import type { AppBuilderEventCtx } from './types';

// A team run in the App Studio assistant: several agents build one app at the same time under a
// coordinator (server: usecases/ai/appStudioBuilder/team/teamRun.mts). The run rides on the
// assistant message it belongs to (`teamRun`): the stream's `team_*` events build it up while the
// run works, and the saved conversation hands it back after a reload.

export type TeamAgentState = 'waiting' | 'working' | 'saving' | 'done' | 'failed' | 'stopped' | 'skipped';
type TeamAgentKind = 'coordinator' | 'data' | 'code' | 'build' | 'tests';

/** One agent of the run, as its row shows it. */
export interface TeamAgentRow {
    modelUsage?: ModelUsage;
    id: string;
    kind: TeamAgentKind;
    title: string;
    state: TeamAgentState;
    /** What it is doing now: the label of its last step. */
    activity: string | null;
    waitingForModel?: boolean;
    /** Live only. Never copy a tool's arguments, results or provider data. */
    activityStep?: { name: string; ok: boolean };
    steps: number;
    /** The parts of the app its work changed. */
    parts: number;
    /** Why it did not finish. */
    error: TeamMsg | null;
    /** The screens the plan gave it. */
    screens: string[];
    /** The agents it waits for, by id. */
    after: string[];
    /** The model tier it works on (fast, thinking, pro), as the coordinator picked it; null when not known. */
    tier: string | null;
    /** The tier picked for it that cannot be used here: it works on the person's tier. */
    tierMissing: string | null;
}

export interface TeamCheck {
    id: 'validation' | 'planned_screens' | 'dry_run' | 'code_build' | 'tests';
    status: 'ok' | 'failed' | 'skipped';
    count: number;
    reason?: 'owner' | 'none' | 'error';
}

/**
 * A sentence of the run by its key, with what goes into it: the server never writes these in
 * English itself. A value may be such a sentence too (the reason inside "did not finish").
 */
export interface TeamMsg {
    key: string;
    vars?: Record<string, string | number | TeamMsg>;
}

/** Something the run left for the person. */
type TeamLeftItem = TeamMsg;

interface TeamResult {
    agents: number;
    finished: number;
    failed: number;
    stopped: 'person' | 'budget' | null;
    rounds: number;
    waitsForOwner: number;
    left: TeamLeftItem[];
    tokens: number;
    finalized: boolean;
}

export interface TeamRunView {
    modelUsage?: ModelUsage;
    runId: string | null;
    /** The coordinator's plan in one or two sentences. */
    plan: string | null;
    agents: TeamAgentRow[];
    checks: TeamCheck[];
    tokens: number;
    /** The summary, once the run has ended. */
    result: TeamResult | null;
    /** The id the plan waits under for the person's start; null for a plan that runs or ran. */
    awaiting: string | null;
    /** The tier set for the agents when it cannot be used here: they work on the person's tier. */
    agentTierMissing: string | null;
}

type Obj = Record<string, unknown>;

const STATES: readonly string[] = ['waiting', 'working', 'saving', 'done', 'failed', 'stopped', 'skipped'];
const KINDS: readonly string[] = ['coordinator', 'data', 'code', 'build', 'tests'];
const CHECK_IDS: readonly string[] = ['validation', 'planned_screens', 'dry_run', 'code_build', 'tests'];
const CHECK_STATUSES: readonly string[] = ['ok', 'failed', 'skipped'];

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

const emptyRun = (): TeamRunView => ({ runId: null, plan: null, agents: [], checks: [], tokens: 0, result: null, awaiting: null, agentTierMissing: null });

/** `value` when it is one of `allowed`, else `fallback`. */
function oneOf<T extends string>(value: unknown, allowed: readonly string[], fallback: T): T {
    return allowed.includes(text(value)) ? text(value) as T : fallback;
}

/** The names an event carries, else the ones the row had (the plan gives them once; later events leave them out). */
const namesOr = (raw: unknown, before: string[] | undefined): string[] => (Array.isArray(raw) ? names(raw) : before ?? []);

function isAppToolName(name: unknown): name is string {
    if (typeof name !== 'string' || name.length < 5 || name.length > 94 || !name.startsWith('app_')) return false;
    const allowed = 'abcdefghijklmnopqrstuvwxyz0123456789_';
    for (let i = 4; i < name.length; i++) {
        if (!allowed.includes(name[i])) return false;
    }
    return true;
}

function readActivity(step: unknown, waiting: unknown): Pick<TeamAgentRow, 'activityStep' | 'waitingForModel'> {
    if (waiting === true) return { waitingForModel: true };
    if (!isObj(step) || typeof step.ok !== 'boolean' || !isAppToolName(step.name)) return {};
    return { activityStep: { name: step.name, ok: step.ok } };
}

/** The tier fields of a row event; a field the event leaves out keeps what the row had. */
function readTiers(raw: Record<string, unknown>, before?: TeamAgentRow): Pick<TeamAgentRow, 'tier' | 'tierMissing'> {
    const field = (name: 'tier' | 'tierMissing'): string | null => (name in raw ? text(raw[name]) || null : before ? before[name] : null);
    return { tier: field('tier'), tierMissing: field('tierMissing') };
}

function readAgent(raw: unknown, before?: TeamAgentRow): TeamAgentRow | null {
    if (!isObj(raw) || !text(raw.id)) return null;
    return {
        id: text(raw.id),
        modelUsage: readModelUsage(raw.modelUsage) ?? before?.modelUsage,
        kind: oneOf<TeamAgentKind>(raw.kind, KINDS, before?.kind ?? 'build'),
        state: oneOf<TeamAgentState>(raw.state, STATES, before?.state ?? 'waiting'),
        title: text(raw.title) || before?.title || text(raw.id),
        activity: text(raw.activity) || null,
        ...readActivity(raw.activityStep, raw.waitingForModel),
        steps: count(raw.steps),
        parts: count(raw.parts),
        error: readMsg(raw.error),
        screens: namesOr(raw.screens, before?.screens),
        after: namesOr(raw.after, before?.after),
        ...readTiers(raw, before),
    };
}

function readChecks(raw: unknown): TeamCheck[] {
    const list = Array.isArray(raw) ? raw.filter(isObj) : [];
    return list.filter((c) => CHECK_IDS.includes(text(c.id)) && CHECK_STATUSES.includes(text(c.status))).map((c) => ({
        id: text(c.id) as TeamCheck['id'], status: text(c.status) as TeamCheck['status'], count: count(c.count),
        ...(['owner', 'none', 'error'].includes(text(c.reason)) ? { reason: text(c.reason) as TeamCheck['reason'] } : {}),
    }));
}

/** A sentence by key as the server sent it; anything that is not one is null. Nested two deep at most. */
function readMsg(raw: unknown, depth = 0): TeamMsg | null {
    if (!isObj(raw) || !text(raw.key)) return null;
    const vars: NonNullable<TeamMsg['vars']> = {};
    for (const [name, value] of Object.entries(isObj(raw.vars) ? raw.vars : {})) {
        if (typeof value === 'string' || typeof value === 'number') vars[name] = value;
        else {
            const inner = depth < 2 ? readMsg(value, depth + 1) : null;
            if (inner) vars[name] = inner;
        }
    }
    return { key: text(raw.key), vars };
}

function readLeft(raw: unknown): TeamLeftItem[] {
    return (Array.isArray(raw) ? raw : []).map((item) => readMsg(item)).filter((item): item is TeamMsg => item !== null);
}

function readResult(raw: unknown): TeamResult | null {
    if (!isObj(raw)) return null;
    const stopped = raw.stopped === 'person' || raw.stopped === 'budget' ? raw.stopped : null;
    return {
        agents: count(raw.agents), finished: count(raw.finished), failed: count(raw.failed), stopped,
        rounds: count(raw.rounds), waitsForOwner: count(raw.waitsForOwner), left: readLeft(raw.left), tokens: count(raw.tokens), finalized: raw.finalized === true,
    };
}

/** The rows with one agent added or brought up to date; the order is the order they were first seen. */
function withAgent(agents: TeamAgentRow[], raw: unknown): TeamAgentRow[] {
    const id = isObj(raw) ? text(raw.id) : '';
    const at = agents.findIndex((a) => a.id === id);
    const next = readAgent(raw, at >= 0 ? agents[at] : undefined);
    if (!next) return agents;
    if (at < 0) return [...agents, next];
    const copy = [...agents];
    copy[at] = next;
    return copy;
}

type Reducer = (run: TeamRunView, d: Obj) => TeamRunView;

function withPlan(run: TeamRunView, d: Obj): TeamRunView {
    let agents = run.agents;
    for (const a of Array.isArray(d.agents) ? d.agents : []) agents = withAgent(agents, { state: 'waiting', ...(isObj(a) ? a : {}) });
    return { ...run, plan: text(d.summary) || run.plan, agents, awaiting: d.awaiting === true ? text(d.planId) || null : null };
}

function withSummary(run: TeamRunView, d: Obj): TeamRunView {
    const result = readResult(d);
    if (!result) return run;
    const checks = readChecks(d.checks);
    return { ...run, result, checks: checks.length ? checks : run.checks, tokens: result.tokens || run.tokens };
}

function withUsage(run: TeamRunView, d: Obj): TeamRunView {
    const agentUsage = readModelUsage(d.agentUsage);
    const agents = agentUsage
        ? run.agents.map(row => row.id === d.agentId ? { ...row, modelUsage: agentUsage } : row)
        : run.agents;
    return { ...run, agents, tokens: count(d.tokens) || run.tokens, modelUsage: readModelUsage(d.modelUsage) ?? run.modelUsage };
}

const REDUCERS: Readonly<Record<string, Reducer>> = {
    team_started: (run, d) => ({ ...run, runId: text(d.runId) || run.runId, agentTierMissing: text(d.agentTierMissing) || null }),
    team_plan: withPlan,
    team_agent: (run, d) => ({ ...run, agents: withAgent(run.agents, d) }),
    team_usage: withUsage,
    team_checks: (run, d) => ({ ...run, checks: readChecks(d.checks) }),
    team_summary: withSummary,
};

/** The `team_*` events of the stream. */
export const TEAM_EVENTS: readonly string[] = Object.keys(REDUCERS);

/** The run after one `team_*` event of the stream. Pure: an unknown event leaves the run as it is. */
export function reduceTeamRun(run: TeamRunView | null | undefined, event: string, data: unknown): TeamRunView {
    const now = run ?? emptyRun();
    return Object.hasOwn(REDUCERS, event) ? REDUCERS[event](now, isObj(data) ? data : {}) : now;
}

/** A run as the saved conversation kept it (a reload): null when it is not one. */
export function restoreTeamRun(raw: unknown): TeamRunView | null {
    if (!isObj(raw) || !Array.isArray(raw.agents)) return null;
    let agents: TeamAgentRow[] = [];
    for (const a of raw.agents) agents = withAgent(agents, a);
    if (!agents.length) return null;
    const result = readResult(raw.result);
    return {
        runId: text(raw.runId) || null, plan: text(raw.plan) || null, agents, checks: readChecks(raw.checks), tokens: result?.tokens ?? 0, result,
        modelUsage: readModelUsage(raw.modelUsage),
        awaiting: text(raw.awaiting) || null, agentTierMissing: text(raw.agentTierMissing) || null,
    };
}

/** Whether a run is still at work: it has no summary yet, and its plan does not wait for a start. */
export const teamRunActive = (run: TeamRunView | null | undefined): boolean => !!run && !run.result && !run.awaiting;

/** The id of the plan a saved session keeps waiting for the person's start, or null. */
export function waitingPlanId(raw: unknown): string | null {
    return isObj(raw) && text(raw.planId) ? text(raw.planId) : null;
}

type Handler = (ctx: AppBuilderEventCtx, data: BuilderStreamData) => void;

const onTeamEvent = (event: string): Handler => (ctx, data) => {
    ctx.patchAssistant((m) => ({ ...m, teamRun: reduceTeamRun(m.teamRun as TeamRunView | undefined, event, data) }));
    // The first sign of a run ends the waiting card, as the first word of an answer does.
    if (event === 'team_started') ctx.markFirstEvent();
};

/** The stream's `team_*` events, each written onto the assistant message of the turn. */
export const TEAM_EVENT_HANDLERS: Record<string, Handler> = Object.fromEntries(TEAM_EVENTS.map((event) => [event, onTeamEvent(event)]));

/**
 * The coordinator's plan of a team run: the parts the app is built in, who builds each, in which
 * order, and the contract every agent reads.
 *
 * The coordinator's model writes the plan with ONE call of `app_plan_team`. `readTeamPlan` checks
 * it against the app as it is and the limits of the run, and answers the agents of the run or the
 * sentences that say what to change (the model then sends the plan again). Nothing here builds:
 * the run (./teamRun.mts) makes the planned screens and hands each agent its parts.
 *
 *   data    ONE agent for the data model. It finishes before any other agent starts.
 *   code    ONE agent for the code components: an app has one build of its code, so two agents
 *           cannot write it at once.
 *   build   one agent per part: a group of screens with the actions those screens use.
 *   tests   ONE agent that writes and runs the tests, after everything it tests has landed.
 *
 * Pure: no database, no I/O.
 */

import { AGENT_TIERS, agentTierKey } from '../../../../appStudio/teamBuildPolicy.mts';
import type { AgentTier } from '../../../../appStudio/teamBuildPolicy.mts';

export const PLAN_TOOL_NAME = 'app_plan_team';

export type AgentKind = 'coordinator' | 'data' | 'code' | 'build' | 'tests';

export interface PlannedScreen {
    name: string;
    purpose: string;
    /** An existing screen this part changes; absent for a screen the run makes. */
    existingId?: string;
    /** The id of the screen once the run made it (or `existingId`). */
    id?: string;
}

export interface PlannedAgent {
    id: string;
    kind: Exclude<AgentKind, 'coordinator'>;
    title: string;
    brief: string;
    screens: PlannedScreen[];
    /** The agents that must have landed before this one starts. */
    after: string[];
    /**
     * The agent that does this work, when the ceiling on agents left it none of its own: the id of
     * the planned work whose agent it shares. That agent does its pieces of work one after the other.
     */
    worker?: string;
    /** A build part that places a code component of the code part on its screens. */
    usesCode?: boolean;
    /** The model tier the coordinator picked for this work. */
    tier?: AgentTier;
}

export interface TeamPlan {
    summary: string;
    contract: string;
    agents: PlannedAgent[];
    /** What the plan asked for and this run leaves out: the keys of the sentences that say why. */
    leftOut: string[];
}

export interface PlanContext {
    /** The ids of the screens the app has now. */
    screenIds: readonly string[];
    /** Agents the run may hand a part to; 0 = no limit. */
    maxAgents: number;
    /** A builder's run (not the owner's): code and tests are the owner's. */
    builderRun: boolean;
    /** Code components are on for this app. */
    codeOn: boolean;
}

export type PlanOutcome = { plan: TeamPlan } | { errors: string[] };

type Obj = Record<string, unknown>;

const MAX_TEXT = 2000;
const MAX_BRIEF = 4000;
const MAX_SCREENS_PER_PART = 12;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The tier of work the plan names none for, or one this run does not know: most building needs thinking. */
const DEFAULT_TIER: AgentTier = 'thinking';
const tierOf = (v: unknown): AgentTier => agentTierKey(v) ?? DEFAULT_TIER;
/** The stronger of two tiers: work folded together gets the tier its hardest piece asked for. */
const stronger = (a: AgentTier | undefined, b: AgentTier | undefined): AgentTier => (AGENT_TIERS.indexOf(a ?? DEFAULT_TIER) >= AGENT_TIERS.indexOf(b ?? DEFAULT_TIER) ? a ?? DEFAULT_TIER : b ?? DEFAULT_TIER);

const TIER_PROPERTY = {
    type: 'string',
    enum: [...AGENT_TIERS],
    description: 'The model this agent works on: "fast" for light, well-described work (sample rows, small edits), "thinking" for most building, "pro" (deep thinking) only for hard work such as complex code or a tricky data model.',
} as const;

export const PLAN_TOOL = {
    type: 'function',
    function: {
        name: PLAN_TOOL_NAME,
        description: 'Split a larger build over several agents that work at the same time. Call it ONCE, before anything is built, and only when the request is more than a small change you can make yourself. '
            + 'Every part must be buildable on its own: a group of screens that belong together, with the actions those screens use. Two parts never share a screen. '
            + 'The data model is one part of its own (data) and is finished before the other agents start, so describe every table and field the screens need in data.brief. '
            + 'Write in `contract` what every agent must agree on: the names of tables and fields the screens use, how screens are named and linked, the tone of labels. Agents see only their own brief and the contract.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['summary', 'parts'],
            properties: {
                summary: { type: 'string', description: 'One or two sentences for the person: what will be built and by how many agents.' },
                contract: { type: 'string', description: 'What every agent agrees on: table and field names, naming of screens and actions, shared conventions. Plain text.' },
                data: {
                    type: 'object',
                    additionalProperties: false,
                    description: 'The data model part. Leave it out when the tables the app has are enough.',
                    properties: { brief: { type: 'string', description: 'Every table with its fields and relations, and the sample rows to add.' }, tier: TIER_PROPERTY },
                    required: ['brief', 'tier'],
                },
                code: {
                    type: 'object',
                    additionalProperties: false,
                    description: 'The code components part. Only when a screen needs a component the catalog does not have.',
                    properties: { brief: { type: 'string', description: 'Each code component by name, with its settings and what it shows.' }, tier: TIER_PROPERTY },
                    required: ['brief', 'tier'],
                },
                parts: {
                    type: 'array',
                    description: 'The parts built at the same time, one agent each.',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['id', 'title', 'brief', 'screens', 'tier'],
                        properties: {
                            id: { type: 'string', description: 'A short lower-case name of the part, unique in this plan (orders, planning).' },
                            title: { type: 'string', description: 'What the agent builds, in a few words, for the person.' },
                            brief: { type: 'string', description: 'What to build: per screen what it shows and what people do there, with the tables and fields it uses.' },
                            screens: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    required: ['name'],
                                    properties: {
                                        name: { type: 'string' },
                                        purpose: { type: 'string', description: 'One sentence.' },
                                        existingId: { type: 'string', description: 'The id of an existing screen this part changes. Leave out for a new screen.' },
                                    },
                                },
                            },
                            after: { type: 'array', items: { type: 'string' }, description: 'Ids of parts that must be finished first (rare: a part that needs what another one makes).' },
                            usesCode: { type: 'boolean', description: 'True when this part places a code component of the code part.' },
                            tier: TIER_PROPERTY,
                        },
                    },
                },
                tests: {
                    type: 'object',
                    additionalProperties: false,
                    description: 'The tests part: written and run after the other parts are finished.',
                    properties: { brief: { type: 'string', description: 'Which actions to test and what must hold.' }, tier: TIER_PROPERTY },
                    required: ['brief', 'tier'],
                },
            },
        },
    },
} as const;

const slug = (v: unknown): string => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

function readScreens(raw: unknown, where: string, ctx: PlanContext, taken: Set<string>, errors: string[]): PlannedScreen[] {
    const out: PlannedScreen[] = [];
    for (const s of (Array.isArray(raw) ? raw : []).filter(isObj).slice(0, MAX_SCREENS_PER_PART)) {
        const name = text(s.name, 80);
        if (!name) { errors.push(`${where}: a screen has no name.`); continue; }
        const existingId = text(s.existingId, 120);
        if (existingId && !ctx.screenIds.includes(existingId)) { errors.push(`${where}: the app has no screen ${existingId}. Leave existingId out for a new screen.`); continue; }
        const key = existingId ? `id:${existingId}` : `name:${name.toLowerCase()}`;
        if (taken.has(key)) { errors.push(`${where}: the screen "${name}" is in two parts. A screen belongs to one part.`); continue; }
        taken.add(key);
        out.push({ name, purpose: text(s.purpose, 300), ...(existingId ? { existingId, id: existingId } : {}) });
    }
    return out;
}

function readParts(raw: unknown, ctx: PlanContext, errors: string[]): Array<PlannedAgent & { usesCode: boolean; rawAfter: string[] }> {
    const parts: Array<PlannedAgent & { usesCode: boolean; rawAfter: string[] }> = [];
    const takenScreens = new Set<string>();
    const ids = new Set<string>();
    for (const [i, p] of (Array.isArray(raw) ? raw : []).filter(isObj).entries()) {
        const partId = slug(p.id) || `part_${i + 1}`;
        const where = `parts[${i}] (${partId})`;
        if (ids.has(partId)) { errors.push(`${where}: this id is used twice.`); continue; }
        ids.add(partId);
        const brief = text(p.brief, MAX_BRIEF);
        if (!brief) errors.push(`${where}: brief is empty. Say what the agent builds.`);
        const screens = readScreens(p.screens, where, ctx, takenScreens, errors);
        if (!screens.length) { errors.push(`${where}: a part needs at least one screen. Put work without a screen in the part whose screen uses it.`); continue; }
        parts.push({
            id: `build_${partId}`, kind: 'build', title: text(p.title, 80) || screens.map((s) => s.name).join(', '), brief, screens, after: [], tier: tierOf(p.tier),
            usesCode: p.usesCode === true, rawAfter: (Array.isArray(p.after) ? p.after : []).map(slug).filter(Boolean).map((id) => `build_${id}`),
        });
    }
    return parts;
}

/** Fold the parts past the limit into the last one that fits, so no asked screen is dropped. */
function withinLimit<T extends PlannedAgent>(parts: T[], room: number): T[] {
    if (room <= 0 || parts.length <= room) return parts;
    const kept = parts.slice(0, room);
    const last = kept[kept.length - 1];
    for (const extra of parts.slice(room)) {
        last.screens.push(...extra.screens);
        last.brief = `${last.brief}\n\n${extra.title}: ${extra.brief}`.slice(0, MAX_BRIEF * 2);
        last.title = `${last.title}, ${extra.title}`.slice(0, 120);
        if (extra.usesCode) last.usesCode = true;
        last.tier = stronger(last.tier, extra.tier);
    }
    return kept;
}

const single = (kind: 'data' | 'code' | 'tests', title: string, raw: unknown): PlannedAgent | null => {
    const brief = isObj(raw) ? text(raw.brief, MAX_BRIEF) : '';
    return brief ? { id: kind, kind, title, brief, screens: [], after: [], tier: tierOf(isObj(raw) ? raw.tier : null) } : null;
};

/** The single agents of the plan (data, code, tests), with what a builder's run or a switch leaves out. */
function readSingles(a: Obj, ctx: PlanContext, leftOut: string[]): { data: PlannedAgent | null; code: PlannedAgent | null; tests: PlannedAgent | null } {
    const data = single('data', 'Data model', a.data);
    let code = single('code', 'Code components', a.code);
    let tests = single('tests', 'Tests', a.tests);
    if (code && !ctx.codeOn) { code = null; leftOut.push('studio_team.left_code_off'); }
    if (code && ctx.builderRun) { code = null; leftOut.push('studio_team.left_code_owner'); }
    if (tests && ctx.builderRun) { tests = null; leftOut.push('studio_team.left_tests_owner'); }
    return { data, code, tests };
}

type ReadPart = PlannedAgent & { usesCode: boolean; rawAfter: string[] };

/** The agents in the order they may start: data, code, the parts (each after what it waits for), tests last. */
function orderAgents(singles: ReturnType<typeof readSingles>, parts: ReadPart[]): PlannedAgent[] {
    const { data, code, tests } = singles;
    const known = new Set(parts.map((p) => p.id));
    const agents: PlannedAgent[] = [];
    if (data) agents.push(data);
    if (code) agents.push({ ...code, after: data ? ['data'] : [] });
    for (const p of parts) {
        const after = [...(data ? ['data'] : []), ...(code && p.usesCode ? ['code'] : []), ...p.rawAfter.filter((id) => known.has(id) && id !== p.id)];
        agents.push({ id: p.id, kind: 'build', title: p.title, brief: p.brief, screens: p.screens, after: [...new Set(after)], tier: p.tier ?? DEFAULT_TIER, ...(code && p.usesCode ? { usesCode: true } : {}) });
    }
    if (tests) agents.push({ ...tests, after: agents.map((x) => x.id) });
    return agents;
}

/** The work in an order in which each piece comes after what it waits for (the plan has no circle). */
function startOrder(agents: readonly PlannedAgent[]): PlannedAgent[] {
    const ids = new Set(agents.map((a) => a.id));
    const placed = new Set<string>();
    const out: PlannedAgent[] = [];
    for (;;) {
        const next = agents.find((a) => !placed.has(a.id) && a.after.every((d) => !ids.has(d) || placed.has(d)));
        if (!next) return out;
        placed.add(next.id);
        out.push(next);
    }
}

/**
 * Hold the plan to the ceiling on agents. The parts were folded already (`withinLimit`); when the
 * plan still asks for more agents than the run may have (a data model, code, the parts and tests
 * are four kinds of work), the first pieces of work in the order they may start are ONE agent's,
 * done one after the other: down to a single agent that does everything.
 */
export function underCeiling(agents: PlannedAgent[], maxAgents: number): PlannedAgent[] {
    const over = maxAgents > 0 ? agents.length - maxAgents : 0;
    if (over <= 0) return agents;
    const chain = startOrder(agents).slice(0, over + 1);
    for (const [i, a] of chain.entries()) {
        a.worker = chain[0].id;
        if (i > 0 && !a.after.includes(chain[i - 1].id)) a.after.push(chain[i - 1].id);
    }
    return agents;
}

/** How many agents a plan needs: one per piece of work that has an agent of its own. */
export function agentCount(agents: readonly PlannedAgent[]): number {
    return new Set(agents.map((a) => a.worker ?? a.id)).size;
}

/**
 * The plan the model wrote, checked: the agents of the run in the order they may start, or the
 * sentences that say what to change. A build part waits for the data part, for the code part when
 * it uses code, and for the parts it names in `after`; the tests part waits for everything.
 */
export function readTeamPlan(args: unknown, ctx: PlanContext): PlanOutcome {
    const a = isObj(args) ? args : {};
    const errors: string[] = [];
    const leftOut: string[] = [];
    const summary = text(a.summary, 600);
    if (!summary) errors.push('summary is empty: say in one or two sentences what will be built.');
    const singles = readSingles(a, ctx, leftOut);
    const fixed = [singles.data, singles.code, singles.tests].filter((x) => x !== null).length;
    const parts = readParts(a.parts, ctx, errors);
    if (!parts.length && !fixed) errors.push('The plan has no part. Give at least one part with a screen, or make a small change yourself without a plan.');
    if (errors.length) return { errors };
    const agents = orderAgents(singles, withinLimit(parts, ctx.maxAgents > 0 ? Math.max(1, ctx.maxAgents - fixed) : 0));
    const cyclic = cycleIn(agents);
    if (cyclic) return { errors: [`The parts wait for each other in a circle (${cyclic.join(' -> ')}). Remove an "after" so one of them can start.`] };
    return { plan: { summary, contract: text(a.contract, MAX_TEXT), agents: underCeiling(agents, ctx.maxAgents), leftOut } };
}

/** A circle in the "after" lists, as the ids along it; null when the agents can be ordered. */
export function cycleIn(agents: readonly PlannedAgent[]): string[] | null {
    const byId = new Map(agents.map((a) => [a.id, a]));
    const state = new Map<string, 'open' | 'done'>();
    const walk = (id: string, path: string[]): string[] | null => {
        if (state.get(id) === 'done') return null;
        if (state.get(id) === 'open') return [...path.slice(path.indexOf(id)), id];
        state.set(id, 'open');
        for (const dep of byId.get(id)?.after ?? []) {
            const found = byId.has(dep) ? walk(dep, [...path, id]) : null;
            if (found) return found;
        }
        state.set(id, 'done');
        return null;
    };
    for (const a of agents) {
        const found = walk(a.id, []);
        if (found) return found;
    }
    return null;
}

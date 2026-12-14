/**
 * The server's check on every tool call of an agent in a team run: is this tool the agent's, does
 * it hold the part the call writes, and did the call touch only its own parts.
 *
 *   const gate = makeAgentGate(host, { id, kind });
 *   ctx.beforeCall = gate.beforeCall;    // before the builder's own gates: the team's tools and refusals
 *   ctx.applyCall = gate.applyCall;      // around the builder's dispatcher: the change is checked, or undone
 *
 * A prompt asks an agent to stay in its part; this is what holds it there. A call that writes a
 * part of another agent leaves the agent's draft exactly as it was before the call, and its
 * result names the owner. The refusal is kept for the coordinator as a request.
 *
 * A tool that writes beside the draft (a code file) is checked BEFORE it runs: turning a block on
 * a screen into a code component writes a file and changes that screen, so it needs the screen,
 * and the refusal comes before the file is written.
 *
 * The data model agent's tools are not checked by the parts they touched: a renamed field is
 * followed through every screen and action by the save of the data model itself. That is why the
 * data model agent works alone, in the first round and in every round of fixes (./runClosing.mts).
 *
 * In a run a builder of the app started, the reads pass the builder's view (./actorView.mts).
 */

import { createRequire } from 'node:module';
import { checkChange, ownershipRefusal } from './ownership.mts';
import type { Claim, Ownership, OwnershipRefusal } from './ownership.mts';
import { ABOUT_CLAIMS, ASK_COORDINATOR, claimNeeded, onMenu, writesDefinition } from './agentTools.mts';
import { PLAN_TOOL_NAME } from './teamPlan.mts';
import type { AgentKind } from './teamPlan.mts';
import { REPLAY_STATE_KEYS, replayState, unsavedOps } from '../../../../appStudio/builderTools/definitionRebase.mts';
import { confirmationPrompt } from '../heldChanges.mts';
import { claimOfNode } from './checks.mts';
import type { ActorView } from './actorView.mts';
import { isBuilderTurn, ownerOnlyRefusal, RECIPE_TOOLS } from '../../../../appStudio/builderTools/builderTurnRights.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type AgentDraft = Obj & { def: Obj };
export type ApplyCall = (name: string, args: unknown, draftWrap: unknown) => Promise<unknown>;

/** What an agent asks of the coordinator: in its own words, or a write that was refused. */
export interface TeamRequest {
    from: string;
    need: string;
    /** The part it is about, as the agent named it or as the refused write touched it. */
    part?: string;
    /** The claim of a refused write: its owner hears of it. */
    claim?: Claim;
}

/** What the run gives the gate. */
export interface GateHost {
    ownership: Ownership;
    /** Keep a request for the coordinator. */
    request: (r: TeamRequest) => void;
    /** A change only the person can confirm: it is not made in a team run and is told at the end. */
    needsPerson: (from: string, prompt: string) => void;
    /** Tools of the build loop itself this agent may call beside its menu (the question card of a work mode). */
    alsoAllowed?: ReadonlySet<string>;
    /** Why no call runs any more (the plan waits for the person's start), or null. */
    closed?: () => string | null;
    /** The coordinator's plan call; absent for every other agent. */
    plan?: (args: unknown) => Promise<Obj>;
    /** The builder's dispatcher (appStudio/builderTools applyToolCall); a test hands in its own. */
    apply?: ApplyCall;
    /** The run was started by a builder of the app: what its reads may show. Absent in an owner's run. */
    view?: ActorView;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The tool that turns a block on a screen into a code component: it writes a file and changes that screen. */
const PROMOTE_BLOCK = 'app_code_promote_block';
const PROMOTE_HINT = 'Write the component yourself (app_code_write, app_code_component) and ask the coordinator (app_ask_coordinator) to have the owner of that screen place it.';

const NOT_ON_MENU_HINT = 'This tool is not part of your work in this run. When the app needs it, call app_ask_coordinator with what is needed; otherwise go on with your own part.';

function defaultApply(): ApplyCall {
    return (nodeRequire('../../../../appStudio/builderTools') as { applyToolCall: ApplyCall }).applyToolCall;
}

/** Put the draft back as it was before a refused call: the definition, the state a call reads, and the log of unsaved calls. */
function undo(draft: AgentDraft, before: { def: Obj; state: Obj; ops: number }): void {
    draft.def = before.def;
    for (const key of REPLAY_STATE_KEYS) draft[key] = before.state[key];
    draft._unsavedOps = unsavedOps(draft).slice(0, before.ops);
}

export function makeAgentGate(host: GateHost, agent: { id: string; kind: AgentKind }) {
    const apply = host.apply ?? defaultApply();

    const refused = (refusal: OwnershipRefusal, name: string): OwnershipRefusal => {
        host.request({ from: agent.id, need: `wanted to change ${refusal.part} with ${name}`, part: refusal.part, claim: refusal.part });
        return refusal;
    };

    function askCoordinator(args: unknown): Obj {
        const a = isObj(args) ? args : {};
        const need = text(a.need, 800);
        if (!need) return { error: 'Say in `need` what the app needs and why.' };
        const part = text(a.part, 160);
        // A need for the data model, the code or the tests goes to the agent that owns it; anything else to the coordinator.
        const claim = Object.hasOwn(ABOUT_CLAIMS, text(a.about, 20)) ? ABOUT_CLAIMS[text(a.about, 20)] : null;
        host.request({ from: agent.id, need, ...(part ? { part } : {}), ...(claim ? { claim } : {}) });
        return { ok: true, recorded: true, _hints: ['The coordinator has your request and handles it after the agents are done. Do not wait for it: go on with your own part.'] };
    }

    /**
     * A call the agent holds no claim for, refused before it runs: a data, code or test tool without
     * its claim, and a call that writes outside the draft and changes a part (the part is checked
     * before anything is written).
     */
    function withoutClaim(name: string, args: unknown, draft: AgentDraft): Obj | null {
        const claim = claimNeeded(name);
        if (claim && !host.ownership.owns(agent.id, claim)) {
            return { ...refused(ownershipRefusal(host.ownership, claim, host.ownership.ownerOf(claim) ?? 'coordinator', draft.def), name) };
        }
        if (name !== PROMOTE_BLOCK) return null;
        const screen = claimOfNode(draft.def, isObj(args) ? args.nodeId : null);
        const owner = host.ownership.refusedOwner(agent.id, screen);
        return owner ? { ...refused(ownershipRefusal(host.ownership, screen, owner, draft.def), name), _fixHint: PROMOTE_HINT } : null;
    }

    /**
     * A tool that is not the agent's. What reads the owner's raw rows or writes a recipe is the owner's, so a run a
     * builder started hears the plain owner-only sentence; any other tool off the menu is "not your tool".
     */
    function offMenu(name: string): Obj | null {
        if (host.view && RECIPE_TOOLS.has(name)) return { ...ownerOnlyRefusal() };
        return onMenu(agent.kind, name) ? null : { error: `${name} is not available to you in this run.`, code: 'not_your_tool', _fixHint: NOT_ON_MENU_HINT };
    }

    /** The team's own tools, and the refusals that need no call: a tool off the menu, a part of another agent, a change only the person confirms. */
    async function beforeCall(name: string, args: unknown, draft: AgentDraft): Promise<Obj | null> {
        const closed = host.closed?.();
        if (closed) return { error: closed, code: 'plan_waits' };
        if (name === ASK_COORDINATOR && agent.kind !== 'coordinator') return askCoordinator(args);
        if (name === PLAN_TOOL_NAME && host.plan) return host.plan(args);
        if (host.alsoAllowed?.has(name)) return null;
        const off = offMenu(name);
        if (off) return off;
        const notMine = withoutClaim(name, args, draft) ?? host.view?.refusal(name, args, draft);
        if (notMine) return notMine;
        // A builder's change that needs a word waits for the owner in the save itself, as in a builder's own turn.
        const prompt = isBuilderTurn(draft) ? null : confirmationPrompt(name, args, draft);
        if (prompt) {
            host.needsPerson(agent.id, prompt);
            return { error: 'Not applied: this change needs the confirmation of the person, and a run with several agents cannot ask for it. It is reported to them at the end. Leave it and go on.', code: 'needs_person' };
        }
        return null;
    }

    /** The builder's dispatcher with the ownership check around it: a change outside the agent's parts is undone. */
    async function applyCall(name: string, args: unknown, draftWrap: unknown): Promise<unknown> {
        const draft = draftWrap as AgentDraft;
        // The data agent's tools mirror roles and renamed fields into the definition themselves; it works alone.
        if (!writesDefinition(name)) {
            // The draft of a builder's run names the builder (`actorId`): its reads take their viewer from there (readerOf).
            const read = await apply(name, args, draft);
            await host.view?.attach(draft);
            return read;
        }
        const before = { def: draft.def, state: replayState(draft) as Obj, ops: unsavedOps(draft).length };
        const result = await apply(name, args, draft);
        if (isObj(result) && result.error) return result;
        const refusal = checkChange(host.ownership, agent.id, before.def, draft.def);
        if (!refusal) return result;
        undo(draft, before);
        return { ...refused(refusal, name) };
    }

    return { beforeCall, applyCall };
}

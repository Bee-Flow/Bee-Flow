/**
 * How the work of an agent in a team run reaches the app: nothing while it builds, everything of
 * its part in ONE save when it is finished.
 *
 * While an agent builds, its changes stay in its own draft (`stagedSaves`): the builder's save
 * after each call is answered as landed and the call is kept in a log. When the agent is done,
 * `landAgent` saves the parts it changed part by part (usecases/studioApps/saveParts.mts), each
 * against the revision the agent started from, as the person who started the run. So:
 *
 *   - two agents on different parts never wait for each other and never overwrite each other:
 *     a save names only the parts the agent changed;
 *   - a part someone else changed meanwhile answers 409. The agent then takes the app as it is
 *     now, applies its own logged calls again on top (the builder's rebase,
 *     appStudio/builderTools/definitionRebase.mts) and saves that: both changes are kept. A call
 *     that no longer fits stops the landing, and nothing of the agent is written;
 *   - an agent that is stopped or fails never lands: its part stays as it was, never half built;
 *   - what only the owner of the app may change waits for the owner when a builder started the
 *     run (the save holds it, as for a builder's own change).
 */

import { createRequire } from 'node:module';
import { saveParts } from '../../../studioApps/saveParts.mts';
import type { App, BuildRole, HeldAnswer, PartDeps, PartSave } from '../../../studioApps/saveParts.mts';
import { APP_PART, isPartKey, partHash, partHashes, splitDefinition } from '../../../../appStudio/definitionParts.mts';
import { unsavedOps } from '../../../../appStudio/builderTools/definitionRebase.mts';
import type { RebaseOutcome, UnsavedOp } from '../../../../appStudio/builderTools/definitionRebase.mts';
import { currentRevision } from '../../../../stores/studioApp/partRevisions.mts';
import type { PartRevision } from '../../../../stores/studioApp/partRevisions.mts';
import { changedClaims, ownAppPart, ownershipRefusal } from './ownership.mts';
import type { Ownership } from './ownership.mts';
import type { AgentDraft } from './agentGate.mts';
import { msg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

/** The app as an agent started from it: the definition it built on and the revision of every part. */
export interface AgentBase {
    definition: Obj;
    version: number;
    revisions: Map<string, PartRevision>;
}

/** An agent whose changes wait in its draft until its part is finished. */
export interface StagedAgent {
    id: string;
    draft: AgentDraft;
    base: AgentBase;
    /** The calls that changed the draft, in order: applied again when a part changed underneath. */
    stagedOps: UnsavedOp[];
}

export interface LandIo {
    appId: string;
    role: BuildRole;
    /** The person who started the run: every save is theirs. */
    actorId: string;
    ownership: Ownership;
    deps: PartDeps;
    /** The agent's logged calls applied again on a newer definition (builderTools turnRebase). */
    replay: (draft: AgentDraft, newerDef: Obj) => Promise<RebaseOutcome>;
}

export type LandOutcome =
    | { landed: true; parts: string[]; held: HeldAnswer[]; replayed: boolean }
    | { landed: false; error: Msg };

/**
 * Why a landing stopped, as the person reads it: a sentence by key and nothing else. The detail
 * (the store's or the rebase's own English sentence) goes to the log, where an operator finds it.
 */
function notLanded(name: string, agent: StagedAgent, detail: string): LandOutcome {
    (nodeRequire('../../../../telemetry/log') as { info: (...a: unknown[]) => void }).info(`[AppStudioTeam] the work of ${agent.id} did not land (${name}): ${detail}`);
    return { landed: false, error: msg(name) };
}

const LAND_ATTEMPTS = 4;
const RETRYABLE = new Set(['part_conflict', 'app_busy']);

/** The canonical shape of a stored definition: what every builder draft starts from. */
function canonical(definition: unknown, name?: string | null): Obj {
    const { canonicalizeAppDefinition } = nodeRequire('../../../../appStudio/canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: Obj } };
    const { emptyDefinition } = nodeRequire('../../../../appStudio/componentSpecs') as { emptyDefinition: (name?: string | null) => Obj };
    const stored = definition !== null && typeof definition === 'object' && Object.keys(definition).length ? definition : emptyDefinition(name ?? 'Untitled app');
    return canonicalizeAppDefinition(stored).def;
}

/** The app as it is stored now, with the revision of every part. Null when it is gone. */
export async function readBase(deps: PartDeps, appId: string): Promise<{ app: App; base: AgentBase } | null> {
    const app = await deps.getApp(appId);
    if (!app) return null;
    const revisions = await deps.reconcile(app.id, partHashes(app.definition), isPartKey, null);
    return { app, base: { definition: canonical(app.definition, app.name), version: Number(app.definitionVersion ?? 1), revisions } };
}

/**
 * The writers of an agent that builds in its own draft: a save of the definition is answered as
 * landed and its calls are kept; the data model is not this agent's to save.
 */
export function stagedSaves(agent: Pick<StagedAgent, 'stagedOps'>) {
    return {
        saveDefinition: async (draft: unknown, def: unknown) => {
            agent.stagedOps.push(...unsavedOps(draft));
            return { ok: true, version: Number((draft as Obj).version ?? 1), definition: def };
        },
        saveModel: async (): Promise<Record<string, unknown>> => {
            throw Object.assign(new Error('the data model belongs to another agent of this run. Ask the coordinator (app_ask_coordinator).'), { status: 409 });
        },
    };
}

/** Every call of the agent that changed its draft: the ones a save already kept and the ones after it. */
function allOps(agent: StagedAgent): UnsavedOp[] {
    return [...agent.stagedOps, ...unsavedOps(agent.draft)];
}

/** The parts the agent changed since it started, each against the revision it started from. */
export function stagedParts(base: AgentBase, wanted: unknown): PartSave[] {
    const was = splitDefinition(base.definition);
    const now = splitDefinition(wanted);
    const out: PartSave[] = [];
    for (const part of new Set([...was.keys(), ...now.keys()])) {
        if (was.has(part) === now.has(part) && partHash(was.get(part)) === partHash(now.get(part))) continue;
        // The schema version alone is no change of the app's settings: the save works it out for the whole definition.
        if (part === APP_PART && partHash(ownAppPart(was.get(part))) === partHash(ownAppPart(now.get(part)))) continue;
        out.push({ part, baseRevision: currentRevision(base.revisions, part), content: now.has(part) ? now.get(part) : null });
    }
    return out;
}

/** The first part of the agent's work that is not its own; null when all of it is. */
function foreignPart(io: LandIo, agent: StagedAgent): string | null {
    for (const claim of changedClaims(agent.base.definition, agent.draft.def)) {
        const owner = io.ownership.refusedOwner(agent.id, claim);
        if (owner) return ownershipRefusal(io.ownership, claim, owner, agent.base.definition).error;
    }
    return null;
}

/** The app changed under the agent: take it as it is now and apply the agent's calls again on top. */
async function rebase(io: LandIo, agent: StagedAgent): Promise<string | null> {
    const fresh = await readBase(io.deps, io.appId);
    if (!fresh) return 'the app no longer exists';
    const ops = allOps(agent);
    agent.stagedOps = ops;
    agent.draft._unsavedOps = ops;
    const outcome = await io.replay(agent.draft, structuredClone(fresh.base.definition));
    agent.draft._unsavedOps = [];
    if ('error' in outcome) return outcome.error;
    agent.base = fresh.base;
    agent.draft.def = outcome.def;
    agent.draft.version = fresh.base.version;
    return null;
}

/**
 * Save the finished work of an agent. A part that changed underneath (409) is taken as it is now
 * and the agent's calls are applied again on top, a bounded number of times; a change the owner
 * must confirm waits for the owner (`held`).
 */
export async function landAgent(io: LandIo, agent: StagedAgent): Promise<LandOutcome> {
    let replayed = false;
    for (let attempt = 0; attempt < LAND_ATTEMPTS; attempt += 1) {
        const foreign = foreignPart(io, agent);
        if (foreign) return notLanded('why_not_own_part', agent, foreign);
        const saves = stagedParts(agent.base, agent.draft.def);
        if (!saves.length) return { landed: true, parts: [], held: [], replayed };
        const out = await saveParts(io.deps, { id: io.appId, userId: io.actorId }, io.role, io.actorId, saves);
        if (out.status === 200) {
            return { landed: true, parts: saves.map((s) => s.part), held: Array.isArray(out.body.held) ? out.body.held as HeldAnswer[] : [], replayed };
        }
        if (!(out.status === 409 && RETRYABLE.has(String(out.body.code)))) return notLanded('why_not_stored', agent, String(out.body.error ?? ''));
        const stopped = await rebase(io, agent);
        if (stopped) return notLanded('why_changed_meanwhile', agent, stopped);
        replayed = true;
    }
    return { landed: false, error: msg('why_busy') };
}

/**
 * App Studio Builder: everything a team run needs BEFORE its stream opens (./teamStream.mts), and
 * everything that can refuse it. A refusal here is plain JSON with a status the client can branch on:
 *
 *   404 team_build_off     team builds are disabled (the installation, or the app's organisation)
 *   402 subscription_limit the person's allowance is spent
 *   404                    not an app this person builds
 *   400 invalid_request    neither a message nor a plan to start
 *   409 team_plan_gone     the plan to start no longer waits (it was started, replaced or dropped)
 *   409 team_plan_stale    the app changed since the plan was made, so the plan no longer fits it
 *   409 team_run_active    another team run is building this app right now
 *
 * A start names a plan by its id only. The plan that runs is the one this server kept in the
 * person's saved builder session (usecases/ai/appStudioBuilder/team/planApproval.mts); the
 * request's schema takes no plan.
 *
 * The agents' model: the tier the coordinator picked for each agent in its plan, or the one
 * STUDIO_APP_TEAM_AGENT_TIER forces on every agent, resolved the way the builder resolves any tier
 * (the person's own tier map and rights). A tier that has no model here, or that the person may
 * not use, is not used: the agent then works on the person's tier, and the run's card says so.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { teamAgentTierRule, teamBuildOnFor, teamBuildSwitch, teamPlanWaits } from '../../../appStudio/teamBuildPolicy.mts';
import type { AgentTierRule } from '../../../appStudio/teamBuildPolicy.mts';
import type { TeamWorkMode } from '../../../appStudio/teamBuildPolicy.mts';
import { keptPlan, planBasis } from '../../../usecases/ai/appStudioBuilder/team/planApproval.mts';
import type { KeptTeamPlan } from '../../../usecases/ai/appStudioBuilder/team/planApproval.mts';
import type { RunModel } from '../../../usecases/ai/appStudioBuilder/team/agentLoop.mts';
import type { TeamRunLease } from '../../../stores/studioApp/teamRunLease.mts';

const nodeRequire = createRequire(import.meta.url);
const { sessionUser } = nodeRequire('../../../core/http/sessionUser') as { sessionUser: (req: Request) => { id: string } };
const { sanitizeEditorContext } = nodeRequire('../../../usecases/ai/appStudioBuilder/turnNotes') as {
    sanitizeEditorContext: (raw: Record<string, unknown> | null | undefined) => Obj | null;
};

type Obj = Record<string, unknown>;
export type Draft = Obj & { def: Obj; appId: string; userId: string; orgId?: string | null; builderSessionId: string; buildRole?: string };
export type SessionReq = Request & { session?: { user?: { organizationId?: string | null } } };
export type TeamRequestBody = { message?: string; appId: string; builderSessionId?: string | null; modelTier?: string; workMode?: TeamWorkMode; context?: unknown; start?: { planId: string } };

export const MESSAGE_TEXT = 'message is what you ask the assistant to build, in at most 20000 characters.';

type Picked = { error?: string; status?: number; code?: string; resolvedTier: string; modelId: string; tier: Obj; cfg: Obj & { providerType?: string; url?: string } };

/** The turn's own set-up, read at request time: a test swaps the model's side on these modules. */
export function builderModules() {
    return {
        setup: nodeRequire('./turnSetup') as {
            loadDraftWrap: (req: Request, o: { userId: string; requestedAppId: string; clientSession?: string | null }) => Promise<{ notFound?: boolean; draftWrap?: Draft; priorSnapshot?: Obj | null }>;
            loadTurnDataModel: (draft: Obj, ownerId: string) => Promise<void>;
            attachCrossTurnState: (draft: Obj, opts: { priorSnapshot?: unknown; message?: string | null }) => void;
        },
        loop: nodeRequire('./buildLoop') as { runBuildLoop: (turn: Obj, ctx: Obj) => Promise<void> },
        models: nodeRequire('../../../usecases/ai/appStudioBuilder/modelSelection') as { resolveBuilderModel: (o: Obj) => Promise<Picked> },
        providers: nodeRequire('../../../core/providers') as { getAdapter: (type: unknown, url: unknown) => unknown },
        closing: nodeRequire('../../../usecases/ai/appStudioBuilder/turnClosing') as { persistTurnSnapshot: (turn: Obj, opts: Obj) => Promise<void> },
        versions: nodeRequire('../../../usecases/ai/appStudioBuilder/turnEndVersion') as {
            turnStartState: (def: unknown) => { startJson: string; startedBlank: boolean };
            writeTurnEndVersion: (turn: Obj, opts: Obj) => Promise<string | null>;
        },
        store: nodeRequire('../../../stores/studioAppStore') as {
            getStudioApp: (appId: string) => Promise<{ definition?: unknown } | null>;
            createVersionSnapshot: (appId: string, userId: string, def: unknown, summary: string) => Promise<string | null>;
            getBuilderSession: (appId: string, userId: string) => Promise<Obj | null>;
            getBuilderSessionOf: (appId: string, userId: string) => Promise<Obj | null>;
            setBuilderSession: (appId: string, userId: string, snapshot: Obj, opts?: Obj) => Promise<unknown>;
            setBuilderSessionOf: (appId: string, userId: string, snapshot: Obj, opts?: Obj) => Promise<unknown>;
        },
        data: nodeRequire('../../../stores/studioAppDataStore') as { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> },
        history: nodeRequire('../../../usecases/ai/appStudioBuilder/turnLoop') as { keptHistory: (messages: unknown) => unknown[] },
    };
}

export type Modules = ReturnType<typeof builderModules>;

/** What a run needs before its stream opens. */
export interface Ready {
    m: Modules;
    userId: string;
    draftWrap: Draft;
    priorSnapshot: Obj | null;
    orgId: string | null;
    /** The person's model: the coordinator's. */
    model: RunModel;
    /** The agents' model when a tier is named for them and can be used; null: the person's. */
    agentModel: RunModel | null;
    /** The tier named for the agents that could not be used here. */
    agentTierMissing: string | null;
    /** Who decides each agent's tier, and the model of a tier the coordinator picked (null: not usable here). */
    agentTiers: { rule: AgentTierRule; resolve(tier: string): Promise<RunModel | null> };
    runId: string;
    /** What the person asked: this request's message, or the request of the plan that starts. */
    request: string;
    /** What the saved conversation keeps as the person's line of this turn. */
    said: string;
    /** Whitelisted editor selection for the coordinator only; null for a plan start. */
    editorContext: Obj | null;
    approval: boolean;
    /** The coordinator's questions before a plan, in the work modes that ask first; null otherwise. */
    ask: { mode: 'describe' | 'plan'; prior: unknown; closed: boolean } | null;
    /** The plan of this person that waits for a start (a new plan replaces it). */
    waitingPlan: KeptTeamPlan | null;
    /** The plan this request starts. */
    startPlan: KeptTeamPlan | null;
}

/** The limit of the person's allowance, as the assistant's own turn checks it. */
async function allowance(req: Request, userId: string): Promise<{ orgId: string | null; error: unknown }> {
    const { checkSubscriptionLimits } = nodeRequire('../../../core/entitlements/limits') as { checkSubscriptionLimits: (orgId: string | null, kind: string, userId: string) => Promise<unknown> };
    const { resolveUserOrgIds } = nodeRequire('../../../auth') as { resolveUserOrgIds: (req: Request) => Promise<Set<string> | null> };
    const orgIds = await resolveUserOrgIds(req);
    const orgId = orgIds && orgIds.size > 0 ? Array.from(orgIds)[0] : null;
    return { orgId, error: await checkSubscriptionLimits(orgId, 'chat', userId) };
}

/** The app as the person builds it (its owner, or a builder of it) with their saved conversation; null for anyone else. */
async function loadApp(req: Request, m: Modules, userId: string, body: TeamRequestBody): Promise<Pick<Ready, 'draftWrap' | 'priorSnapshot' | 'orgId'> | null> {
    const loaded = await m.setup.loadDraftWrap(req, { userId, requestedAppId: body.appId, clientSession: body.builderSessionId ?? null });
    if (loaded.notFound || !loaded.draftWrap) return null;
    const draftWrap = loaded.draftWrap;
    return { draftWrap, priorSnapshot: loaded.priorSnapshot ?? null, orgId: typeof draftWrap.orgId === 'string' ? draftWrap.orgId : null };
}

/** What a plan is made on, read from the app as it is stored now (planApproval.mts planBasis). */
export async function appBasis(m: Modules, draftWrap: Draft): Promise<string> {
    const app = await m.store.getStudioApp(draftWrap.appId);
    const meta = await m.data.getDataModel(draftWrap.appId, draftWrap.userId);
    return planBasis(app?.definition, meta?.model);
}

type Refusal = { status: number; body: Obj };

/** The plan a start names, as this server kept it; or why it cannot start. */
async function planToStart(m: Modules, draftWrap: Draft, waiting: KeptTeamPlan | null, planId: string): Promise<KeptTeamPlan | Refusal> {
    if (!waiting || waiting.planId !== planId) return { status: 409, body: { error: 'This plan no longer waits for a start. Ask for a new plan.', code: 'team_plan_gone' } };
    if (waiting.basis !== await appBasis(m, draftWrap)) {
        return { status: 409, body: { error: 'The app changed since this plan was made (its screens or its tables), so the plan no longer fits it. Ask for a new plan.', code: 'team_plan_stale' } };
    }
    return waiting;
}

const runModel = (m: Modules, picked: Picked): RunModel => ({
    adapter: m.providers.getAdapter(picked.cfg.providerType, picked.cfg.url), cfg: picked.cfg, modelId: picked.modelId, tier: picked.tier, resolvedTier: picked.resolvedTier,
});

/**
 * The model of a tier for the agents, resolved as the builder resolves a tier; null when the
 * person may not use it or it has no model of its own here.
 */
async function tierModel(m: Modules, tiersFor: Obj, tier: string): Promise<RunModel | null> {
    const picked = await m.models.resolveBuilderModel({ ...tiersFor, continueToken: null, priorSnapshot: null, modelTier: tier }).catch(() => null);
    // A built-in tier without a model resolves to the installation's default model: that is not this tier.
    if (!picked || picked.error || typeof picked.tier?.modelId !== 'string' || !picked.tier.modelId) return null;
    return runModel(m, picked);
}

/**
 * The model the agents work on. Unless the operator names a tier for every agent, the coordinator
 * picks one per agent in its plan, resolved when that agent starts (`agentTiers`). A tier the
 * operator names is resolved now; one that cannot be used here is not used.
 */
async function agentModelFor(m: Modules, person: Picked, tiersFor: Obj): Promise<Pick<Ready, 'agentModel' | 'agentTierMissing' | 'agentTiers'>> {
    const rule = teamAgentTierRule();
    const agentTiers = { rule, resolve: (tier: string) => tierModel(m, tiersFor, tier) };
    if (rule.kind !== 'tier' || rule.tier === person.resolvedTier) return { agentModel: null, agentTierMissing: null, agentTiers };
    const model = await tierModel(m, tiersFor, rule.tier);
    return { agentModel: model, agentTierMissing: model ? null : rule.tier, agentTiers };
}

/** The plans of this request: the one that waits, and the one it starts. */
async function plansOf(m: Modules, draftWrap: Draft, priorSnapshot: Obj | null, body: TeamRequestBody): Promise<{ waitingPlan: KeptTeamPlan | null; startPlan: KeptTeamPlan | null } | Refusal> {
    const waitingPlan = keptPlan(priorSnapshot?.teamPlan);
    if (!body.start) {
        if (!body.message) return { status: 400, body: { error: MESSAGE_TEXT, code: 'invalid_request', details: [{ path: 'body.message', message: MESSAGE_TEXT }] } };
        return { waitingPlan, startPlan: null };
    }
    const startPlan = await planToStart(m, draftWrap, waitingPlan, body.start.planId);
    return 'status' in startPlan ? startPlan : { waitingPlan: null, startPlan };
}

/**
 * The coordinator's questions before a plan, in the work modes that ask first: what it asked last
 * turn, and whether its one round is spent (the saved session's `questionsMeta`, as for the
 * assistant's own turn).
 */
function askOf(workMode: TeamWorkMode | undefined, priorSnapshot: Obj | null): Ready['ask'] {
    if (workMode !== 'describe' && workMode !== 'plan') return null;
    return { mode: workMode, prior: priorSnapshot?.reviewQuestions ?? null, closed: !!priorSnapshot?.questionsMeta };
}

/** Use the assistant turn's existing whitelist, while excluding Data mode so its menu cannot replace the team menu. */
function teamEditorContext(raw: unknown): Obj | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const checked = sanitizeEditorContext(raw as Record<string, unknown>);
    if (!checked) return null;
    const { dataView: _dataView, ...selection } = checked;
    return Object.keys(selection).length ? selection : null;
}

function editorContextForPlan(startPlan: Ready['startPlan'], raw: unknown): Obj | null {
    return startPlan ? null : teamEditorContext(raw);
}

/** The models of a run: the person's own for the coordinator, and the agents' (or the refusal of the person's tier). */
async function modelsOf(m: Modules, tiersFor: Obj, body: TeamRequestBody, priorSnapshot: Obj | null): Promise<Pick<Ready, 'model' | 'agentModel' | 'agentTierMissing' | 'agentTiers'> | Refusal> {
    const picked = await m.models.resolveBuilderModel({ ...tiersFor, continueToken: null, priorSnapshot, modelTier: body.modelTier ?? 'auto' });
    if (picked.error) return { status: picked.status || 400, body: { error: picked.error, code: picked.code } };
    return { model: runModel(m, picked), ...(await agentModelFor(m, picked, tiersFor)) };
}

/**
 * Everything that can refuse a run, before the stream opens: the answer is plain JSON with its
 * status, and null comes back. The last step takes the app's lease; the caller gives it back.
 */
export async function prepareRun(req: SessionReq, res: Response, lease: TeamRunLease): Promise<Ready | null> {
    const refuse = ({ status, body }: Refusal): null => { res.status(status).json(body); return null; };
    // Off on the installation the address does not exist. Off for this app's organisation, it is said in a sentence the client has words for.
    if (!teamBuildSwitch.installationOn()) return refuse({ status: 404, body: { error: 'Not found', code: 'team_build_off' } });
    const off: Refusal = { status: 404, body: { error: 'Building with a team is turned off for this app.', code: 'team_build_off' } };
    const userId = sessionUser(req).id;
    const personOrg = req.session?.user?.organizationId ?? null;
    const body = req.body as TeamRequestBody;
    const m = builderModules();
    const allowed = await allowance(req, userId);
    if (allowed.error) return refuse({ status: 402, body: { error: allowed.error, code: 'subscription_limit' } });
    const app = await loadApp(req, m, userId, body);
    if (!app) return refuse({ status: 404, body: { error: 'App not found' } });
    const { draftWrap, priorSnapshot, orgId } = app;
    // The same rule as the saved session's answer (./sessionSnapshot.js): what is offered there is not refused here.
    if (!(await teamBuildOnFor(orgId, personOrg))) return refuse(off);
    const plans = await plansOf(m, draftWrap, priorSnapshot, body);
    if ('status' in plans) return refuse(plans);
    const models = await modelsOf(m, { userOrgForTiers: personOrg || allowed.orgId || null, userId, session: req.session }, body, priorSnapshot);
    if ('status' in models) return refuse(models);
    const runId = `team_${randomUUID()}`;
    if (!(await lease.acquire(draftWrap.appId, runId))) {
        return refuse({ status: 409, body: { error: 'Several agents are already building this app. Wait until that run has ended, or stop it.', code: 'team_run_active' } });
    }
    return {
        m, userId, draftWrap, priorSnapshot, orgId, ...models, runId, ...plans,
        request: plans.startPlan ? plans.startPlan.request : String(body.message),
        said: plans.startPlan ? 'Start the plan.' : String(body.message),
        // A start executes a previously approved plan; it never takes fresh editor instructions.
        editorContext: editorContextForPlan(plans.startPlan, body.context),
        approval: teamPlanWaits(body.workMode),
        ask: askOf(body.workMode, priorSnapshot),
    };
}

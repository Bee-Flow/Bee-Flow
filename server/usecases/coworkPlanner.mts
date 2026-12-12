/**
 * The Cowork planner: from the brief of an item to a PLAN its owner can look at, try and approve
 * (routes/coworkPlanRoutes.js, which checked the item is the caller's).
 *
 * A model drafts the plan with the automation builder's own tools (the flowlet agent's loop,
 * automation/flowletAgent.js, on the root graph instead of one sub-flow), so the result is an automation: validated
 * like one and stored like one, as the item's own (`cowork_schedule_id`, stores/automationStore/personFacing.mts). It
 * is Cowork's, not among the owner's automations, and it goes when the item goes. The item then names it as its plan. Nothing is approved here, and nothing runs: making a plan reads no data and
 * calls no app. The model sees the brief, the names of the owner's connected apps and their inputs, and the reports
 * about its own draft.
 *
 * What keeps the result a plan:
 *   - the menu (./coworkPlannerPrompt.mts) offers only the step types Cowork runs, and a call outside it is refused
 *     before it is carried out;
 *   - after every change the draft is checked twice, by the builder's validation and by Cowork's own rules
 *     (core/cowork/plan/planChecks.mts), and both reports go back to the model to fix;
 *   - whatever the model ends on, the plan card shows the findings of those same rules, and a plan with a finding
 *     cannot be approved, tried or run;
 *   - a draft without findings is TRIED before its owner sees it (./coworkPlannerTry.mts): once in test mode, what
 *     went wrong back to the model as facts, at most three try-outs. The plan arrives with how its try-out went, and
 *     it is approved from its card only once a try-out of exactly that plan passed;
 *   - a draft that was not tried because its wiring is wrong is fixed by Cowork itself when the fix reaches exactly
 *     what the draft reaches (./coworkPlanWiringRepair.mts), and tried once; it still waits for its owner's approval.
 *
 * An item that already has a plan is left alone: its owner takes the plan off first. A draft that came out empty is
 * not stored.
 */

import { createRequire } from 'node:module';
import { asStartedBy } from '../core/cowork/startKinds.mts';
import { selectedApps, toolsOfCatalog } from './coworkCatalog.mts';
import { hintsOf, type RoutineSignals } from '../core/cowork/routineSignals.mts';
import { briefForPlanner } from '../core/cowork/taskSetup.mts';
import type { TaskSetup } from '../stores/coworkSetup.mts';
import type { AttachOptions } from '../stores/coworkPlans.mts';
import { briefHashOf } from '../core/cowork/plan/planBrief.mts';
import { untriedRecord } from './coworkPlanTryOut.mts';
import type { Definition, PlanFinding } from '../core/cowork/plan/planTypes.mts';
import { checkPlan } from '../core/cowork/plan/planChecks.mts';
import { draftFindings, refFindings } from './coworkPlanRefs.mts';
import { tryAndRepair, type TriedPlan, type TryProgress, type TryRoundDeps } from './coworkPlannerTry.mts';
import type { PlanTryRecord } from '../stores/coworkPlanTries.mts';
import type { SourceRow } from '../core/cowork/plan/planSource.mts';
import { toolLookups } from '../core/cowork/plan/planLookups.mts';
import { planViewOf } from '../core/cowork/plan/planView.mts';
import { plannerChat } from './coworkPlannerChat.mts';
import { licenceFindings, mayAskByLicence, type MayAsk } from '../core/cowork/plan/planLicence.mts';
import { plannerRefusal, plannerSystemPrompt, plannerTools } from './coworkPlannerPrompt.mts';
import { builderPort, draftWithin, newDraft, type DraftWrap, type LoopDeps, type LoopResult, type Message } from './coworkDraftLoop.mts';
import type { Repaired } from './coworkPlanWiringRepair.mts';

const nodeRequire = createRequire(import.meta.url);

const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../telemetry/log.js') as { info: (msg: string) => void };

/** The real builder and the draft the planner works on live in ./coworkDraftLoop.mts. */
export { builderPort, type BuilderPort, type DraftWrap } from './coworkDraftLoop.mts';

/** Rounds of model and tools before the planner stops with what it has. */
export const MAX_PLANNER_ROUNDS = 8;
/** The whole making of a plan, in ms. */
export const PLANNER_MAX_MS = 180_000;

interface Item { modelTier?: string | null; id: string; userId: string; title?: string | null; prompt?: string | null; triggerKind?: string | null; planAutomationId?: string | null; monthlyBudget?: number | null; enabledApps?: string[] | null; setup?: Pick<TaskSetup, 'sendsTo'> | null }

export interface PlannerDeps extends LoopDeps {
    store: { attachPlanAutomation: (scheduleId: string, automationId: string, opts?: AttachOptions) => Promise<boolean> };
    ownerRefusal: (owner: { userId: string; organizationId?: string | null }) => Promise<'inactive' | 'not_entitled' | null>;
    /** The model the planner thinks with, or null when the workspace has none. */
    resolveModel: (who: { modelTier?: string | null; userOrgId: string | null; userId: string }) => Promise<string | null>;
    /** The owner's licence covers a step that waits for a decision (core/cowork/plan/planLicence.mts). */
    mayAsk: MayAsk;
    /** The try-out of every draft (./coworkPlannerTry.mts); without it the draft is not tried. */
    tries?: Pick<TryRoundDeps, 'tryOut' | 'getAutomation' | 'spendLeft'> & { recordTry: (scheduleId: string, record: PlanTryRecord, jobId?: string | null) => Promise<void> };
    /**
     * Cowork's own fix of the wiring of a draft it could not try because of it (./coworkPlanWiringRepair.mts): fixed,
     * stored, tried. Without it a miswired draft stays as the model left it.
     */
    repairWiring?: (item: Item) => Promise<Repaired | null>;
}

/** The real wiring of the planner (the amend mode, ./coworkPlanAmend.mts, thinks the same way). */
export function plannerDeps(): PlannerDeps {
    const flowlet = () => nodeRequire('../automation/flowletAgent.js') as { resolveLayerAgentModel: PlannerDeps['resolveModel'] };
    return {
        store: nodeRequire('../stores/coworkStore.js') as PlannerDeps['store'],
        ownerRefusal: (owner) => (nodeRequire('../core/automationRunner/ownerGate.mts') as { ownerRefusal: PlannerDeps['ownerRefusal'] }).ownerRefusal(owner),
        // The model a sub-agent of the builder thinks with: the thinking tier, else the fast one.
        resolveModel: async (who) => {
            const tier = who.modelTier;
            if (!tier || tier === 'auto') return flowlet().resolveLayerAgentModel(who);
            const { getPermittedTierKeys } = nodeRequire('../core/entitlements/userTiers.js');
            const allowed = await getPermittedTierKeys({ userId: who.userId, taskType: 'automation' });
            if (!allowed.has(tier)) return null;
            const { getUserTierMap } = nodeRequire('../core/llm/modelResolver.js');
            return (await getUserTierMap(who))[tier]?.modelId ?? null;
        },
        tiersFor: (who) => (nodeRequire('../core/llm/modelResolver.js') as { getUserTierMap: PlannerDeps['tiersFor'] }).getUserTierMap(who),
        chat: (modelId, messages, options) => plannerChat(modelId, messages, options),
        logUsage: (call) => (nodeRequire('../core/llm/surfaceUsage.js') as { logSurfaceUsage: (c: unknown) => void }).logSurfaceUsage(call),
        builder: builderPort(),
        lookups: toolLookups(),
        mayAsk: mayAskByLicence,
        now: () => Date.now(),
        maxMs: PLANNER_MAX_MS,
        tries: {
            tryOut: (input) => (nodeRequire('./coworkPlanTryOut.mts') as typeof import('./coworkPlanTryOut.mts')).tryDefinition(input),
            getAutomation: (id) => (nodeRequire('../stores/automationStore') as { getAutomation: (id: string) => Promise<SourceRow | null> }).getAutomation(id),
            spendLeft: (item) => (nodeRequire('../core/cowork/spendGate.mts') as typeof import('../core/cowork/spendGate.mts')).assertSpendLeft(item),
            recordTry: (id, record, jobId) => (nodeRequire('./coworkPlanTryOut.mts') as typeof import('./coworkPlanTryOut.mts')).planTries().setPlanTry(id, record, { jobId }),
        },
        repairWiring: (item) => (nodeRequire('./coworkPlanWiringRepair.mts') as typeof import('./coworkPlanWiringRepair.mts')).repairQuietly(item),
    };
}

/** What the page is told while a plan is being made: the drafting, then the try-outs and their repairs. */
export type PlannerProgress = TryProgress;

export interface MakeInput {
    replaceId?: string;
    item: Item;
    /** Result of this request's server-side preflight, when checked before opening the stream. */
    prepared?: { brief: string; modelId: string };
    /** The caller's session: which apps they have connected is read through it. */
    session?: unknown;
    userOrgId?: string | null;
    signal?: AbortSignal | null;
    onProgress?: (progress: PlannerProgress) => void;
    /** What the item's past runs did (usecases/coworkRoutine.mts): "make it routine". */
    hints?: RoutineSignals | null;
    /** The making this is (./coworkPlanJob.mts): one that was stopped or taken over changes the item no more. */
    jobId?: string | null;
    /** The steps are stored and named as the item's plan. */
    onAttached?: (automationId: string) => void;
    /** The automation run of a try-out, as soon as it exists. */
    onTryId?: (tryId: string) => void;
}

export interface MadePlan {
    automationId: string;
    /**
     * What the model said the plan does, and what of the brief it leaves out: shown to the owner before they approve,
     * so only a short plain sentence is kept (no markup, no ids); null when its answer was not one.
     */
    summary: string | null;
    /** Why the plan may not run as it is; empty for a plan that can be tried and approved. */
    findings: PlanFinding[];
    rounds: number;
    /** How its try-outs went; absent when the planner does not try (a test's planner). */
    tried?: TriedPlan;
}

const REFUSAL_TEXT = Object.freeze({
    inactive: 'This account can no longer run a plan.',
    not_entitled: 'A plan runs on the automation engine, and your organisation does not have automations.',
});

/**
 * Check the original brief before the stream opens. Add the owner's app choices and recipients only after
 * resolving current access, since an app selected on confirmation may have been disconnected since.
 */
function briefOf(item: Item, replaceId?: string): string {
    if (replaceId && item.planAutomationId !== replaceId) throw new HttpError(409, 'cowork_plan_refused', 'The plan changed. Open the task again.');
    if (item.planAutomationId && !replaceId) throw new HttpError(409, 'cowork_plan_refused', 'This item already has a plan. Take it off to make a new one.');
    const brief = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    if (!brief) throw new HttpError(422, 'cowork_plan_refused', 'Write what this work should do first: a plan is made from that.');
    return brief;
}

/**
 * May a plan be made for this item now? Answers the brief and the model it would be made with; throws the reason when
 * not. The route asks this before it opens its stream, so a refusal is an ordinary answer with its status.
 */
export async function readyToPlan({ item, userOrgId = null, replaceId }: Pick<MakeInput, 'item' | 'userOrgId' | 'replaceId'>, deps: PlannerDeps = plannerDeps()): Promise<{ brief: string; modelId: string }> {
    const brief = briefOf(item, replaceId);
    const refusal = await deps.ownerRefusal({ userId: item.userId, organizationId: userOrgId });
    if (refusal) throw new HttpError(403, 'cowork_plan_refused', REFUSAL_TEXT[refusal]);
    const modelId = await deps.resolveModel({ userOrgId, userId: item.userId, modelTier: item.modelTier });
    if (!modelId) throw new HttpError(409, 'cowork_planner_no_model', 'No AI model is configured for this workspace, so a plan cannot be made yet.');
    return { brief, modelId };
}

/** Store the draft as the item's own automation and name it as the item's plan; answers the automation's id. */
async function storeAsPlan(item: Item, draft: DraftWrap, deps: PlannerDeps, { replaceId, jobId = null }: Pick<MakeInput, 'replaceId' | 'jobId'>): Promise<string> {
    const stored = await deps.builder.persistDraft(draft, { finalize: true });
    const automationId = stored?.id ?? draft.automationId;
    if (!automationId || stored?.error) throw new Error(`the planner could not store its draft: ${stored?.error ?? 'no automation id'}`);
    // Only onto an item that still has no plan: a second making at the same time does not replace the first.
    // Named together with what it was made from and that its test is still to come: cut off here, it cannot be approved.
    const made: AttachOptions = { briefHash: briefHashOf(item), jobId, ...(deps.tries ? { tryRecord: { ...untriedRecord(automationId, draft.def, [], { required: true, rounds: 0 }), status: 'running' } } : {}) };
    if (!(await deps.store.attachPlanAutomation(item.id, automationId, replaceId ? { ...made, replaceId } : { ...made, onlyIfNone: true }))) {
        throw new HttpError(409, 'cowork_plan_refused', 'This item got a plan while this one was being made. Open the task again.');
    }
    return automationId;
}

/** What the try-outs need, each record kept only while this making is the item's running one. */
const triesOf = (deps: PlannerDeps, tries: NonNullable<PlannerDeps['tries']>, jobId: string | null): TryRoundDeps => ({
    ...deps, ...tries, recordTry: (id, record) => tries.recordTry(id, record, jobId),
});

/** Make the plan of an item from its brief, store it as the item's own automation, and name it as the item's plan. */
export async function makePlan(input: MakeInput, deps: PlannerDeps = plannerDeps()): Promise<MadePlan> {
    const { item } = input;
    const userOrgId = input.userOrgId ?? null;
    const { brief, modelId } = input.prepared ?? await readyToPlan({ item, userOrgId, replaceId: input.replaceId }, deps);

    const owner = { userId: item.userId, organizationId: userOrgId };
    const [catalog, approvals] = await Promise.all([
        deps.builder.catalogFor(item.userId, input.session ?? null, item.enabledApps),
        deps.mayAsk(owner),
    ]);
    const draft = await newDraft({
        userId: item.userId, userOrgId, catalog,
        // Its own prefix, so a plan Cowork drafted is recognisable next to the builder's `bs_` sessions.
        sessionId: `cw_${item.id}_${deps.now().toString(36)}`, itemId: item.id,
        title: item.title || 'Cowork plan', description: 'Drafted by Cowork from the brief of this item.',
    }, deps);
    // What Cowork would not run, the licence included: what is returned and what stops a try-out. The model is also told
    // the advice (a read that no step uses).
    const blockingOf = async (def: Definition) => [...checkPlan(asStartedBy(def, item), deps.lookups), ...refFindings(def, deps.lookups), ...await licenceFindings(def, owner, async () => approvals)];
    const findingsOf = async (def: Definition) => [...checkPlan(asStartedBy(def, item), deps.lookups), ...draftFindings(def, deps.lookups), ...await licenceFindings(def, owner, async () => approvals)];
    const system = plannerSystemPrompt({
        title: draft.title, approvals, startsOnMail: item.triggerKind === 'app_event',
        brief: briefForPlanner(brief, { ...item, enabledApps: selectedApps(catalog, item.enabledApps) }),
        hints: input.hints ? hintsOf(input.hints, toolsOfCatalog(catalog)) : null,
        catalog: deps.builder.renderCatalog(catalog),
        datatables: deps.builder.renderDatatables(catalog.datatables),
    });
    const menu = { tools: plannerTools(deps.builder.toolSchemas), refusal: plannerRefusal };
    const ask = 'Make the plan for this work.';
    const messages: Message[] = [{ role: 'system', content: system }, { role: 'user', content: ask }];
    const spec = { draft, preferredTier: item.modelTier, modelId, system, ask, menu, findingsOf, onProgress: input.onProgress, messages };
    const loop: LoopResult = await draftWithin(
        { ...spec, maxRounds: MAX_PLANNER_ROUNDS },
        input.signal, { code: 'cowork_planner_timeout', message: 'Making the plan took too long. Try again, or write a shorter brief.' }, deps,
    );

    const steps = planViewOf(draft.def, deps.lookups).steps;
    if (steps.length === 0) {
        throw emptyPlanError(item.id, loop.summary);
    }
    input.onProgress?.({ phase: 'saving' });
    const automationId = await storeAsPlan(item, draft, deps, input);
    input.onAttached?.(automationId);
    log.info(`[CoworkPlanner] ${item.id}: drafted ${steps.length} step(s) in ${loop.rounds} round(s) as automation ${automationId}`);
    const tried = deps.tries ? await tryAndRepair({ item, draft, automationId, loop: spec, blockingOf, signal: input.signal, onProgress: input.onProgress, onTryId: input.onTryId }, triesOf(deps, deps.tries, input.jobId ?? null)) : undefined;
    if (tried) log.info(`[CoworkPlanner] ${item.id}: ${tried.status} after ${tried.rounds} try-out(s)`);
    const outcome = await afterTries({ ...item, planAutomationId: automationId }, await blockingOf(draft.def), tried, deps);
    const summary = plainReason(loop.summary);
    if (loop.summary && !summary) log.info(`[CoworkPlanner] ${item.id}: the model's closing words were not plain sentences to show`);
    return { automationId, summary, rounds: loop.rounds, ...outcome };
}

/**
 * The model's words about a plan or a goal's check (./coworkGoalPlanner.mts), or why there is none, when they are short
 * sentences a person can read; raw output (markup, JSON, ids) is not.
 */
export function plainReason(summary: string | null | undefined): string | null {
    const text = (summary ?? '').trim();
    if (!text || text.length > 300 || /[{}<>`\[\]]|\bdt_|\n\s*\n/.test(text)) return null;
    return text;
}

/** No plan came out: the model's reason when a person can read it; raw output only goes to the log. */
function emptyPlanError(itemId: string, summary: string | null | undefined) {
    const reason = plainReason(summary);
    if (summary && !reason) log.info(`[CoworkPlanner] ${itemId}: no plan; the model's answer was not a reason to show`);
    return new HttpError(422, 'cowork_planner_empty', reason ? `No plan could be made for this brief. ${reason}` : 'No plan could be made for this brief. Try describing the work step by step.');
}

/**
 * A draft its try-outs never reached because of a finding: Cowork fixes its wiring by itself when it can, and tries it
 * once (./coworkPlanWiringRepair.mts). A draft that was tried is not tried again.
 */
async function afterTries(item: Item, findings: PlanFinding[], tried: TriedPlan | undefined, deps: PlannerDeps): Promise<Pick<MadePlan, 'findings' | 'tried'>> {
    const untried = !!tried && tried.status !== 'passed' && tried.status !== 'failed';
    const repaired = untried && findings.length > 0 && deps.repairWiring ? await deps.repairWiring(item) : null;
    if (!tried || repaired?.outcome !== 'fixed') return { findings, ...(tried ? { tried } : {}) };
    return { findings: [], tried: { status: repaired.tried ?? 'untried', summary: null, problems: repaired.notTried ? [repaired.notTried] : [], rounds: tried.rounds } };
}

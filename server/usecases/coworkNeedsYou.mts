/**
 * "Needs you": everything in Cowork that waits for its owner, in one list (routes/coworkSideRoutes.js serves it; the
 * web app shows it at the top of Cowork, the phone and the daily mail read the same list).
 *
 *   decision   a plan run waits for the owner's decision (an approval step: decided under Approvals)
 *   review     an agent run asked the owner to look at something
 *   sign_in    an app needs its owner to sign in again; the item paused itself
 *   repair     Cowork worked out a repair of a plan that kept failing, or of a goal that stayed under target
 *              (usecases/coworkProposals.mts); it changes nothing until the owner approves it
 *   incomplete the item's last run did not do its work: a step that works through a list found none
 *              (core/cowork/runOutcome.mts), and no fix was applied by itself (core/cowork/repairs/autoResolve.mts)
 *   ai_failed  the item's last run failed because its own AI said it could not do the work (decision 0050)
 *   plan       a plan waits for its first approval, changed and may do more than approved, or cannot run as it is
 *   setup      Cowork could not set up the steps of a task that was to get them, or its owner left before it finished
 *              (usecases/coworkSetup.mts): the task waits, and the card says why as a class (`cause`)
 *   failed     the item's last run failed in any other way: the step and the cause in words (`failure`,
 *              usecases/coworkRunWords.mts). Every item whose last run failed has one entry here, so the home and the
 *              task agree; one that already says what is wrong (a sign-in, a repair, a plan that cannot run) adds none
 *
 * Nothing here reads what the runs read: titles, statuses and the review's own reason, never a mail or a result. The
 * owner's own items only.
 */

import { createRequire } from 'node:module';
import type { PlanState } from './coworkPlan.mts';
import { heldForSetup, setupProblemOf } from '../core/cowork/taskSetup.mts';
import type { SetupCause, TaskSetup } from '../stores/coworkSetup.mts';
import type { FailedRun } from '../stores/coworkRunOutcomes.mts';
import type { RunCause, RunWords } from './coworkRunWords.mts';
import type { PlanJob } from '../stores/coworkPlanJobs.mts';
import { startsOnEvent } from './coworkStepsNeeded.mts';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../utils/bestEffort.js') as { fallback: <T>(label: string, err: unknown, value: T) => T };

export type NeedKind = 'decision' | 'review' | 'sign_in' | 'repair' | 'incomplete' | 'ai_failed' | 'plan' | 'setup' | 'failed';

/** A failed last run in words: the class of the cause, the step and the step it reads by their titles, the app by its name. */
export interface NeedFailure { cause: RunCause; step: string | null; source: string | null; app: string | null; code?: RunWords['code'] }
export type PlanNeed = 'first' | 'changed' | 'blocked' | 'gone';

export interface Need {
    kind: NeedKind;
    itemId: string;
    title: string;
    /** The run it is about, for a decision or a review. */
    runId: string | null;
    /** When it started waiting, when known. */
    since: string | null;
    /** A review: the reason the agent gave. A plan: what is wrong with it. */
    reason: string | null;
    /** A plan: where it stands. */
    plan: PlanNeed | null;
    /**
     * A plan: how its last try-out of exactly this plan went (null: none of this plan), and whether Cowork can fix its
     * wiring by itself (POST /:id/plan/fix-wiring). The home's card says "check the steps", "test it once" or "fix it"
     * from these; absent on every other kind.
     */
    tried?: PlanTriedStatus | null;
    /** A plan: its steps were made from other instructions than the saved ones: make them again, they cannot be approved. */
    stale?: boolean;
    /** A plan: approving it waits for a test that passes. */
    blocksApproval?: boolean;
    fixable?: boolean;
    /** A repair: the proposal, why it was made, and the step it is about as the approved plan names it. */
    repair?: OpenRepair | null;
    /** A set-up that ended without steps: why, as a class. */
    cause?: SetupCause;
    /** A failed last run: the step and the cause in words. */
    failure?: NeedFailure;
    connection?: ConnectionIssue;
    /** The item has fixed steps (a plan is named): "let the AI work it out every run" is a way out. */
    hasSteps?: boolean;
    /** It can be started by hand (a task that starts on an event cannot): "Run it again" is a way out. */
    canRun?: boolean;
    /** A decision: the question to decide, and who decides it when that is someone else. */
    approvalId?: string | null;
    decidedBy?: string | null;
    /** A review: the agent can go on with an answer; otherwise it is closed ("I did it myself", "Not needed"). */
    canContinue?: boolean;
}

type PlanTriedStatus = NonNullable<PlanState['tried']>['status'];

type ConnectionIssue = import('../auth/coworkPlanProviders.mts').ConnectionIssue;

export interface OpenRepair { proposalId: string; reasonCode: string; stepTitle: string | null }

interface Item { id: string; userId: string; title?: string | null; lastStatus?: string | null; isActive?: boolean; planAutomationId?: string | null; planId?: string | null; triggerKind?: string | null; agentId?: string | null; setup?: TaskSetup | null; planJob?: { status: string } | null }
export interface WaitingRun { runId: string; itemId: string; title: string; status: string; since: string | null; reason: string | null; journeyId?: string | null; canContinue?: boolean }
/** The question a waiting run asks now: its approval, and who decides it when that is not the owner. */
export interface PendingQuestion { approvalId: string; decidedBy: string | null }

export interface NeedsYouDeps {
    getSchedules: (userId: string) => Promise<Item[]>;
    listRunsWaitingForOwner: (userId: string, limit?: number) => Promise<WaitingRun[]>;
    planStateOf: (item: Item) => Promise<PlanState>;
    /** The open repair of an item that fits its approved plan (usecases/coworkProposals.mts). */
    openRepairOf?: (item: Item, approvedFingerprint: string | null) => Promise<OpenRepair | null>;
    /** The owner's items whose last run did not do its work (stores/coworkRunOutcomes.mts). */
    lastRunProblems?: (userId: string) => Promise<RunProblem[]>;
    /** The owner's items whose last run failed, and that run in words (stores/coworkRunOutcomes.mts, ./coworkRunWords.mts). */
    lastRunFailures?: (userId: string) => Promise<FailedRun[]>;
    wordsOfRun?: (scheduleId: string, run: FailedRun) => Promise<RunWords | null>;
    /** The making of steps of each of the owner's items (./coworkPlanJob.mts): while one runs, nothing of it waits for them. */
    jobsOf?: (userId: string) => Promise<Record<string, Pick<PlanJob, 'status'>>>;
    /** The questions of these journeys that still wait for an answer, by journey (stores/coworkReviews.mts). */
    pendingQuestions?: (journeyIds: string[], ownerId: string) => Promise<Map<string, PendingQuestion>>;
    connectionIssue?: (item: Item) => Promise<ConnectionIssue | undefined>;
    now?: () => Date;
}

interface RunProblem { itemId: string; runId: string; kind: 'incomplete' | 'ai_failed'; since: string | null }

const defaults = (): NeedsYouDeps => {
    const store = () => nodeRequire('../stores/coworkStore.js') as Pick<NeedsYouDeps, 'getSchedules' | 'listRunsWaitingForOwner'>;
    return {
        getSchedules: (userId) => store().getSchedules(userId),
        listRunsWaitingForOwner: (userId, limit) => store().listRunsWaitingForOwner(userId, limit),
        planStateOf: (item) => (nodeRequire('./coworkPlan.mts') as { planStateOf: NeedsYouDeps['planStateOf'] }).planStateOf(item),
        openRepairOf: (item, fingerprint) => (nodeRequire('./coworkProposals.mts') as typeof import('./coworkProposals.mts')).openRepairOf(item, fingerprint),
        lastRunProblems: (userId) => (nodeRequire('../stores/coworkRunOutcomes.mts') as typeof import('../stores/coworkRunOutcomes.mts')).coworkRunOutcomes().lastRunProblems(userId),
        lastRunFailures: (userId) => (nodeRequire('../stores/coworkRunOutcomes.mts') as typeof import('../stores/coworkRunOutcomes.mts')).coworkRunOutcomes().lastRunFailures(userId),
        jobsOf: (userId) => (nodeRequire('../stores/coworkPlanJobs.mts') as typeof import('../stores/coworkPlanJobs.mts')).coworkPlanJobs().jobsOf(userId),
        pendingQuestions: (ids, ownerId) => (nodeRequire('../stores/coworkReviews.mts') as typeof import('../stores/coworkReviews.mts')).pendingQuestionsOf(ids, ownerId),
        connectionIssue: item => (nodeRequire('../auth/coworkPlanProviders.mts') as typeof import('../auth/coworkPlanProviders.mts')).taskConnectionIssue(item),
        wordsOfRun: (scheduleId, run) => (nodeRequire('./coworkRunWords.mts') as typeof import('./coworkRunWords.mts')).wordsOfRun(scheduleId, run),
    };
};

/** Where a plan stands, when it needs its owner; null when it does not. */
export function planNeedOf(state: PlanState): PlanNeed | null {
    if (!state.automationId) return null;
    if (!state.draft) return 'gone';
    if (state.draft.findings.length > 0) return state.approved && !state.upToDate ? null : 'blocked';
    if (state.upToDate) return state.stale ? 'changed' : null;
    if (!state.approved) return 'first';
    if (state.stale) return 'changed';
    return state.widens.length > 0 ? 'changed' : null;
}

const STALE_REASON = 'You changed this assignment after its steps were made. Make them again to work your change in.';

/** What a plan's need says, as the first reason the owner should read. */
function planReasonOf(state: PlanState, need: PlanNeed): string | null {
    if (need === 'blocked') return state.draft?.findings[0]?.message ?? null;
    if (state.stale) return STALE_REASON;
    if (need === 'changed') return state.widens[0] ?? null;
    return null;
}

const ORDER: Readonly<Record<NeedKind, number>> = { decision: 0, review: 1, sign_in: 2, repair: 3, incomplete: 4, ai_failed: 4, failed: 4, setup: 5, plan: 5 };

/** The last statuses of an item that say its last run failed (the web app's status says Failed for each). */
const FAILED_ITEM: ReadonlySet<string> = new Set(['error', 'failed', 'timeout', 'cancelled', 'incomplete']);
/** A need that already says what is wrong with the item: a failed last run adds no second entry beside it. */
const saysWhatIsWrong = (n: Need): boolean => n.kind === 'sign_in' || n.kind === 'repair' || n.kind === 'incomplete' || n.kind === 'ai_failed' || n.kind === 'setup'
    || (n.kind === 'plan' && (n.plan === 'blocked' || n.plan === 'gone' || n.tried === 'failed'));

/** Were this item's steps approved after that moment? What failed before is then of the past. */
type ApprovedSince = (item: Pick<Item, 'id'>, at: string | null) => boolean;

/**
 * Every item whose last run failed and that has no entry yet that says what is wrong: one entry, with the step and the
 * cause in words when the run can be read, else just that it failed. Never the error itself.
 */
async function failedNeeds(userId: string, items: Item[], needs: Need[], approvedSince: ApprovedSince, deps: NeedsYouDeps): Promise<Need[]> {
    const explained = new Set(needs.filter(saysWhatIsWrong).map((n) => n.itemId));
    // A task that waits for its steps has its own card that asks for them; a start it refused meanwhile is no second problem.
    const open = items.filter((i) => FAILED_ITEM.has(i.lastStatus ?? '') && !explained.has(i.id) && !heldForSetup(i));
    if (open.length === 0) return [];
    const runs = deps.lastRunFailures ? await deps.lastRunFailures(userId).catch((e: unknown) => fallback('usecases/coworkNeedsYou:failures', e, [] as FailedRun[])) : [];
    const byItem = new Map(runs.map((r) => [r.itemId, r]));
    const out: Need[] = [];
    for (const item of open) {
        const run = byItem.get(item.id);
        const words = run && deps.wordsOfRun ? await deps.wordsOfRun(item.id, run).catch((e: unknown) => fallback('usecases/coworkNeedsYou:words', e, null)) : null;
        if (run && approvedSince(item, run.since)) continue;
        const failure: NeedFailure = words ? { cause: words.cause, step: words.step, source: words.source, app: words.app, ...(words.code ? { code: words.code } : {}) } : { cause: 'other', step: null, source: null, app: null };
        out.push({ kind: 'failed', itemId: item.id, title: item.title ?? '', runId: run?.id ?? null, since: run?.since ?? null, reason: null, plan: null, failure, hasSteps: !!item.planAutomationId, canRun: !startsOnEvent(item) });
    }
    return out;
}

/** The runs that did not do their work, as needs; an item with a repair ready says so through the repair instead. */
async function problemNeeds(userId: string, items: Item[], needs: Need[], approvedSince: ApprovedSince, deps: NeedsYouDeps): Promise<Need[]> {
    if (!deps.lastRunProblems) return [];
    const problems = await deps.lastRunProblems(userId).catch((e: unknown) => fallback('usecases/coworkNeedsYou:problems', e, [] as RunProblem[]));
    const byId = new Map(items.map((i) => [i.id, i]));
    const repaired = new Set(needs.filter((n) => n.kind === 'repair').map((n) => n.itemId));
    return problems
        .filter((p) => byId.has(p.itemId) && !repaired.has(p.itemId) && !approvedSince({ id: p.itemId }, p.since))
        .map((p) => ({ kind: p.kind, itemId: p.itemId, title: byId.get(p.itemId)?.title ?? '', runId: p.runId, since: p.since, reason: null, plan: null, canRun: !startsOnEvent(byId.get(p.itemId) ?? {}) }));
}

/** The entry of a plan that waits: where it stands, how its test went, and what is in the way of approving it. */
function planEntry(item: Item, state: PlanState, need: PlanNeed): Need {
    const { tried } = state;
    return {
        kind: 'plan', itemId: item.id, title: item.title ?? '', runId: null, since: null, reason: planReasonOf(state, need), plan: need,
        tried: tried?.current ? tried.status : null, fixable: state.wiringFixable === true,
        ...(state.stale ? { stale: true } : {}), ...(tried?.blocksApproval ? { blocksApproval: true } : {}),
    };
}

/** What an item's plan waits for: its approval, and a repair that is ready. One that cannot be read costs its own entry. */
async function planNeedsOf(item: Item, approvals: Map<string, string>, deps: NeedsYouDeps): Promise<Need[]> {
    const out: Need[] = [];
    const title = item.title ?? '';
    const state = await deps.planStateOf(item).catch((e: unknown) => fallback('usecases/coworkNeedsYou:planState', e, null));
    if (state?.approved?.approvedAt) approvals.set(item.id, state.approved.approvedAt);
    const need = state ? planNeedOf(state) : null;
    if (state && need) out.push(planEntry(item, state, need));
    const fingerprint = state?.approved?.fingerprint ?? null;
    const repair = fingerprint && deps.openRepairOf
        ? await deps.openRepairOf(item, fingerprint).catch((e: unknown) => fallback('usecases/coworkNeedsYou:repair', e, null))
        : null;
    if (repair) out.push({ kind: 'repair', itemId: item.id, title, runId: null, since: null, reason: null, plan: null, repair });
    return out;
}

/** The runs that wait for the owner: a question that is already answered (its run goes on) waits for nobody. */
async function runNeeds(userId: string, runs: WaitingRun[], deps: NeedsYouDeps): Promise<Need[]> {
    const journeys = runs.filter((r) => r.status === 'waiting' && r.journeyId).map((r) => String(r.journeyId));
    const asked = deps.pendingQuestions && journeys.length > 0
        ? await deps.pendingQuestions(journeys, userId).catch((e: unknown) => fallback('usecases/coworkNeedsYou:questions', e, null))
        : null;
    const out: Need[] = [];
    for (const r of runs) {
        const base = { itemId: r.itemId, title: r.title, runId: r.runId, since: r.since, plan: null };
        if (r.status !== 'waiting') out.push({ ...base, kind: 'review', reason: r.reason, ...(r.canContinue === undefined ? {} : { canContinue: r.canContinue }) });
        else if (!asked || !r.journeyId) out.push({ ...base, kind: 'decision', reason: null });
        else {
            const question = asked.get(r.journeyId);
            if (question) out.push({ ...base, kind: 'decision', reason: null, approvalId: question.approvalId, decidedBy: question.decidedBy });
        }
    }
    return out;
}

/** What one item waits for by itself: a sign-in, its plan, its set-up. */
async function itemNeeds(item: Item, approvals: Map<string, string>, now: Date, deps: NeedsYouDeps): Promise<Need[]> {
    const out: Need[] = [];
    if (item.lastStatus === 'needs_reauth') {
        const connection = await deps.connectionIssue?.(item).catch((e: unknown) => fallback('usecases/coworkNeedsYou:connection', e, undefined));
        out.push({ ...(connection ? { connection } : {}), kind: 'sign_in', itemId: item.id, title: item.title ?? '', runId: null, since: null, reason: null, plan: null });
    }
    // While its steps are being made nothing of them waits for its owner.
    if (item.planJob?.status === 'running') return out;
    if (item.planAutomationId) out.push(...await planNeedsOf(item, approvals, deps));
    const cause = setupProblemOf(item, now);
    if (cause) out.push({ kind: 'setup', itemId: item.id, title: item.title ?? '', runId: null, since: item.setup?.since ?? null, reason: null, plan: null, cause });
    return out;
}

/** The needs of one owner: the most urgent kind first, and within a kind the newest first. */
export async function needsYou(userId: string, deps: NeedsYouDeps = defaults()): Promise<Need[]> {
    const [stored, runs, jobs] = await Promise.all([
        deps.getSchedules(userId), deps.listRunsWaitingForOwner(userId),
        deps.jobsOf ? deps.jobsOf(userId).catch((e: unknown) => fallback('usecases/coworkNeedsYou:jobs', e, {} as Record<string, Pick<PlanJob, 'status'>>)) : {} as Record<string, Pick<PlanJob, 'status'>>,
    ]);
    const items = stored.map((i) => (jobs[i.id] ? { ...i, planJob: jobs[i.id] } : i));
    const needs = await runNeeds(userId, runs, deps);
    const now = deps.now ? deps.now() : new Date();
    const approvals = new Map<string, string>();
    for (const item of items) needs.push(...await itemNeeds(item, approvals, now, deps));
    const approvedSince: ApprovedSince = (item, at) => !!at && Date.parse(approvals.get(item.id) ?? '') > Date.parse(at);
    needs.push(...await problemNeeds(userId, items, needs, approvedSince, deps));
    needs.push(...await failedNeeds(userId, items, needs, approvedSince, deps));
    return needs.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || String(b.since ?? '').localeCompare(String(a.since ?? '')));
}

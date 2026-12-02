/**
 * The plan of a Cowork item, from the routes' side (routes/coworkPlanRoutes.js, which checked the item is the
 * caller's): look at it, name the automation it is made from, approve it, take it off.
 *
 *   - LOOK. The plan is read from the automation of the moment (what its owner sees in the builder) and judged by
 *     the plan core: its steps as a person reads them, what it may do, why it may not run if it may not, and its
 *     fingerprint. Next to it: the plan that was approved, and what the plan of the moment may do that the approved
 *     one may not.
 *   - NAME. Only an automation the caller owns. A missing one and someone else's answer alike (404): an id is not a
 *     way to find out what exists.
 *   - APPROVE. The caller sends the fingerprint of the plan they looked at. If the automation changed since, that is
 *     a conflict (409) and nothing is approved: nobody approves a plan they did not see. A plan with findings cannot
 *     be approved (422). The owner must be someone the automation runner runs for (an active account whose
 *     organisation has automations): a plan that could never run is refused here rather than at its first run.
 *     What is stored is the plan as approved; a run executes that copy (core/cowork/planRun.mts).
 *   - TRIED. The item's last try-out (stores/coworkPlanTries.mts), shown with the plan. A plan Cowork drafted is
 *     approved from its card only once a try-out of exactly that plan passed, and a plan whose last try-out failed
 *     waits for one that passes. What Cowork approves with its own proof (a repair its owner approves after a replay,
 *     Undo, the automatic fix) is `proven` and passes by.
 *   - FIXABLE. A plan that is not approved and cannot run only because of its wiring says whether Cowork can fix that
 *     by itself with the same reach (`wiringFixable`; ./coworkPlanWiringRepair.mts fixes it and tries it, and never
 *     approves it). The try-out record says what was fixed (`tried.wiringFixed`).
 *   - STALE. A plan made from other instructions than the ones saved now (core/cowork/plan/planBrief.mts) says so, and is
 *     not approved: what its owner changed is not in it. The steps are made again first.
 *   - MAKING. The job that makes the steps (./coworkPlanJob.mts) comes with the plan; while it runs nothing is approved,
 *     named or taken off.
 *   - TAKE OFF. The item runs as a prompt or as its agent again; not an item that starts on an event and has no agent.
 *
 * An item started by an event (a new mail) carries no plan yet: its trigger is the event, and a plan's is the clock.
 */

import { createRequire } from 'node:module';
import type { Definition, PlanFinding, PlanPermissions, PlanView, ToolLookups } from '../core/cowork/plan/planTypes.mts';
import { checkPlan } from '../core/cowork/plan/planChecks.mts';
import { permissionsOf, planFingerprint, widens, BUILT_IN_APP } from '../core/cowork/plan/planPermissions.mts';
import { appsNotAllowed, policyOfOwner, OPEN_POLICY, type CoworkPolicy } from '../core/entitlements/coworkPolicy.mts';
import { planViewOf } from '../core/cowork/plan/planView.mts';
import { toolLookups } from '../core/cowork/plan/planLookups.mts';
import { isManagedByStage, planSourceOf, type SourceRow } from '../core/cowork/plan/planSource.mts';
import { licenceFindings, mayAskByLicence, type MayAsk } from '../core/cowork/plan/planLicence.mts';
import { asStartedBy } from '../core/cowork/startKinds.mts';
import { changesOf, type StepChange } from '../core/cowork/plan/planChanges.mts';
import { refFindings, isReferenceFinding, WIRING_OPTIONS } from './coworkPlanRefs.mts';
import { WIRING_BLOCKING } from '../core/cowork/plan/planWiring.mts';
import { selfFixOf, type WiringChange } from '../core/cowork/plan/planWiringFix.mts';
import type { PlanTryRecord, TryStatus } from '../stores/coworkPlanTries.mts';
import type { TrySummary } from '../core/cowork/plan/planTryFacts.mts';
import { parametersOf, type PlanParameter } from '../core/cowork/plan/planParameters.mts';
import { sendsToOf } from '../core/cowork/planTrust.mts';
import { madeFromOther, storedBriefOf, type StoredBrief } from '../core/cowork/plan/planBrief.mts';
import { assertMayLoseSteps } from './coworkStepsNeeded.mts';
import { afterApproval, type Activation, type PausedItem } from './coworkPause.mts';
import { isMaking, jobViewOf, type PlanJobView } from './coworkPlanJob.mts';
import type { PlanJob } from '../stores/coworkPlanJobs.mts';

const nodeRequire = createRequire(import.meta.url);

const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export interface Item extends PausedItem {
    userId: string; agentId?: string | null; prompt?: string | null; enabledApps?: string[] | null; modelTier?: string | null;
    /** The instructions its plan was made from (core/cowork/plan/planBrief.mts); null: not known. */
    planBriefHash?: string | null;
}
type AutomationRow = SourceRow;
interface ApprovedPlan { id: string; version: number; fingerprint: string; approvedAt: string | null; permissions: unknown; definition?: unknown }

export interface Deps {
    store: {
        attachPlanAutomation: (scheduleId: string, automationId: string) => Promise<unknown>;
        detachPlan: (scheduleId: string) => Promise<unknown>;
        approvePlan: (input: { scheduleId: string; automationId: string; definition: unknown; permissions: unknown; fingerprint: string; approvedBy: string; briefHash?: string | null; brief?: string | null; instructions?: StoredBrief; keptBrief?: StoredBrief | null }) => Promise<ApprovedPlan>;
        getApprovedPlan: (scheduleId: string) => Promise<ApprovedPlan | null>;
    };
    getAutomation: (id: string) => Promise<AutomationRow | null>;
    /** The automation is managed by a Solution stage: no plan source (core/cowork/plan/planSource.mts). */
    isManaged: (automation: AutomationRow) => Promise<boolean>;
    /** The owner's licence covers a step that waits for a decision (core/cowork/plan/planLicence.mts). */
    mayAsk: MayAsk;
    /** Why the automation runner would refuse this owner, or null (core/automationRunner/ownerGate.mts). */
    ownerRefusal: (owner: { userId: string; organizationId?: string | null }) => Promise<'inactive' | 'not_entitled' | null>;
    lookups: ToolLookups;
    /** The owner's organisation's Cowork policy (core/entitlements/coworkPolicy.mts); without one, the open policy. */
    policyOf?: (userId: string) => Promise<CoworkPolicy>;
    /** The item's last try-out (stores/coworkPlanTries.mts); without it, none is known. */
    tryOf?: (scheduleId: string) => Promise<PlanTryRecord | null>;
    /**
     * Read a try-out that is still marked running, which closes its record when the run is over (./coworkPlanTry.mts
     * tryStateOf). A try-out whose screen was closed or reloaded is never read by that screen again: without this its
     * record would stay "running" and an approval would be refused for a try-out that in fact ended.
     */
    settleTry?: (item: Item, tryId: string) => Promise<unknown>;
    /** Close a try-out that cannot be followed (no run of it is known, or it runs longer than any may) as not finished. */
    closeTry?: (scheduleId: string, tryId: string | null, ended: Pick<PlanTryRecord, 'status' | 'summary' | 'problems'>) => Promise<unknown>;
    /** The item's last making of its steps (./coworkPlanJob.mts); without it, none is known. */
    jobOf?: (scheduleId: string) => Promise<PlanJob | null>;
    /** What an approval does to a task that was paused for its owner's look (./coworkPause.mts). */
    activate?: (item: Item) => Promise<Activation>;
    now?: () => Date;
}

function defaultDeps(): Deps {
    return {
        store: nodeRequire('../stores/coworkStore.js'),
        getAutomation: (id) => (nodeRequire('../stores/automationStore') as { getAutomation: (id: string) => Promise<AutomationRow | null> }).getAutomation(id),
        isManaged: isManagedByStage,
        mayAsk: mayAskByLicence,
        ownerRefusal: (owner) => (nodeRequire('../core/automationRunner/ownerGate.mts') as { ownerRefusal: Deps['ownerRefusal'] }).ownerRefusal(owner),
        lookups: toolLookups(),
        policyOf: (userId) => policyOfOwner(userId),
        tryOf: (id) => (nodeRequire('../stores/coworkPlanTries.mts') as typeof import('../stores/coworkPlanTries.mts')).coworkPlanTries().getPlanTry(id),
        closeTry: (id, tryId, ended) => (nodeRequire('../stores/coworkPlanTries.mts') as typeof import('../stores/coworkPlanTries.mts')).coworkPlanTries().closePlanTry(id, tryId, ended),
        jobOf: (id) => (nodeRequire('../stores/coworkPlanJobs.mts') as typeof import('../stores/coworkPlanJobs.mts')).coworkPlanJobs().getJob(id),
        activate: (item) => afterApproval(item),
        settleTry: (item, tryId) => (nodeRequire('./coworkPlanTry.mts') as { tryStateOf: (input: { item: Item; tryId: string }) => Promise<unknown> }).tryStateOf({ item, tryId }),
    };
}

/** The plan as the automation holds it now. */
export interface PlanDraft {
    view: PlanView;
    permissions: PlanPermissions;
    findings: PlanFinding[];
    fingerprint: string;
    /** Who each step that sends reaches, by step id: 'owner', the addresses the plan fixes, or '*' when it picks them from data (core/cowork/planTrust.mts sendsToOf). */
    recipients: Record<string, string>;
    parameters?: PlanParameter[];
}

/** What Cowork shows of an item's plan. */
export interface PlanState {
    /** The automation the plan is made from; null when the item has none. */
    automationId: string | null;
    /** Null when no automation is named, or it is gone or no longer the owner's. */
    draft: PlanDraft | null;
    /** The plan a run executes; null when none was approved. */
    approved: { version: number; fingerprint: string; approvedAt: string | null; permissions: PlanPermissions } | null;
    /** What the draft may do that the approved plan may not; empty when it does not widen. */
    widens: string[];
    /** The draft is exactly the approved plan. */
    upToDate: boolean;
    /** The steps of the draft that are new, gone or changed against the approved plan; empty while they are the same. */
    stepChanges: StepChange[];
    /** The last try-out of this plan's automation; null when none is known. */
    tried: PlanTried | null;
    /**
     * The plan is not approved, it cannot run as it is because of its wiring, and Cowork can fix that by itself with the
     * same reach (./coworkPlanWiringRepair.mts): the card asks for it.
     */
    wiringFixable: boolean;
    /**
     * The plan was made from other instructions than the ones saved now: what its owner changed is not in these steps
     * yet. It cannot be approved; the steps are made again.
     */
    stale: boolean;
    /** The last making of the steps (or of a change of them): running, or how it ended; null when there was none. */
    job: PlanJobView | null;
    /** Only in the answer to an approval: the task is on, still paused, or waits for a moment to be chosen. */
    activation?: Activation;
    /**
     * Only in the answer to bringing an earlier version back: its instructions came back with it, they are the same, or
     * they are not known for that version (an older one) and the item's own stay as they are.
     */
    instructions?: RestoredInstructions;
}

export type RestoredInstructions = 'restored' | 'same' | 'kept';

/** One change Cowork made to the wiring, in the plan's titles: "'Notification' now waits for 'AI step'". */
export interface WiringNote { kind: WiringChange['kind']; step: string; other: string }

/** The last try-out, as the plan card shows it. */
export interface PlanTried {
    status: TryStatus;
    /** The try-out itself (GET …/plan/try/:tryId): null when it was not tried, or its run is not known. */
    tryId: string | null;
    /** It tried exactly the plan on screen. */
    current: boolean;
    /** A passing try-out of this plan is needed before it is approved from its card. */
    required: boolean;
    /** Approval from the card waits for a try-out that passes. */
    blocksApproval: boolean;
    summary: TrySummary | null;
    problems: string[];
    rounds: number;
    /** What Cowork fixed in the wiring of exactly this plan before it tried it; empty when it fixed nothing. */
    wiringFixed: WiringNote[];
}

/** The try-out record as the card reads it, for the plan on screen; null when it is about another automation. */
export function triedOf(record: PlanTryRecord | null, automationId: string | null | undefined, fingerprint: string | null, titles: ReadonlyMap<string, string> = new Map()): PlanTried | null {
    if (!record || !automationId || record.automationId !== automationId) return null;
    const current = record.fingerprint === fingerprint;
    const passed = current && record.status === 'passed';
    const blocksApproval = record.required ? !passed : current && record.status === 'failed';
    const title = (id: string): string => titles.get(id) ?? id;
    const wiringFixed = current ? (record.wiring ?? []).map((c) => ({ kind: c.kind, step: title(c.stepId), other: title(c.otherId) })) : [];
    return { status: record.status, tryId: record.tryId, current, required: record.required, blocksApproval, summary: record.summary, problems: record.problems, rounds: record.rounds, wiringFixed };
}

/** The plan as the automation holds it now, with what the owner's licence does not cover among its findings. */
export async function draftOf(automation: AutomationRow, deps: Pick<Deps, 'lookups' | 'mayAsk' | 'policyOf'>, item: Pick<Item, 'triggerKind'> = {}): Promise<PlanDraft> {
    const definition = automation.definition as Definition;
    const owner = { userId: automation.userId, organizationId: automation.organizationId ?? null };
    const permissions = permissionsOf(definition, deps.lookups);
    const policy = deps.policyOf ? await deps.policyOf(automation.userId) : OPEN_POLICY;
    const fenced = appsNotAllowed(permissions.grants.map((g) => g.app).filter((a) => a !== BUILT_IN_APP), policy)
        .map((app): PlanFinding => ({ code: 'policy.app_not_unattended', stepId: null, message: `Your organisation does not let ${app} run while nobody watches.` }));
    return {
        view: planViewOf(definition, deps.lookups),
        permissions,
        // Checked as the item starts: an event's data is outside text (core/cowork/startKinds.mts).
        // A list a step works through that the earlier step's described output does not have (planRefs.mts).
        findings: [...checkPlan(asStartedBy(definition, item), deps.lookups), ...refFindings(definition, deps.lookups), ...await licenceFindings(definition, owner, deps.mayAsk), ...fenced],
        fingerprint: planFingerprint(definition),
        parameters: parametersOf(definition),
        recipients: sendsToOf(definition, deps.lookups),
    };
}

/** The automation a plan of `userId` can be made from (core/cowork/plan/planSource.mts), else null. */
const ownAutomation = (automationId: string | null | undefined, userId: string, deps: Deps): Promise<AutomationRow | null> => planSourceOf(automationId, userId, deps);

/** A try-out takes no longer than this; one whose run is not known may take this long to be named. */
const TRY_MAX_MS = 30 * 60_000;
const TRY_UNNAMED_MS = 60_000;
const NOT_FINISHED: Pick<PlanTryRecord, 'status' | 'summary' | 'problems'> = { status: 'untried', summary: null, problems: ['The test did not finish. Test the steps again.'] };

/** A try-out still marked running that nobody can be running any more is closed as not finished. */
async function closedIfLost(item: Item, record: PlanTryRecord | null, deps: Pick<Deps, 'closeTry' | 'now'>): Promise<PlanTryRecord | null> {
    if (record?.status !== 'running') return record;
    const age = (deps.now ? deps.now() : new Date()).getTime() - (Date.parse(record.at) || 0);
    if (age < (record.tryId ? TRY_MAX_MS : TRY_UNNAMED_MS)) return record;
    await deps.closeTry?.(item.id, record.tryId, NOT_FINISHED);
    return { ...record, ...NOT_FINISHED };
}

/** The item's last try-out, for the plan on screen. One still marked running is read first, so it is closed if it ended. */
async function triedFor(item: Item, automation: AutomationRow | null, draft: PlanDraft | null, job: PlanJob | null, deps: Pick<Deps, 'tryOf' | 'settleTry' | 'closeTry' | 'now'>): Promise<PlanTried | null> {
    if (!deps.tryOf || !automation || !draft) return null;
    const titles = new Map(draft.view.steps.map((s) => [s.id, s.title]));
    let record = await deps.tryOf(item.id).catch(() => null);
    // While the steps are being made their job keeps the record itself.
    if (record?.status === 'running' && !isMaking(job)) {
        // Best effort: a run that cannot be read keeps the record as it is, and the next read tries again.
        if (record.tryId && deps.settleTry) await deps.settleTry(item, record.tryId).catch(() => undefined);
        record = await deps.tryOf(item.id).catch(() => record);
        record = await closedIfLost(item, record, deps);
    }
    return triedOf(record, automation.id, draft.fingerprint, titles);
}

/**
 * Can Cowork fix the wiring of this plan by itself? Only a plan that is not approved, that cannot run because of its
 * wiring alone, and whose fix reaches exactly what it reaches (./coworkPlanWiringRepair.mts does it).
 */
function wiringFixableOf(automation: AutomationRow | null, draft: PlanDraft | null, upToDate: boolean, lookups: ToolLookups): boolean {
    if (!automation || !draft || upToDate) return false;
    if (!draft.findings.some((f) => WIRING_BLOCKING.has(f.code)) || draft.findings.some((f) => !WIRING_BLOCKING.has(f.code))) return false;
    return 'fixed' in selfFixOf(automation.definition as Definition, lookups, WIRING_OPTIONS);
}

/** Nothing is decided about steps that are being made right now. */
async function assertNotMaking(item: Item, deps: Pick<Deps, 'jobOf'>): Promise<void> {
    if (isMaking(await deps.jobOf?.(item.id) ?? null)) throw new HttpError(409, 'cowork_plan_making', 'Bee is still working on these steps. Wait until it is done, or stop it.');
}

/** What stops an approval from the card: a finding (not a reference one when an earlier version comes back), or a try-out that has to pass first. */
async function assertApprovable(item: Item, automation: AutomationRow, draft: PlanDraft, opts: { earlierVersion: boolean; proven: boolean }, deps: Deps): Promise<void> {
    const blocking = opts.earlierVersion ? draft.findings.filter((f) => !isReferenceFinding(f.code)) : draft.findings;
    if (blocking.length > 0) {
        throw new HttpError(422, 'cowork_plan_not_allowed', `This plan cannot be approved yet: ${blocking[0]?.message ?? ''}`);
    }
    if (!opts.proven && madeFromOther(item, item.planBriefHash)) {
        throw new HttpError(409, 'cowork_plan_stale', 'You changed this assignment after these steps were made, so your change is not in them yet. Make the steps again first.');
    }
    const tried = opts.proven ? null : await triedFor(item, automation, draft, null, deps);
    if (tried?.blocksApproval) {
        throw new HttpError(422, 'cowork_plan_untried', `This plan cannot be approved yet: a try-out of it has to pass first.${tried.current && tried.problems[0] ? ` ${tried.problems[0]}` : ''}`);
    }
}

/** The approved plan as its owner sees it. */
const approvedOf = (row: ApprovedPlan): NonNullable<PlanState['approved']> => ({ version: row.version, fingerprint: row.fingerprint, approvedAt: row.approvedAt, permissions: row.permissions as PlanPermissions });

/** The steps that changed against the approved plan; none while they are the same, or nothing was approved. */
function changesAgainst(approved: ApprovedPlan | null, automation: AutomationRow | null, upToDate: boolean, lookups: ToolLookups): StepChange[] {
    if (!automation || !approved?.definition || upToDate) return [];
    return changesOf(approved.definition as Definition, automation.definition as Definition, lookups);
}

/** The plan of an item, as its owner sees it. */
export async function planStateOf(item: Item, deps: Deps = defaultDeps()): Promise<PlanState> {
    const [automation, approvedRow, job] = await Promise.all([
        ownAutomation(item.planAutomationId, item.userId, deps),
        deps.store.getApprovedPlan(item.id),
        deps.jobOf ? deps.jobOf(item.id) : null,
    ]);
    const draft = automation ? await draftOf(automation, deps, item) : null;
    const upToDate = !!draft && !!approvedRow && draft.fingerprint === approvedRow.fingerprint;
    const stepChanges = changesAgainst(approvedRow, automation, upToDate, deps.lookups);
    const approved = approvedRow ? approvedOf(approvedRow) : null;
    return {
        automationId: item.planAutomationId ?? null,
        draft,
        approved,
        widens: draft ? widens(draft.permissions, approved?.permissions) : [],
        upToDate,
        stepChanges,
        // A try-out of an earlier plan says nothing about the approved one on screen (a fix Cowork approved with its own proof).
        tried: await triedFor(item, automation, draft, job, deps).then((t) => (t && !t.current && upToDate ? null : t)),
        wiringFixable: !isMaking(job) && wiringFixableOf(automation, draft, upToDate, deps.lookups),
        stale: !!draft && madeFromOther(item, item.planBriefHash),
        job: jobViewOf(job, item),
    };
}

/** Name the automation this item's plan is made from. Approves nothing. */
export async function attachPlan({ item, automationId }: { item: Item; automationId: string }, deps: Deps = defaultDeps()): Promise<PlanState> {
    // An item that starts on a new mail may carry a plan too: it drafts its replies, never sends them (decision 0044).
    const automation = await ownAutomation(automationId, item.userId, deps);
    // The steps Cowork made for another item are that item's: they are not among the person's automations to choose.
    const otherItems = typeof automation?.coworkScheduleId === 'string' && automation.coworkScheduleId !== item.id;
    if (!automation || otherItems) throw new HttpError(404, 'cowork_plan_refused', 'That automation does not exist.');
    await assertNotMaking(item, deps);
    await deps.store.attachPlanAutomation(item.id, automation.id);
    return planStateOf({ ...item, planAutomationId: automation.id, planBriefHash: null }, deps);
}

const REFUSAL_TEXT = Object.freeze({
    inactive: 'This account can no longer run a plan.',
    not_entitled: 'A plan runs on the automation engine, and your organisation does not have automations.',
});

/** The item as it is once this is approved: its sentence (a change), all its instructions (a version brought back), and the instructions its plan is made from. */
function itemAfter(item: Item, { briefHash, brief, instructions }: Pick<ApproveInput, 'briefHash' | 'brief' | 'instructions'>): Item {
    return { ...item, ...(brief ? { prompt: brief } : {}), ...instructions, ...(briefHash === undefined ? {} : { planBriefHash: briefHash }) };
}

/** The instructions a version goes with, kept with it: the item's, unless its plan was made from older ones. */
const keptBriefOf = (item: Item): StoredBrief | null => (madeFromOther(item, item.planBriefHash) ? null : storedBriefOf(item));

/** The plan right after its approval, and where that leaves the task (an approval of Cowork's own leaves it as it was). */
async function approvedState(before: Item, after: Item, proven: boolean, deps: Deps): Promise<PlanState> {
    const activation = proven ? undefined : await deps.activate?.(before);
    return { ...await planStateOf(after, deps), ...(activation ? { activation } : {}) };
}

export interface ApproveInput {
    item: Item; fingerprint: string; approvedBy?: string; earlierVersion?: boolean; proven?: boolean;
    /** The instructions this plan was made from, when they are not those of the item's plan (an earlier version). */
    briefHash?: string | null;
    /** The item's instructions from now on (a change its owner asked for). */
    brief?: string | null;
    /** All its instructions from now on (an earlier version brought back). */
    instructions?: StoredBrief;
}

/**
 * Approve the plan the caller looked at (`fingerprint`), as the plan a run executes from now on. `approvedBy` is the
 * owner, except for Cowork's own fix of a reference (core/cowork/repairs/autoResolve.mts: AUTO_FIX_APPROVER).
 * `earlierVersion`: an approved version brought back ("Undo", ./coworkPlanVersions.mts restoreVersion); a reference
 * finding or a wiring finding (./coworkPlanRefs.mts) does not stop it, as it did not stop that version then: Undo
 * always undoes. `proven`: Cowork's own proof stands for the try-out (./coworkPlanVersions.mts approveDefinition).
 */
export async function approvePlan({ item, fingerprint, approvedBy, earlierVersion = false, proven = false, briefHash, brief, instructions }: ApproveInput, deps: Deps = defaultDeps()): Promise<PlanState> {
    const automation = await ownAutomation(item.planAutomationId, item.userId, deps);
    if (!automation) throw new HttpError(409, 'cowork_plan_refused', 'This item has no plan to approve.');
    if (!proven) await assertNotMaking(item, deps);
    const draft = await draftOf(automation, deps, item);
    if (draft.fingerprint !== fingerprint) {
        throw new HttpError(409, 'cowork_plan_changed', 'The plan changed since you looked at it. Look at it again, then approve it.');
    }
    await assertApprovable(item, automation, draft, { earlierVersion, proven }, deps);
    const refusal = await deps.ownerRefusal({ userId: item.userId, organizationId: automation.organizationId ?? null });
    if (refusal) throw new HttpError(403, 'cowork_plan_refused', REFUSAL_TEXT[refusal]);
    const given = { ...(briefHash !== undefined ? { briefHash } : {}), ...(brief !== undefined ? { brief } : {}), ...(instructions ? { instructions } : {}) };
    const after = itemAfter(item, given);
    await deps.store.approvePlan({
        scheduleId: item.id, automationId: automation.id, definition: automation.definition, permissions: draft.permissions,
        fingerprint: draft.fingerprint, approvedBy: approvedBy ?? item.userId, ...given, keptBrief: keptBriefOf(after),
    });
    return approvedState(item, after, proven, deps);
}

/** Take the plan off: the item runs as a prompt or as its agent again. */
export async function removePlan({ item }: { item: Item }, deps: Deps = defaultDeps()): Promise<PlanState> {
    assertMayLoseSteps(item);
    await assertNotMaking(item, deps);
    await deps.store.detachPlan(item.id);
    return planStateOf({ ...item, planAutomationId: null, planId: null, planBriefHash: null }, deps);
}

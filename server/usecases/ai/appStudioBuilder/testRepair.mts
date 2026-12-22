/** Only for an explicit repair request. Keep the runner's ids even when
 * context trimming drops a tool result. Never select by a test's title. */
import { randomUUID } from 'node:crypto';
import { visualDraft } from '../../../appStudio/code/visualDraft.mts';
import { checkedTests } from '../../../appStudio/builderTools/runTools.mts';
import { MAX_FILTER, type TestStatus } from '../../../appStudio/appTests/testTypes.mts';
import { summarise, verdictOf } from '../../../appStudio/appTests/roundReport.mts';
import type { BuilderTurn } from './turnClosing.js';
import type { BuildCtx } from './buildRound.js';

type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
type Repair = {
    targets: Set<string>;
    results: Map<string, TestStatus>;
    release?: string;
    more?: boolean;
    refused?: boolean;
};
const repairs = new WeakMap<BuildCtx, Repair>();

function recordVerification(state: Repair, args: Obj, result: Obj) {
    const checked = checkedTests(result);
    if (!checked) return;
    if (typeof result.releaseId === 'string') {
        if (state.release && state.release !== result.releaseId) state.results.clear();
        state.release = result.releaseId;
    }
    state.refused = false;
    if ((args.status === 'issues' && !args.only && !args.kind && !args.names && !args.actionIds)
        || (object(result.selection) && result.selection.omitted === 0)) state.more = false;
    for (const [id, status] of checked) {
        state.results.set(id, status);
        if (status !== 'passed') state.targets.add(id);
    }
}

function recordListedIssues(state: Repair, result: Obj) {
    if (!Array.isArray(result.tests)) return;
    for (const test of result.tests) {
        if (object(test) && typeof test.id === 'string' && test.id) state.targets.add(test.id);
    }
    if (typeof result.total === 'number' && result.total > result.tests.length) state.more = true;
}

export function trackRepair(ctx: BuildCtx, name: string, args: Obj, result: unknown, changed: boolean) {
    if (!ctx.contextPlan?.testRepair || !object(result)) return;
    const state: Repair = repairs.get(ctx) ?? { targets: new Set(), results: new Map() };
    if (result.error) {
        if (name === 'app_run_tests') state.refused = true;
        return;
    }
    if (name === 'app_run_tests') {
        recordVerification(state, args, result);
    } else if (name === 'app_list_tests' && args.status === 'issues') {
        recordListedIssues(state, result);
    } else if (changed || name === 'app_upsert_test' || name === 'app_save_test') {
        state.results.clear();
        state.refused = false;
    }
    repairs.set(ctx, state);
    const draft = visualDraft(ctx.draftWrap);
    if (draft && state.targets.size) draft.repairIds = state.targets;
}

function mayVerify(turn: BuilderTurn, ctx: BuildCtx) {
    if (!turn.modelEndedTurn && !turn.lastFinalized && turn.iter < ctx.iterationBudget) return false;
    if (turn.clientGone || turn.persistBroken || turn.heldChange || turn.reviewQuestions || turn.proposedPlan) return false;
    if (ctx.clientAbort.signal.aborted || ctx.res.writableEnded || ctx.beforeCall) return false;
    return ctx.toolNameSet.has('app_run_tests');
}

/** One check via the normal gates. The visual save gate checks its own
 * pending targets, including those from before the proposal was opened. */
export function repairCheck(turn: BuilderTurn, ctx: BuildCtx) {
    if (!ctx.contextPlan?.testRepair) return;
    if (!mayVerify(turn, ctx)) return;
    turn.testRepairRequested = true;
    const state = repairs.get(ctx);
    if (!state || state.refused) return;
    const draft = visualDraft(ctx.draftWrap);
    if (draft && !draft.errors.has('tests') && !state.more) return;
    const only = [...state.targets].filter(id => !state.results.has(id));
    if (!only.length && !state.more) return;
    const filter = state.more || only.length > MAX_FILTER ? { status: 'issues' } : { only };
    return { id: 'check_' + randomUUID(), type: 'function' as const,
        function: { name: 'app_run_tests', arguments: JSON.stringify({ ...filter, compact: true }) } };
}

/** A green subset cannot replace known failures on this revision. Count a
 * test at most once, even if it appeared in several overlapping reruns. */
export function finishRepair(turn: BuilderTurn, ctx: BuildCtx) {
    const state = repairs.get(ctx);
    if (!turn.testRepairRequested || !state || visualDraft(ctx.draftWrap)) return;
    const run = turn.testRun;
    if (!run || run.verdict !== 'passed') return;
    const statuses = new Map(state.results);
    for (const id of state.targets) if (!statuses.has(id)) statuses.set(id, 'not_run');
    const tests = [...statuses.values()].map(status => ({ status }));
    if (state.more || state.refused) turn.testRun = null;
    else if (tests.length && verdictOf(tests) !== 'passed') {
        turn.testRun = { verdict: verdictOf(tests), summary: summarise(tests), mutationsBefore: turn.mutatingToolCalls, failures: [] };
    }
}

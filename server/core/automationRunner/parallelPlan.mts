import { canJoinFirstRead } from '../../shared/automation/parallelRead.mts';
import { DEFAULT_STATUSES } from '../automationModel/httpOptions.mts';

type Step = { id?: string, type?: string, acceptedStatuses?: string, [key: string]: unknown };
type Parallel = { branches?: Step[][], joinMode?: string, failOnAnyBranchError?: boolean };
type Context = { cancelSignal?: AbortSignal, runPolicy?: { retry?: { then?: string } } };

/** The group owns the choice to continue after an error. Applying the run
 * default inside the branch would turn its failure into a successful join.
 * Preserve the old behaviour of imported, permissive groups. */
function groupPolicy(step: Parallel, ctx: Context) {
    if ((!step.joinMode && !step.failOnAnyBranchError) || ctx.runPolicy?.retry?.then !== 'continue') return {};
    return { runPolicy: { ...ctx.runPolicy, retry: { ...ctx.runPolicy.retry, then: 'stop_notify' } } };
}

export function parallelPlan(step: Parallel, ctx: Context) {
    const branches = Array.isArray(step.branches) ? step.branches : [];
    const scope = groupPolicy(step, ctx);
    if (step.joinMode === undefined || step.joinMode === 'all') {
        return { firstSuccess: false, branches, scope, accept: (_index: number) => {}, winner: () => -1 };
    }
    if (step.joinMode !== 'firstSuccess' || !canJoinFirstRead(branches)) {
        throw new Error('The first response requires one active HTTP GET in each of at least two parallel branches.');
    }

    // One attempt per endpoint. There must be no retry backoff or queued
    // request left to fire after a different branch has supplied the answer.
    const reads = branches.map(([read]) => [{
        ...read, retry: { max: 0 }, acceptedStatuses: read.acceptedStatuses ?? DEFAULT_STATUSES,
    }]);
    let index = -1;
    const controller = new AbortController();
    const parallelRead = controller.signal;
    const cancelSignal = ctx.cancelSignal ? AbortSignal.any([ctx.cancelSignal, parallelRead]) : parallelRead;
    return {
        firstSuccess: true, branches: reads, scope: { ...scope, parallelRead, cancelSignal },
        accept(i: number) {
            if (index >= 0) return;
            index = i;
            controller.abort();
        },
        winner: () => index,
    };
}

/**
 * An owner's explicit, metered model preview reads the pinned draft's real
 * data. It shares the dry-run walker and the job machinery, never a test
 * twin. A second allowlist immediately before dispatch keeps the execution
 * surface closed even when new kinds are added to ordinary dry runs.
 */
import { createRequire } from 'node:module';
import { isObject } from './mcpRunActionPolicy.mts';
import type { Obj, Step } from './mcpRunActionPolicy.mts';
import type { RunDeps } from './mcpRunHost.mts';
import type { StepResult } from './sequenceWalk.mts';
import { chargeBudgets, writeProgress } from './backgroundRunBudget.mts';
import { isShuttingDown } from './backgroundRunJob.mts';
import type { Job } from './backgroundRunJob.mts';
import { isLocalAnalysis } from './analytics/values.mts';
import { previewCoverage } from './mcpPreviewCoverage.mts';

const nodeRequire = createRequire(import.meta.url);
const { withUsageAttribution } = nodeRequire('./usageAttribution') as {
    withUsageAttribution: <T>(a: { actorUserId: string; runId: string }, fn: () => T) => T;
};

export function modelPreviewRequest(args: Obj): number | { error: string } | null {
    if (args.modelPreview === undefined) return null;
    if (args.testJob !== 'start' || args.dryRun !== true || !Number.isSafeInteger(args.expectVersion)) {
        return { error: 'modelPreview requires testJob start, explicit dryRun true and the saved expectVersion.' };
    }
    if (args.given !== undefined || args.mock !== undefined) {
        return { error: 'A real model preview reads the app as its owner. Omit given and mock, or use an isolated test.' };
    }
    const config = args.modelPreview;
    if (!isObject(config) || config.allowLiveModels !== true || Object.keys(config).length !== 2) {
        return { error: 'Explicit owner approval and a model step limit are required in modelPreview.' };
    }
    const max = config.maxModelSteps;
    if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1 || max > 50) {
        return { error: 'maxModelSteps must be a whole number from 1 to 50. Each step attempt can include provider retries and tool rounds.' };
    }
    return max;
}

const modelKind = (kind: unknown) => kind === 'ai_generate' || kind === 'ai_extract';

function permitted(step: Step, ctx: Obj) {
    if (ctx.dryRun !== true || step.writeTo !== undefined) return false;
    if (!modelKind(step.kind)) return step.kind === 'code' || step.kind === 'sanctions_screen' || isLocalAnalysis(step.kind);
    return step.webSearch !== true && step.publicWebQueries == null && step.datasets == null &&
        (step.knowledgeBaseIds == null || (Array.isArray(step.knowledgeBaseIds) && !step.knowledgeBaseIds.length));
}

/** The owner and version may have changed, in particular during a wait for quota. */
async function stillAllowed(job: Job, deps: RunDeps): Promise<boolean> {
    const { app, viewer, definitionVersion } = job.input;
    const fresh = await deps.getApp(app.id);
    if (!fresh || fresh.userId !== viewer.id || !deps.canWrite(fresh, viewer.id) || fresh.definitionVersion !== definitionVersion) return false;
    const row = await job.deps.store().getRun(app.id, job.jobId);
    if (row?.cancelRequested) job.cancelled = true;
    return row?.status === 'running' && !job.cancelled && !isShuttingDown() && (!job.deadline || deps.now() < job.deadline);
}

export function modelPreview(job: Job, deps: RunDeps, max: number) {
    const coverage = previewCoverage(max);
    const attribution = { actorUserId: job.input.viewer.id, runId: job.jobId };
    let stopped: string | null = null;
    function refuse(code: string): StepResult {
        stopped ??= code;
        return { ok: false, code, error: 'The read-only model preview cannot continue.', retryable: false };
    }
    async function progress() {
        job.progress.coverage = coverage.snapshot();
        await writeProgress(job, true);
    }
    // Loop sources and set_variable read data outside the step executor.
    const readData: RunDeps['readData'] = async (...args) => {
        if (stopped || !deps.readData || !await stillAllowed(job, deps).catch(() => false)) {
            refuse('preview_stale');
            return null;
        }
        return deps.readData(...args);
    };
    const executeStep: RunDeps['executeStep'] = async (app, model, step, ctx) => {
        if (stopped) return refuse(stopped);
        if (!permitted(step, ctx)) return refuse('preview_step_refused');
        const ai = modelKind(step.kind);
        const paid = ai && !(step.kind === 'ai_generate' && step.sourceBatches === true);
        if (paid && coverage.totals.modelAttempts >= max) return refuse('model_step_limit');
        const refusal = await chargeBudgets(job, step, isShuttingDown);
        if (refusal) return refusal;
        if (!await stillAllowed(job, deps).catch(() => false)) return refuse('preview_stale');
        if (paid) { coverage.totals.modelAttempts++; await progress(); }
        let result: StepResult = { ok: false };
        try {
            result = await withUsageAttribution(attribution, () =>
                deps.executeStep(app, model, step, { ...ctx, aiWebSearch: false, modelPreview: true }));
            return result;
        } finally {
            if (ai) {
                coverage.record(step, result);
                await progress();
            }
        }
    };
    // A detached summary does not need to look up potential bulk write targets.
    return { deps: { ...deps, executeStep, readData, previewWrite: undefined }, snapshot: coverage.snapshot, stopped: () => stopped };
}

/**
 * App Studio: the answer of a server step, and the status of a server step that runs as a job.
 * Mounted on the action-run router (routes/studioAppsRun.js) so it shares its gates.
 *
 *   GET /:id/actions/:actionId/step/jobs/:jobId   one step job: running, or done with the /step answer
 *
 * An Investigate AI step (usecases/ai/appStudioInvestigate) runs longer than any request may: /step
 * answers at once with `pending.jobId` and the browser asks here every few seconds. The same app
 * gate and action role gate as /step; only the person whose click started the job reads it, under
 * the app and action it ran in (jobs live in memory on the replica that runs them), anyone else
 * gets the same 404 as an unknown job. Running: { status: 'running', deadlineAt }; done:
 * { status: 'done', ...the /step answer } (stepAnswer, the one shape both routes answer with).
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; definition?: unknown; publishedDefinition?: unknown };
type JobReq = Request<{ id: string; actionId: string; jobId: string }>;

/** What a server step gave back (actionExecutor), or what an Investigate job ended with. */
export type StepOutcome = {
    ok: boolean; result?: unknown; error?: string; code?: string; limit?: number; used?: number;
    notes?: unknown; skipped?: unknown; retryable?: unknown; ref?: unknown; fieldErrors?: unknown;
} | null | undefined;

const sequence = nodeRequire('../appStudio/actionSequence') as {
    stepNotes: (result: StepOutcome) => Obj;
    stepFailureExtras: (result: StepOutcome) => Obj;
};

/** The answer of a server step, the same for /step and for a step job once it is done. */
export function stepAnswer(result: StepOutcome): Obj {
    if (result && result.ok) {
        // Step remarks (e.g. a modelTier formula that fell back) ride along only when there are any.
        return { ok: true, result: result.result ?? null, ...sequence.stepNotes(result) };
    }
    // Forward the executor's error code (e.g. quota_exceeded) so the client
    // can map it to actionable copy instead of the generic failure text.
    return {
        ok: false,
        error: (result && result.error) || 'Step failed',
        ...(result?.code ? { code: result.code, limit: result.limit, used: result.used } : {}),
        result: result?.result ?? null,
        ...sequence.stepFailureExtras(result),
    };
}

type JobOwner = { appId: string; actionId: string; viewerId: string };
type JobView = { state: string; outcome: unknown; deadlineAt: number | null };

/** The gates and the job registry the route reads; tests give their own app gate. */
export type StepJobDeps = {
    /** The app the caller may see, or null after answering (the same 404 for a foreign app as /step). */
    loadApp: (req: JobReq, res: Response) => Promise<App | null>;
    /** May the caller run this action (its role gate, as /step)? Answers the refusal itself when not. */
    mayRun: (req: JobReq, res: Response, app: App, userId: string) => Promise<boolean>;
    jobFor: (id: string, owner: JobOwner) => JobView | null;
};

/** The role the caller has in the app, the way /step reads it. */
async function viewerRole(req: JobReq, app: App, userId: string): Promise<string | null> {
    const { resolveAudienceContext } = nodeRequire('../auth/audience') as { resolveAudienceContext: (req: Request) => Promise<{ userGroups: unknown }> };
    const studioAppDataStore = nodeRequire('../stores/studioAppDataStore') as { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };
    const rlsGateway = nodeRequire('../appStudio/rlsGateway') as {
        resolveViewerRole: (app: App, userId: string, model: unknown, opts: { userGroups: unknown }) => Promise<string | null>;
    };
    const { userGroups } = await resolveAudienceContext(req as unknown as Request);
    const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
    return rlsGateway.resolveViewerRole(app, userId, meta?.model ?? null, { userGroups });
}

function runGate(): { loadVisibleApp: StepJobDeps['loadApp']; assertActionRoleAccess: (res: Response, def: unknown, actionId: string, role: string | null, opts: { isOwner: boolean }) => boolean } {
    return nodeRequire('./studioAppRunGate');
}

/** The product's gates (studioAppRunGate.js) and the job registry (investigateJobs.mts). */
export function defaultStepJobDeps(): StepJobDeps {
    return {
        loadApp: (req, res) => runGate().loadVisibleApp(req, res),
        mayRun: async (req, res, app, userId) => {
            const isOwner = app.userId === userId;
            const wantDraft = ['1', 'true'].includes(String(req.query?.draft ?? ''));
            const def = (isOwner && wantDraft) ? app.definition : app.publishedDefinition;
            return runGate().assertActionRoleAccess(res, def, req.params.actionId, await viewerRole(req, app, userId), { isOwner });
        },
        jobFor: (id, owner) => (nodeRequire('../usecases/ai/appStudioInvestigate/investigateJobs.mts') as { jobFor: StepJobDeps['jobFor'] }).jobFor(id, owner),
    };
}

async function jobStatus(req: JobReq, res: Response, deps: StepJobDeps): Promise<void> {
    const { sessionUser } = nodeRequire('../core/http/sessionUser') as { sessionUser: (req: Request) => { id: string } };
    const userId = sessionUser(req as unknown as Request).id;
    const app = await deps.loadApp(req, res);
    if (!app || !(await deps.mayRun(req, res, app, userId))) return;
    const job = deps.jobFor(req.params.jobId, { appId: app.id, actionId: req.params.actionId, viewerId: userId });
    if (!job) { res.status(404).json({ error: 'Job not found' }); return; }
    if (job.state !== 'done' || !job.outcome) { res.json({ status: 'running', deadlineAt: job.deadlineAt }); return; }
    res.json({ status: 'done', ...stepAnswer(job.outcome as StepOutcome) });
}

/** Mount the step-job route on the run router, behind its sign-in gate and job-status limiter. */
export function mountStepJobRoutes(router: Router, mw: { requireAuth: RequestHandler; jobStatusLimiter: RequestHandler }, deps: Partial<StepJobDeps> = {}): void {
    const { validate } = nodeRequire('../core/http/validate') as { validate: (schemas: Obj) => RequestHandler };
    const R = nodeRequire('./studio/appRuntimeSchemas') as { StepJobParams: unknown; DraftQuery: unknown };
    router.get('/:id/actions/:actionId/step/jobs/:jobId', mw.requireAuth, mw.jobStatusLimiter,
        validate({ params: R.StepJobParams, query: R.DraftQuery }),
        (req, res) => jobStatus(req as unknown as JobReq, res, { ...defaultStepJobDeps(), ...deps }));
}

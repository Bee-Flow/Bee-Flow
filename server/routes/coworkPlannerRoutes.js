// @typecheck strict
/**
 * The planner half of /api/cowork (routes/cowork.js mounts it on its own router, behind the same requireAuth):
 *
 *   POST /:id/plan/make → have Cowork draft the plan of this item from its brief and test it (usecases/coworkPlanner.mts).
 *                         A refusal (the item already has a plan, no brief, no automations, no model) is an ordinary
 *                         answer with its status. With { background: true } the answer is 202 with the job; its state
 *                         is then read on GET /:id/plan (`job`) and the item (`planJob`). Without it the answer is a
 *                         stream that follows the job: `progress` while the plan is drafted and tested, then `done` with
 *                         the plan as its owner now sees it, or `error` with a sentence and a code.
 *
 * The making is a JOB (usecases/coworkPlanJob.mts): it goes on when its caller leaves, a second start while it runs is
 * that job, and POST /:id/stop stops it. A new start after the instructions changed takes over from it.
 *
 * Ownership first, the same rule as every other plan route. Making a plan spends a model's time, so it is limited
 * per person, and it stands behind the switch of the automation module: a plan is an automation.
 *
 * Nothing is approved here. The plan that comes out waits on its card to be tried and approved. A making that fails, is
 * stopped or is cut off never turns a task that waits for its steps into one the AI does: the task keeps waiting and
 * says why under "Needs you" (usecases/coworkSetup.mts).
 */

const { validate } = require('../core/http/validate');
const { z, bodyOf } = require('../core/http/schemaParts');

// POST /:id/plan/make: nothing, or { fromRuns: true } to make the item's past runs routine, { replaceId } to make the
// steps of that plan again, { background: true } to answer at once with the job.
const PlanMakeBody = bodyOf({ replaceId: z.string().min(1).max(200).optional(), fromRuns: z.boolean({ error: 'fromRuns is true or false.' }).optional(),
    background: z.boolean({ error: 'background is true or false.' }).optional() }, 'Making a plan');
const { loadOwnedItem } = require('../usecases/coworkItems.mts');
const { perUserRateLimit } = require('../utils/perUserRateLimit');
const { openSse } = require('../core/http/sseHelpers');
const { requireModule } = require('../modules');
const { HttpError } = require('../core/http/errors');
const { briefHashOf, madeFromOther } = require('../core/cowork/plan/planBrief.mts');
const { startJob, followJob, jobViewOf, failureOf } = require('../usecases/coworkPlanJob.mts');
const { bestEffort, fallback } = require('../utils/bestEffort');

/** Mounted behind routes/cowork.js's requireAuth, which guarantees the session user. @param {import('express').Request} req */
const userIdOf = (req) => /** @type {NonNullable<Express.Session['user']>} */ (req.session.user).id;

/**
 * @typedef {{
 *   loadItem: typeof loadOwnedItem,
 *   planner: () => Pick<typeof import('../usecases/coworkPlanner.mts'), 'readyToPlan' | 'makePlan'>,
 *   plan: () => Pick<typeof import('../usecases/coworkPlan.mts'), 'planStateOf'>,
 *   tried: () => Pick<typeof import('../usecases/coworkPlanTryResult.mts'), 'triedResultOf'>,
 *   routine: () => Pick<typeof import('../usecases/coworkRoutine.mts'), 'hintsFor'>,
 *   orgOf: (req: import('express').Request, userId: string) => Promise<string | null>,
 *   makeLimit: import('express').RequestHandler<{ id: string }>,
 *   moduleGate: import('express').RequestHandler<{ id: string }>,
 *   record: typeof import('../usecases/coworkAudit.mts').recordCowork,
 *   spendLeft: (item: { id: string, userId: string, monthlyBudget?: number | null }) => Promise<void>,
 *   jobDeps: () => import('../usecases/coworkPlanJob.mts').JobDeps,
 *   setup: () => Pick<typeof import('../usecases/coworkSetup.mts'), 'setupStarted' | 'setupFailed'>,
 * }} PlannerRouteDeps
 */

const MAKES_PER_MINUTE = 4;
const FAILED = { error: 'The plan could not be made. Try again in a moment.', code: 'cowork_planner_failed' };

/** @returns {PlannerRouteDeps} */
const defaults = () => ({
    loadItem: loadOwnedItem,
    planner: () => require('../usecases/coworkPlanner.mts'),
    routine: () => require('../usecases/coworkRoutine.mts'),
    plan: () => require('../usecases/coworkPlan.mts'),
    tried: () => require('../usecases/coworkPlanTryResult.mts'),
    orgOf: (req, userId) => require('../core/llm/modelResolver').resolveEffectiveOrgId(req, { userId })
        .catch((/** @type {unknown} */ e) => fallback('routes/coworkPlannerRoutes:orgOf', e, null)),
    makeLimit: perUserRateLimit({ windowMs: 60_000, max: MAKES_PER_MINUTE, name: 'cowork-plan-make' }),
    moduleGate: requireModule('automation'),
    record: (...a) => require('../usecases/coworkAudit.mts').recordCowork(...a),
    spendLeft: (item) => require('../core/cowork/spendGate.mts').assertSpendLeft(item),
    setup: () => require('../usecases/coworkSetup.mts'),
    jobDeps: () => require('../usecases/coworkPlanJob.mts').jobDeps(),
});

/**
 * The plan this making replaces: the one the caller looked at. When the last making of this item stored another one
 * meanwhile (it was cut off, or its instructions changed while it went on), that is the one: its owner only asked for
 * the steps to be made again.
 * @param {{ planAutomationId?: string | null }} item
 * @param {string | undefined} asked
 * @param {{ automationId: string | null, kind: string } | null} last
 * @param {boolean} stale
 */
function replacedPlan(item, asked, last, stale) {
    const now = item.planAutomationId;
    if (!now || asked === now) return asked;
    return last?.kind === 'make' && last.automationId === now && (asked || stale) ? now : asked;
}

/**
 * @param {import('express').Router} router
 * @param {Partial<PlannerRouteDeps>} [overrides]
 */
function mountPlannerRoutes(router, overrides = {}) {
    const { loadItem, planner, plan, tried, routine, orgOf, makeLimit, moduleGate, record, spendLeft, setup, jobDeps } = { ...defaults(), ...overrides };

    /**
     * Start the making as a job (or find the one that runs): what it did to the item is kept by the job, whoever listens.
     * @param {import('express').Request} req
     * @param {Awaited<ReturnType<typeof loadOwnedItem>>} item
     * @param {{ replaceId?: string, userOrgId: string | null, prepared: { brief: string, modelId: string }, onProgress?: (p: any) => void }} how
     */
    const startMaking = async (req, item, { replaceId, userOrgId, prepared, onProgress }) => {
        const userId = userIdOf(req);
        await setup().setupStarted(item);
        // "Make it routine": the planner is told what the item's past runs did (usecases/coworkRoutine.mts).
        const hints = req.body?.fromRuns === true ? await routine().hintsFor(item) : null;
        return startJob({
            item, kind: 'make', briefHash: briefHashOf(item), onProgress,
            work: async (job) => {
                const made = await planner().makePlan({
                    item, prepared, replaceId, session: req.session, userOrgId, signal: job.signal, hints, jobId: job.jobId,
                    onProgress: job.onProgress, onAttached: job.onAttached, onTryId: job.onTryId,
                });
                // The trail (usecases/coworkAudit.mts): written here, once the plan exists.
                void record('cowork.plan_made', item.id, { userId, organizationId: userOrgId }, { automationId: made.automationId });
                return { summary: made.summary };
            },
            onFailed: ({ err, automationId, stopped }) => setup().setupFailed({ item: { ...item, planAutomationId: automationId ?? (replaceId ? item.planAutomationId : null) }, err, stopped }),
        }, jobDeps());
    };

    /**
     * The plan as its owner now sees it: of the item as it is now, with the plan the job stored.
     * @param {string} id
     * @param {string} userId
     * @param {string | null} automationId
     */
    const stateNow = async (id, userId, automationId) => {
        const { withTriedResult } = require('../usecases/coworkPlanTryResult.mts');
        const fresh = await loadItem(id, userId);
        const item = { ...fresh, planAutomationId: automationId ?? fresh.planAutomationId };
        return withTriedResult(await plan().planStateOf(item), item, tried().triedResultOf);
    };

    /** A making that is running already (from the instructions as they are) is the answer to a second start. @param {Awaited<ReturnType<typeof loadOwnedItem>>} item */
    const runningJob = async (item) => {
        const last = await jobDeps().jobs.getJob(item.id);
        return { last, running: last?.status === 'running' && (last.kind !== 'make' || last.briefHash === briefHashOf(item)) ? last : null };
    };

    /**
     * What a start may go on with: the making that runs already, or a checked readiness for a new one. A refusal throws.
     * @param {import('express').Request<{ id: string }>} req
     * @param {Awaited<ReturnType<typeof loadOwnedItem>>} item
     */
    const checked = async (req, item) => {
        const { last, running } = await runningJob(item);
        if (running?.kind === 'change') throw new HttpError(409, 'cowork_plan_making', 'Bee is working out a change of this assignment. Wait until it is done, or stop it.');
        if (running) return { running, start: null };
        const userOrgId = await orgOf(req, item.userId);
        const replaceId = replacedPlan(item, req.body?.replaceId, last, madeFromOther(item, item.planBriefHash));
        try {
            const prepared = await planner().readyToPlan({ item, userOrgId, replaceId });
            await spendLeft(item); // drafting a plan is AI too: it counts against the budgets (core/cowork/spendGate.mts)
            return { running: null, start: { replaceId, userOrgId, prepared } };
        } catch (err) {
            // A task that waits for its steps keeps waiting, and says why (usecases/coworkSetup.mts): never the AI by itself.
            await setup().setupFailed({ item, err });
            throw err;
        }
    };

    /**
     * The job of a checked start: the running one, or the one that starts now.
     * @param {import('express').Request<{ id: string }>} req
     * @param {Awaited<ReturnType<typeof loadOwnedItem>>} item
     * @param {Awaited<ReturnType<typeof checked>>} how
     * @param {(p: unknown) => void} [onProgress]
     */
    const jobOf = async (req, item, how, onProgress) => (how.running ? how.running : (await startMaking(req, item, { ...how.start, onProgress })).job);

    /**
     * Tell a stream how the job it followed ended.
     * @param {ReturnType<typeof openSse>} stream
     * @param {Awaited<ReturnType<typeof loadOwnedItem>>} item
     * @param {string} jobId
     * @param {Awaited<ReturnType<typeof followJob>>} ended
     */
    const tellEnd = async (stream, item, jobId, ended) => {
        if (ended?.jobId === jobId && ended.status === 'done') stream.send('done', { summary: ended.summary ?? '', state: await stateNow(item.id, item.userId, ended.automationId) });
        else stream.send('error', { error: jobViewOf(ended, item)?.error ?? FAILED.error, code: ended?.errorCode ?? FAILED.code });
    };

    router.post('/:id/plan/make', moduleGate, makeLimit, validate({ body: PlanMakeBody }), async (req, res) => {
        const item = await loadItem(req.params.id, userIdOf(req));
        const how = await checked(req, item);
        if (req.body?.background === true) return res.status(202).json({ job: jobViewOf(await jobOf(req, item, how), item) });

        // An answer that stays open: a stream with a heartbeat, so no gateway in between gives up on a quiet request.
        // A caller that leaves leaves the job alone.
        const stream = openSse(res, { heartbeat: true, flush: true });
        /** @param {unknown} progress */
        const onProgress = (progress) => { if (!stream.isGone()) stream.send('progress', progress); };
        try {
            const job = await jobOf(req, item, how, onProgress);
            const ended = await followJob(item.id, job.jobId, { onProgress, signal: stream.signal }, jobDeps());
            if (!stream.isGone()) await tellEnd(stream, item, job.jobId, ended);
        } catch (err) {
            bestEffort('routes/coworkPlannerRoutes:make', err);
            if (!stream.isGone()) stream.send('error', failureOf(err));
        } finally {
            stream.end();
        }
    });
}

module.exports = { mountPlannerRoutes };

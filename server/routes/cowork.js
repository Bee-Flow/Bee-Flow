// @typecheck
/** @typedef {import('zod').ZodString} ZodString */
/**
 * Cowork Routes — REST API for scheduled cowork and its execution history.
 *
 * GET    /              → list the user's cowork schedules
 * POST   /              → create one (pass `startNow` to also run it immediately)
 * PUT    /:id           → update
 * DELETE /:id           → delete (its history cascades)
 * POST   /:id/toggle    → pause / resume
 * POST   /:id/run-now   → force an immediate run
 * POST   /:id/stop      → stop what is on the go: the making of its steps, their test, or its run
 * GET    /:id/runs      → execution history, newest first
 * PUT    /:id/setup     → let the AI work it out every run, or back to the steps it had (./coworkSetupRoutes.js)
 * GET    /:id/stats     → the aggregate behind the figure cards
 * POST   /:id/runs/:runId/review → handle a run that asked for review (./coworkReviewRoutes.js)
 * GET, PUT, DELETE /:id/plan and POST /:id/plan/approve → the item's plan (./coworkPlanRoutes.js)
 *
 * An item is started by its clock (`triggerKind: 'schedule'`, the default) or by
 * an event (`triggerKind: 'app_event'` + `trigger: { provider, event, filter? }`,
 * today a new Gmail / Outlook mail). An event item needs an agent (and the
 * agent_routines gate that comes with one), has no nextRunAt, and owns a row in
 * automation_event_subscriptions that create / update / toggle / delete keep in
 * step (automation/subscriptionSync.js).
 *
 * Validation keeps the schedule vocabulary of the old /api/ai-tasks (same
 * limits), so a payload built for that route is valid here too.
 *
 * ── What a caller may send ──────────────────────────────────────────
 *
 * One `.strict()` zod schema per body and one for the run-history query, so a
 * key this API does not know is refused by name. The callers are the Work
 * composer and edit form in agent-hub and ComposeCowork in the Expo app; what
 * they send stays valid. What the schemas closed:
 *
 *   - daysOfWeek kept whatever read as a weekday after `slice(0, 3)` and
 *     dropped the rest in silence. `["ma", "di"]` (Dutch) became no days at
 *     all, so "daily, on Monday and Tuesday" ran EVERY day, and without a
 *     repeatInterval it became a one-off. An entry that is not a weekday is
 *     refused now; the token or the English name (`mon`, `Monday`, `tues`)
 *     is accepted as before. An empty list still means "no day restriction".
 *   - `startNow` fired only for a literal `true`, so `"true"` was a 200 that
 *     started nothing, and a repeating item's first run came an interval late.
 *     It is a JSON boolean now, like `isActive` on an update.
 *   - enabledApps dropped entries that were not text: `[7]` stored "may use
 *     no apps". A non-string entry is refused; blanks and duplicates are
 *     still cleaned.
 *   - nextRunAt went to a TIMESTAMPTZ column as given: `'tomorrow'` was a 500,
 *     and a time without an offset was read in the database's zone. It is an
 *     ISO timestamp with an offset (what toISOString() sends) now.
 *   - timeOfDay took any two digits: `25:99` ended up in the schedule's
 *     description to the model. It is a real 24-hour time now.
 *   - The run history clamped `?limit=` to 1..100 and read junk as 25; an
 *     out-of-range or misspelled parameter is refused.
 *   - An update could blank a title or prompt; both need text now.
 *
 * modelTier stays open text: the tier names are configuration (the
 * chat_model_tiers map and each org's custom tiers), not a list this file
 * can know. POST /compose keeps its deliberate fallback for an unknown
 * timezone (a bad clock hint must not block composing), but a timezone that
 * is not text is refused.
 */

const express = require('express');
const { HttpError } = require('../core/http/errors');
const router = express.Router();
const { validate } = require('../core/http/validate');
const coworkStore = require('../stores/coworkStore');
const agentStore = require('../stores/agentStore');
const configStore = require('../stores/configStore');
const { runNow } = require('../core/cowork/coworkRunner');
const { userHasBetaFeature } = require('../core/entitlements/betaFeatures');
const { requireAuth } = require('../auth/permissions');
const { bestEffort, fallback } = require('../utils/bestEffort');
const { CreateBody, UpdateBody, DeleteQuery, NoBody, ComposeBody, RunsQuery, isKnownTimezone } = require('./coworkSchemas');
const { mountReviewRoutes, withReviewCounts, reviewCountOf } = require('./coworkReviewRoutes');
const { mountPlanRoutes } = require('./coworkPlanRoutes');
const { mountPlannerRoutes } = require('./coworkPlannerRoutes');
const { mailTriggers, assertTriggerUsable, newItemFields, syncNewEventItem, discardSetup, planTriggerUpdate, moveOnBeforeResume, startNowRun } = require('../usecases/coworkTrigger');
const { heldForSetup } = require('../core/cowork/taskSetup.mts');
const { isRunning } = require('../core/cowork/runState.mts');
const { changedPause, pauseState, toggled } = require('../usecases/coworkPause.mts');
const { stopWork } = require('../usecases/coworkStop.mts');
const { withPlanJobs, planJobOf } = require('../usecases/coworkItemState.mts');

const DEFAULT_MAX_SCHEDULES = 10;

async function getMaxSchedules() {
    // Shares the ai_tasks ceiling: it is the same "how much unattended work may
    // one user queue" budget, and having two knobs for one concern invites drift.
    const limit = await configStore.getConfig('ai_tasks_max_per_user');
    return (typeof limit === 'number' && limit > 0) ? limit : DEFAULT_MAX_SCHEDULES;
}

/**
 * Resolve + authorise an agent link. Returns undefined for "don't touch".
 * @param {string} userId
 * @param {Express.Session} session
 */
async function resolveAgentId(agentId, userId, session) {
    if (agentId === undefined) return undefined;
    if (agentId === null || agentId === '') return null;
    const allowed = await userHasBetaFeature(userId, 'agent_routines', session).catch(() => false);
    if (!allowed) {
        const err = new Error('Running Cowork items as an agent is not enabled for this account');
        err.statusCode = 403;
        throw err;
    }
    const agent = await agentStore.getAgent(agentId);
    if (!agent || !(await require('../core/cowork/coworkAgentAccess.mts').canRunCoworkAgent(agent, userId))) {
        const err = new Error('Agent not found or not available to you');
        err.statusCode = 403;
        throw err;
    }
    return agent.id;
}

// Load a schedule and assert the caller owns it (404 / 403).
const { loadOwnedItem: loadOwned, creationError } = require('../usecases/coworkItems.mts');

/**
 * @param {string} _label
 */
function fail(res, err, _label) {
    if (err.statusCode >= 400 && err.statusCode < 500) throw new HttpError(err.statusCode, 'cowork_refused', err.message); // the guards' caller-written message
    throw err; // anything else: the terminal handler logs it and answers a generic 500
}

/**
 * CW-06 — "Running since 08:00:04".
 *
 * `currentRunStartedAt` comes from the open history row (cowork_runs WHERE finished_at IS NULL); the Expo app reads this payload, so nothing in it is renamed.
 *
 * Null is the normal value: a schedule that is not running has nothing open.
 * The open row is deliberately the source and not `lastStatus === 'running'`: those two diverge as soon as reapStaleRuns clears a stuck attempt.
 * @param {string | null} startedAt
 */
function withCurrentRun(schedule, startedAt) {
    schedule.currentRunStartedAt = startedAt || null;
    schedule.running = isRunning(schedule); // the one answer to "is it on the go" (core/cowork/runState.mts)
    return schedule;
}

require('./coworkHookRoutes').mountHookRoutes(router); // POST /hooks: open, its bearer token is the credential
router.use(requireAuth);
require('./coworkAuditRoutes').mountAuditRoutes(router); // the trail of every change, and GET /:id/audit
require('./coworkSideRoutes').mountSideRoutes(router); // GET /needs-you, GET/PUT /shield/:orgId (no item id)

// GET / — every schedule, newest first, enriched with the linked agent's
// name/avatar so the overview can render a row without an extra round-trip.
router.get('/', async (req, res) => {
    try {
        const userId = req.session.user.id;
        const schedules = await coworkStore.getSchedules(userId);

        const agentIds = Array.from(new Set(schedules.map(s => s.agentId).filter(Boolean)));
        if (agentIds.length > 0) {
            const agentMap = new Map();
            await Promise.all(agentIds.map(async (id) => {
                try {
                    const a = await agentStore.getAgent(id);
                    if (a) agentMap.set(id, { name: a.name, avatar: a.avatar || a.config?.avatar || '🤖' });
                } catch (err) { bestEffort('routes/cowork:anon', err); /* missing agent → leave unenriched */ }
            }));
            for (const s of schedules) {
                const a = s.agentId && agentMap.get(s.agentId);
                if (a) Object.assign(s, { agentName: a.name, agentAvatar: a.avatar });
            }
        }

        // One query for all open runs of this user, not one query per row.
        const openRuns = await coworkStore.getOpenRunStarts(userId).catch((e) => fallback('routes/cowork:anon#2', e, {}));
        for (const s of schedules) withCurrentRun(s, openRuns[s.id]);
        await withPlanJobs(schedules, userId); // the steps of which of them are being made
        await withReviewCounts(schedules, userId); // the same for the runs that wait for review

        const { planStepTypes } = require('../core/cowork/plan/coworkStepList.mts');
        const stepTypes = planStepTypes().filter((type) => type !== 'code' || require('../automation/codeSandbox').isAvailable());
        res.json({ schedules, maxSchedules: await getMaxSchedules(), stepTypes });
    } catch (err) {
        fail(res, err, 'List');
    }
});

// POST / — create. `startNow` fires the first run immediately instead of
// waiting for the next 60s tick.
// Reuse Idempotency-Key only for retries of one confirmation. A repeat gets
// 409 cowork_already_created with details.id while the original still exists.
router.post('/', validate({ body: CreateBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const { agentId, startNow } = req.body;
        const norm = req.body;
        const resolvedAgentId = await resolveAgentId(agentId, userId, req.session);
        const isEvent = norm.triggerKind === 'app_event';
        const trigger = isEvent ? (norm.trigger ?? null) : null;
        if (isEvent && trigger) await assertTriggerUsable(userId, { ...trigger, filter: trigger.filter ?? null });

        const key = req.get('Idempotency-Key');
        const max = await getMaxSchedules();
        if (await coworkStore.getScheduleCount(userId) >= max) {
            throw await creationError(userId, key, max);
        }

        const setup = await require('../usecases/coworkSetup.mts').initialSetup({ userId, organizationId: req.session.user.organizationId ?? null }, norm.setup);
        const schedule = await coworkStore.createSchedule({ ...newItemFields(userId, norm, resolvedAgentId, trigger), initialSetup: setup }, key);
        if (!schedule) throw await creationError(userId, key);
        if (isEvent) await syncNewEventItem(schedule);
        if (startNow === true && !heldForSetup(schedule)) await startNowRun(schedule, norm);

        res.json(schedule);
    } catch (err) {
        fail(res, err, 'Create');
    }
});

// PUT /:id — update
router.put('/:id', validate({ body: UpdateBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const existing = await loadOwned(req.params.id, userId);

        const { title, prompt, modelTier, agentId } = req.body;
        const norm = req.body;
        const resolvedAgentId = await resolveAgentId(agentId, userId, req.session);
        const plan = await planTriggerUpdate({ existing, body: norm, resolvedAgentId, userId, session: req.session, resolveAgentId });

        await moveOnBeforeResume(existing, norm);
        const expected = plan.patch.isActive !== undefined || plan.patch.inactiveReason !== undefined ? pauseState(existing) : undefined;
        const ok = await coworkStore.updateSchedule(req.params.id, {
            title, prompt, modelTier,
            timezone: norm.timezone,
            enabledApps: norm.enabledApps, monthlyBudget: norm.monthlyBudget,
            ...(resolvedAgentId !== undefined ? { agentId: resolvedAgentId } : {}),
            ...plan.patch,
        }, expected);
        if (expected && !ok) throw changedPause();
        if (plan.syncs) await mailTriggers().syncCoworkMailTrigger(await coworkStore.getSchedule(req.params.id));
        res.json({ success: ok, triggerKind: plan.kind, trigger: plan.trigger });
    } catch (err) {
        fail(res, err, 'Update');
    }
});

// GET /mail-providers — the mail apps (gmail, msgraph) this user has connected, so
// the "when a new email arrives" settings only offer what a save would accept.
// Before /:id, or it would be read as an item id.
router.get('/mail-providers', async (req, res) => {
    res.json({ providers: await mailTriggers().connectedMailProviders(req.session.user.id) });
});

// GET /:id — one schedule. Exists so the notification a finished run produces
// can work out where to continue: the agent + conversation it ran in, or
// nothing, which means plain direct chat.
router.get('/:id', async (req, res) => {
    try {
        const schedule = await loadOwned(req.params.id, req.session.user.id);
        const startedAt = await coworkStore.getOpenRunStart(req.params.id).catch((e) => fallback('routes/cowork:anon#3', e, null));
        res.json({ ...withCurrentRun(schedule, startedAt), planJob: await planJobOf(schedule), openReviewCount: await reviewCountOf(req.params.id) });
    } catch (err) {
        fail(res, err, 'Get');
    }
});

// DELETE /:id — delete the schedule and, by cascade, its history
router.delete('/:id', validate({ query: DeleteQuery }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const existing = await loadOwned(req.params.id, userId);
        if (req.query.onlySetup === 'true') return res.json({ success: await discardSetup(existing) });
        // The subscription row holds the remote Graph id: revoke before the cascade drops it.
        if (existing.triggerKind === 'app_event') await mailTriggers().revokeCoworkMailTrigger(existing.id);
        res.json({ success: await coworkStore.deleteSchedule(req.params.id) });
    } catch (err) {
        fail(res, err, 'Delete');
    }
});

// POST /:id/toggle — pause / resume
router.post('/:id/toggle', validate({ body: NoBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const existing = await loadOwned(req.params.id, userId);
        const next = !existing.isActive;
        const isEvent = existing.triggerKind === 'app_event';
        // Check the same agent and mailbox as a resume from the list. Pausing never needs them.
        if (isEvent && next) await planTriggerUpdate({ existing, body: { isActive: true }, resolvedAgentId: undefined, userId, session: req.session, resolveAgentId });
        const now = await toggled(existing);
        // Pause deletes the subscription (a mail's, with the Graph one; a folder's), resume makes a fresh one.
        if (isEvent || existing.triggerKind === 'file') await mailTriggers().syncCoworkMailTrigger({ ...existing, isActive: now.isActive });
        res.json({ success: true, ...now });
    } catch (err) {
        fail(res, err, 'Toggle');
    }
});

// POST /:id/run-now — force an immediate run
router.post('/:id/run-now', validate({ body: NoBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const existing = await loadOwned(req.params.id, userId);
        // A mail trigger runs on a mail; without one the agent has nothing to read.
        if (existing.triggerKind === 'app_event') {
            throw new HttpError(400, 'run_now_not_supported', 'This assignment runs when new mail arrives; it cannot be started by hand.');
        }
        if (isRunning(existing)) throw new HttpError(400, 'cowork_running', 'This assignment is running already.');
        // Its steps are not approved and its owner did not say the AI may do it: nothing runs for real yet.
        if (heldForSetup(existing)) throw new HttpError(409, 'cowork_waits_for_steps', 'This assignment waits for you: approve its steps first, or let Bee work it out every run.');

        // Claimed before the answer, run in the background: a run can take minutes.
        if (!await runNow(existing)) throw new HttpError(400, 'cowork_running', 'This assignment is running already.');

        res.json({ success: true, message: 'Cowork started. The result arrives in your notifications.' });
    } catch (err) {
        fail(res, err, 'Run-now');
    }
});

// POST /:id/stop — stop what is on the go now (usecases/coworkStop.mts).
router.post('/:id/stop', validate({ body: NoBody }), async (req, res) => {
    try {
        const existing = await loadOwned(req.params.id, req.session.user.id);
        res.json(await stopWork(existing));
    } catch (err) {
        fail(res, err, 'Stop');
    }
});

// POST /compose — turn a spoken-language brief into a cowork spec.
// Read-only: it creates nothing, so the client can show what it worked out
// before the user commits. The agent list comes from the server, never the
// client, and is only offered when the beta that allows agent-linked cowork is
// on — otherwise the model could pick an agent the create call would 403 on.
router.post('/compose', validate({ body: ComposeBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const { brief } = req.body;
        const timezone = req.body.timezone && isKnownTimezone(req.body.timezone)
            ? req.body.timezone
            : 'Europe/Amsterdam';

        let agents = [];
        const canUseAgents = await userHasBetaFeature(userId, 'agent_routines', req.session).catch(() => false);
        if (canUseAgents) {
            try {
                // Every agent the create call would accept (resolveAgentId): the own ones and the ones shared with
                // this person, never a system agent, so a named agent is found and a pick never ends in a refusal.
                const { coworkAgentsFor, canRunCoworkAgent } = require('../core/cowork/coworkAgentAccess.mts');
                const orgId = req.session.user.organizationId ?? null;
                agents = await coworkAgentsFor(userId, {
                    getAgents: (id) => agentStore.getAgents(id),
                    getPublished: async () => agentStore.getPublishedAgentsForUser(await require('../auth/audience').resolveUserGroups(userId), orgId),
                    canRun: (agent, id) => canRunCoworkAgent(agent, id),
                });
            } catch (err) { fallback('routes/cowork:anon#4', err); /* compose still works without agents */ }
        }

        const { composeCowork } = require('../core/cowork/coworkCompose');
        const { resolveEffectiveOrgId } = require('../core/llm/modelResolver');
        const userOrgId = await resolveEffectiveOrgId(req, { userId }).catch((e) => fallback('routes/cowork:anon#5', e, null));
        const spec = await composeCowork({ brief, agents, timezone, userId, userOrgId });
        // The agents the confirm card may offer under "Change": the same ones the composer could pick from.
        res.json(agents.length ? { ...spec, agentChoices: agents.map((a) => ({ id: a.id, name: a.name })) } : spec);
    } catch (err) {
        fail(res, err, 'Compose');
    }
});

// GET /:id/runs — execution history, newest first
router.get('/:id/runs', validate({ query: RunsQuery }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        await loadOwned(req.params.id, userId);
        const { limit, offset } = req.query;
        const [runs, total] = await Promise.all([
            coworkStore.listRuns(req.params.id, { limit, offset }),
            coworkStore.getRunCount(req.params.id),
        ]);
        // What each run cost in AI (usecases/coworkCosts.mts): the history never fails on it. Each tool a run used carries
        // what a person calls it and what it does (usecases/coworkRunWords.mts), so no screen shows a raw tool name.
        const costed = await require('../usecases/coworkCosts.mts').withRunCosts(req.params.id, runs, coworkStore);
        // `plain`: how each run ended in its owner's words (the step and the cause); the raw error stays beside it.
        const words = require('../usecases/coworkRunWords.mts');
        const locale = await require('../core/cowork/failureNotice.mts').localeOfUser(userId);
        res.json({ runs: await words.withPlainWords(req.params.id, words.withToolWords(costed), { locale }), total });
    } catch (err) {
        fail(res, err, 'Runs');
    }
});

mountReviewRoutes(router); // POST /:id/runs/:runId/review
require('./coworkSetupRoutes').mountSetupRoutes(router); // PUT /:id/setup
mountPlanRoutes(router); // GET, PUT, DELETE /:id/plan and POST /:id/plan/approve
mountPlannerRoutes(router); // POST /:id/plan/make

// GET /:id/stats — the figures behind the four cards (CW-11).
//
// Ownership-checked in exactly the same way as /:id/runs, and for the same
// reason: this is a statement about what happened to someone else's mail and calendar. No result text, counts only.
//
// Three of the four cards can be drawn with this. "Cost this month"
// NOT: the run path does not record tokens or costs (CW-12), and inventing a euro figure is worse than omitting a card — so there is
// deliberately no empty cost field in this answer that could accidentally be rendered as € 0.00.
router.get('/:id/stats', async (req, res) => {
    try {
        const userId = req.session.user.id;
        const schedule = await loadOwned(req.params.id, userId);
        const stats = await coworkStore.getRunStats(req.params.id);
        res.json({
            ...stats,
            // What this item's runs cost in AI this calendar month, per currency (null: it could not be read).
            costThisMonth: await require('../usecases/coworkCosts.mts').monthCostOf(userId, req.params.id, coworkStore),
            // Lifetime, from the schema itself: survives the retention sweep that
            // shrinks `total` after 90 days. "Run 42 times" should be THIS number,
            // not the number of stored rows.
            runCount: schedule.runCount ?? 0,
            // "sinds 8 juli".
            createdAt: schedule.createdAt ?? null,
        });
    } catch (err) {
        fail(res, err, 'Stats');
    }
});

module.exports = router;

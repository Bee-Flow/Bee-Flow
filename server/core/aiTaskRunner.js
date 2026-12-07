// @typecheck
/**
 * AI Task Runner — the execution engine behind Cowork schedules.
 *
 * coworkRunner.js polls cowork_schedules every 60 seconds and hands each due
 * schedule to `executeTask` here, which runs it via the LLM (non-streaming)
 * and delivers the result as a notification. A schedule with an agent runs
 * through that agent's full runtime.
 *
 * Runs use the owner's connected integrations (Gmail, Calendar, Drive, etc.)
 * by resolving their active session from the DB.
 *
 * The old `ai_tasks` table (prompt tasks and agent schedules) has no poller of
 * its own any more: both moved to Cowork (migrations/prompt-tasks-to-cowork-
 * 2026-08 and agent-tasks-to-cowork-2026-10).
 */

const { featureModule } = require('./featureModules');
const { utcOffsetString } = require('./llm/clock');
const { resolveModelForTier, resolveEffectiveOrgId, getTierConfig, TIER_DEFAULTS } = require('./llm/modelResolver');
const { getProviderForModel } = require('./aiAgent');
const { getAdapter } = require('./providers');
const { pool } = require('../db');
const terminationStore = require('../stores/terminationStore');
const { sanitizeError } = require('./privacy/errorSanitizer');
const log = require('../telemetry/log');
const { createUsageAccumulator } = require('./providers/usageNormalizer');
// The run id of the ledger row and the one usage row per run (aiTaskRunnerUsage.js).
const { SOURCE, logRunUsage } = require('./aiTaskRunnerUsage');

const { executeAgentRun } = require('./cowork/agentScheduleRun');
const { runPromptToolLoop, promptRunOutcome, MAX_TOOL_ITERATIONS } = require('./cowork/promptTaskLoop');
const { NOTIFICATION, isRepeating, endOneOff } = require('./cowork/runShared.mts');
const { NO_LEASE } = require('./cowork/runLease.mts');
const { failRun } = require('./cowork/failRun.mts');
/** The same failure path; a plan run's store is the Cowork store, which has what it needs. */
const failPlanRun = /** @type {import('./cowork/planRun.mts').PlanRunDeps['failRun']} */ (/** @type {unknown} */ (failRun));
const { startRunDeadline } = require('./cowork/runDeadline.mts');
const { claimAttempt, closeHeldRow } = require('./cowork/runClaim.mts');
const { executePlanRun } = require('./cowork/planRun.mts');
const { withinRunApps } = require('./cowork/runApps.mts');
const { fallback, bestEffort } = require('../utils/bestEffort');

/** @type {Record<string, string>} */
const REPEAT_WORDS = {
    hourly: 'every hour',
    daily: 'every day',
    weekdays: 'every weekday',
    weekly: 'every week',
    biweekly: 'every two weeks',
    monthly: 'every month',
    quarterly: 'every quarter',
    yearly: 'every year',
};

/** @type {Record<string, string>} */
const DOW_WORDS = {
    sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday',
    thu: 'Thursday', fri: 'Friday', sat: 'Saturday',
};

/**
 * State this run's own schedule in plain words.
 *
 * Without it the model only knows it is "a scheduled task" — not that the
 * repeat the brief asks for is already in place. Faced with "every morning,
 * send me X" it would do the work and then append a caveat explaining that it
 * cannot repeat itself and that the user should go set up a recurring
 * automation — advice for something the user had already done, on every single
 * run. Telling it the schedule removes the reason to guess.
 */
function describeTaskSchedule(task) {
    /** @type {string[]} */
    const parts = [];
    const days = Array.isArray(task.daysOfWeek) && task.daysOfWeek.length > 0
        ? task.daysOfWeek.map(d => DOW_WORDS[String(d).toLowerCase().slice(0, 3)]).filter(Boolean)
        : null;

    if (days && days.length > 0) {
        parts.push(`This task runs automatically on ${days.join(', ')}`);
    } else if (task.repeatInterval && REPEAT_WORDS[task.repeatInterval]) {
        parts.push(`This task runs automatically ${REPEAT_WORDS[task.repeatInterval]}`);
    } else {
        return 'This is a one-time run that the user scheduled deliberately.';
    }

    if (task.timeOfDay) parts.push(`at ${task.timeOfDay}`);
    return `${parts.join(' ')} — the repeat is already set up and will keep running without any further action.`;
}

/**
 * Build a minimal system prompt for task execution; `hasWebSearch`: the run's tools include agent_search.
 * @param {string} toolHint
 */
function buildTaskSystemPrompt(task, toolHint, hasWebSearch = false) {
    // Compute "Now:" in the task's timezone with explicit offset. The long
    // weekday format stays (a scheduled task reasons about "next Tuesday");
    // the seconds went, for the same reason as everywhere else (core/llm/
    // clock.js): a prompt that changes every second is never a cache hit.
    const tz = task.timezone || 'Europe/Amsterdam';
    /** @type {string} */
    let nowStr;
    try {
        const now = new Date();
        // Format: "Tuesday, April 8, 2026, 15:12"
        const datePart = now.toLocaleString('en-US', {
            timeZone: tz,
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
            hour: '2-digit', minute: '2-digit',
            hour12: false,
        });
        nowStr = `${datePart} (UTC${utcOffsetString(now, tz)}, ${tz})`;
    } catch (_) {
        nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
    }

    return `You are BeeFlow AI Task Runner — executing a scheduled task on behalf of a user.
Your job is to complete the task described below concisely and deliver actionable results.

## This run's schedule
${describeTaskSchedule(task)}

## Guidelines
- Be concise and structured. Use bullet points, headings, and numbered lists.
- Focus on the most important, relevant information.
${hasWebSearch
        ? '- If the task needs current or outside information, search the web with agent_search (read_url to open a page) before you answer.'
        : '- This run has no web search. If the task needs current or outside information (news, prices, recent events), do not fill it in from memory: deliver what the available tools give you and say in one line which part needs web search, which this run does not have.'}
- Do NOT ask follow-up questions — this runs unattended.
- Include sources/links when available.
- Use the user's connected integrations when relevant to the task.
- IMPORTANT: The current time shown below is in the USER'S local timezone. Use this time for all time references.
- Deliver ONLY the result. The user set this schedule up themselves and sees it
  in Bee Flow, so never add closing notes about how often this runs, never say
  you cannot repeat or reschedule yourself, and never suggest creating a
  recurring automation or reminder. No meta-commentary about scheduling or
  about this being a single run; a data source this run lacks may be named in one line.
${toolHint ? '\n' + toolHint : ''}

Now: ${nowStr}`;
}

/**
 * Resolve the user's active session from the PostgreSQL session store.
 * Returns a session-like object with oauthProvider, accessToken, refreshToken.
 */
async function resolveUserSession(userId) {
    try {
        const { rows } = await pool.query(
            `SELECT sess FROM user_sessions 
             WHERE sess::jsonb -> 'user' ->> 'id' = $1
             AND expire > NOW()
             ORDER BY expire DESC LIMIT 1`,
            [userId]
        );
        if (rows.length === 0) {
            log.info(`[AITaskRunner] No active session found for user ${userId}`);
            return null;
        }
        const sess = typeof rows[0].sess === 'string' ? JSON.parse(rows[0].sess) : rows[0].sess;
        return sess;
    } catch (err) {
        log.error(`[AITaskRunner] Session lookup error for user ${userId}:`, /** @type {Error} */ (err).message);
        return null;
    }
}

/**
 * Execute one Cowork schedule.
 *
 * Three execution modes:
 *   - Its plan (`task.planId` set): the approved plan runs on the automation
 *     runner, see core/cowork/planRun.mts.
 *   - A plain prompt (`task.agentId == null`): inline LLM loop with the
 *     user's integration tools, no agent context.
 *   - Run as an agent (`task.agentId` set): dispatch through the full agent
 *     runtime so the agent's system prompt, attached skills, knowledge bases,
 *     guardrails, memory, and integrations all participate. Result lands in a
 *     persistent conversation thread on that agent.
 *
 * `store` is the persistence side of a run — markRunning / markCompleted /
 * markError / advanceSchedule / updateTask. It is coworkStore, which opens a
 * history row per attempt; a test hands in a fake.
 *
 * `trigger` (agent runs only): the run was started by an event, see core/cowork/mailTriggerRun.mts.
 *
 * `due`: the scheduler tick started this run for a due moment; the claim then
 * also requires that the schedule is still due (stores/coworkStore.js markRunning).
 *
 * `maxMs`: this run's own time limit; without it the configured one
 * (COWORK_RUN_MAX_MINUTES, ./cowork/runDeadline.mts).
 *
 * `claimed`: the row this start claimed before (Run now). `lease`: what it holds while it runs
 * (./cowork/runLease.mts), asked before everything that reaches outside.
 */
/**
 * Does this run follow the item's plan? Not a run a new mail started, and not when the plan was taken off since the
 * tick read the item: it is read again. Only the Cowork store has plans (the older task store never hands a planId),
 * hence the optional call.
 * @param {CoworkTask} task
 * @param {unknown} trigger
 * @param {{ getApprovedPlan?: (id: string) => Promise<unknown> }} store
 */
async function followsPlan(task, trigger, store) {
    // An event or a mail a plan starts on hands its data as `trigger.plan` (./cowork/eventRun.mts, mailTriggerRun.mts).
    return !!(task.planId && (!trigger || /** @type {{ plan?: boolean }} */ (trigger).plan === true) && await store.getApprovedPlan?.(task.id));
}

/**
 * A run that is not the item's prompt or agent: one that follows the item's approved plan (./cowork/planRun.mts), or
 * a start the item cannot carry out any more (its plan was taken off after the event's claim; a plain prompt does not
 * read an event), whose claimed row closes now instead of when the reaper finds it. Answers whether it was one.
 * @param {CoworkTask} task
 * @param {Parameters<typeof executePlanRun>[1] & { trigger: unknown, store: Parameters<typeof closeHeldRow>[0] }} how
 */
async function ranElsewhere(task, how) {
    const { store, trigger } = how;
    if (await followsPlan(task, trigger, store)) {
        // The plan is what its owner approved. A run a new mail started is no plan run.
        await executePlanRun(task, how, { failRun: failPlanRun, advance: advanceAfterTaskRun, NOTIFICATION });
        return true;
    }
    const event = /** @type {{ plan?: boolean, runId?: string | null } | null} */ (trigger);
    if (!event || (event.plan !== true && task.agentId)) return false;
    await (event.plan === true
        ? closeHeldRow(store, task, event.runId, 'Its plan was taken off before this run started.', 'plan_refused')
        : closeHeldRow(store, task, event.runId, 'This task has no agent or plan to act on what started this run.'));
    return true;
}

// The least a scheduled run may answer: it writes a briefing, a draft or a report.
const SCHEDULED_MIN_MAX_TOKENS = 8192;

/**
 * The cap and temperature a scheduled run uses: its tier as the admin set it
 * (getTierConfig), the built-in default where that cannot be read, the cap at
 * least SCHEDULED_MIN_MAX_TOKENS and within the model's ceiling
 * (./llm/outputBudget.mts). An unknown tier runs as `thinking`, as before.
 * @param {{ modelTier?: string | null, userId?: string | null }} task
 * @param {{ modelId: string, userOrgForTier?: string | null }} run
 * @returns {Promise<{ maxTokens: number, temperature?: number }>}
 */
async function scheduledTierSettings(task, run) {
    const known = task.modelTier && (TIER_DEFAULTS[task.modelTier] || task.modelTier.startsWith('custom:'));
    const tierName = known ? /** @type {string} */ (task.modelTier) : 'thinking';
    /** @type {{ maxTokens?: number, temperature?: number }} */
    let cfg = TIER_DEFAULTS[tierName] || TIER_DEFAULTS.thinking || {};
    if (typeof getTierConfig === 'function') {
        try {
            cfg = { ...cfg, ...(await getTierConfig(tierName, { userOrgId: run.userOrgForTier || null, userId: task.userId || null })) };
        } catch (e) { fallback('core/aiTaskRunner:scheduledTierSettings', e); }
    }
    const { outputBudget } = require('./llm/outputBudget.mts');
    return { maxTokens: outputBudget(run.modelId, cfg.maxTokens ?? SCHEDULED_MIN_MAX_TOKENS, { floor: SCHEDULED_MIN_MAX_TOKENS }), temperature: cfg.temperature };
}

async function executeTask(task, { manual = false, store = require('../stores/coworkStore'), trigger = null, due = false, maxMs = undefined, claimed = /** @type {string | null} */ (null), lease = NO_LEASE } = {}) {
    if (await ranElsewhere(task, { manual, store, due, trigger, claimed, lease })) return;
    if (task.agentId) {
        // Same reason as buildTaskSystemPrompt's schedule section: an agent
        // that doesn't know the repeat is already in place tends to close
        // every run by advising the user to set one up.
        return executeAgentRun(task, { manual, store, trigger, due, maxMs, claimed, lease }, {
            scheduleText: describeTaskSchedule(task) + await require('./cowork/sinceLastTime.mts').sinceLine(task), resolveUserSession, isRepeating, failRun, NOTIFICATION,
        });
    }
    const startTime = Date.now();
    log.info(`[AITaskRunner] Executing task ${task.id}`);

    // Spend state for this run — outside the try so the error path can still
    // account for tokens burned before the failure: a run that dies on
    // iteration 19 has paid for 18 real model rounds. One accumulator over
    // every round of the loop (providers/usageNormalizer.js): tokens, cache
    // read/write (with the 5m/1h split), tier and tool counts.
    const run = { userOrgForTier: null, modelId: null, usageAcc: createUsageAccumulator(), lastIter: 0, usageLogged: false, runId: null, outcome: /** @type {import('./automationRunner/aiStepVerdict.mts').Verdict | null} */ (null) };
    // The time limit of this run (./cowork/runDeadline.mts): past it the model
    // call in flight is cancelled and no further round or tool call starts.
    const deadline = startRunDeadline(maxMs, { itemId: task.id, lease });

    try {
        // The claim (./cowork/runClaim.mts): refused when another attempt holds
        // the schedule or (`due`, the tick) its moment was already run. Nothing
        // ran here then. The id of the row it opened is the run the ledger row
        // names (run_id), when the store hands it back.
        const attempt = await claimAttempt(store, task, { manual, due, runId: claimed, lease });
        if (!attempt) return;
        run.runId = attempt.runId;
        await lease.check();

        const prep = await prepareTaskRun(task, run);
        require('./cowork/outcomeTool.mts').addOutcomeTool(prep.tools, run); // the AI's verdict on the run, kept on `run`
        const terminationBase = () => ({
            user_id: task.userId || null,
            agent_id: task.agentId || null,
            agent_name: task.title || null,
            model: run.modelId,
            source: 'schedule',
            conversation_id: task.id || null,
            iteration_count: run.lastIter,
            duration_ms: Date.now() - startTime,
            prompt_tokens: run.usageAcc.total().prompt_tokens,
            completion_tokens: run.usageAcc.total().completion_tokens,
            total_tokens: run.usageAcc.total().prompt_tokens + run.usageAcc.total().completion_tokens,
        });

        // Tool-calling loop (max iterations) — see ./cowork/promptTaskLoop.
        const tierDefaults = await scheduledTierSettings(task, run);
        const loop = await runPromptToolLoop({
            ...prep, modelId: run.modelId, tierDefaults, usageAcc: run.usageAcc, run, signal: deadline.signal, mayGoOn: () => lease.check(),
            dispatchTool: require('./cowork/outcomeTool.mts').withOutcomeTool(run, (toolName, toolArgs) => dispatchTaskTool(task, run, prep.session, toolName, toolArgs)),
            logTermination: (type) => terminationStore.logTermination({ ...terminationBase(), termination_type: type }).catch((e) => fallback('core/aiTaskRunner:logTermination', e)),
        });

        // Account for the spend the moment the model loop is over — before any
        // of the persistence below can throw and divert to the catch path
        // (usageLogged guards against double-logging in that case).
        logRunUsage(task, run, startTime);

        // If we exited via the iteration cap, the model kept calling tools
        // without ever producing a final answer. Do NOT fall back to interim
        // assistant text — that text is usually a thinking-aloud sentence
        // ("Ik zoek tegelijkertijd het laatste nieuws…") and surfacing it as
        // the result is more misleading than a clear failure message.
        if (loop.hitIterationCap) {
            terminationStore.logTermination({ ...terminationBase(), termination_type: 'max_iterations', iteration_count: MAX_TOOL_ITERATIONS }).catch((e) => bestEffort('core/aiTaskRunner:executeTask', e));
        }
        const finalResponse = promptRunOutcome(task, loop, { messages: prep.messages, tools: prep.tools });
        require('./cowork/outcomeTool.mts').throwIfFailed(run); // the AI said it failed: a failed run, with its reason

        await finishTaskRun(task, run, finalResponse, { manual, store, startTime, lease });
    } catch (caught) {
        // A run stopped by its deadline fails with the SDK's abort error; the
        // owner reads why it stopped, not how.
        await failTaskRun(task, run, /** @type {Error} */ (deadline.reasonFor(caught)), { manual, store, startTime });
    } finally {
        deadline.clear();
    }
}

/**
 * A plain-prompt run that did its work: move the schedule on, close the run, tell the owner.
 * @param {string} finalResponse
 */
async function finishTaskRun(task, run, finalResponse, { manual, store, startTime, lease }) {
    // Stopped, or closed meanwhile, while the last round was on its way: the item is not moved on by this run.
    await lease.check();
    // Move the schedule on, then close the run: once the item stops saying 'running', a tick must not find
    // this moment still due (the order the automation runner keeps too, runFinalize.js).
    await advanceAfterTaskRun(task, { manual, store, startTime });
    if (await store.markCompleted(task.id, finalResponse, closeOf(run)) === false) return;
    await require('../stores/notificationStore').createNotification({
        userId: task.userId,
        taskId: task.id,
        category: NOTIFICATION.category,
        title: `${NOTIFICATION.prefix}${task.title}`,
        message: finalResponse,
        link: NOTIFICATION.link,
    });
}

/**
 * A plain-prompt run that failed: account for what it spent, write its
 * termination row, and hand it to failRun (mark, move on, notify).
 */
async function failTaskRun(task, run, err, { manual, store, startTime }) {
    log.error(`[AITaskRunner] Task ${task.id} failed:`, err.message);
    // The tokens spent before the failure are still spent — account for
    // them (no-op when the run never reached the model, or already logged).
    logRunUsage(task, run, startTime);
    terminationStore.logTermination({
        user_id: task.userId || null,
        agent_id: task.agentId || null,
        agent_name: task.title || null,
        source: 'schedule',
        conversation_id: task.id || null,
        duration_ms: Date.now() - startTime,
        termination_type: 'error',
        ...sanitizeError(err),
    }).catch((e) => bestEffort('core/aiTaskRunner:failTaskRun', e));
    await failRun(task, err, { manual, store, close: closeOf(run, err) });
}

/** What a plain-prompt run closes its row with: which row it is, and the AI's own verdict. */
const closeOf = (run, err = null) => ({ runId: run.runId, ...require('./cowork/outcomeTool.mts').outcomeClose(run, err) });

/**
 * Everything a plain-prompt run needs before its first model round: the
 * model and adapter for the task's tier, the owner's session and integration
 * tools, the messages (through the Cowork privacy shield) and the tool gate.
 * Writes `run.userOrgForTier` and `run.modelId`.
 */
async function prepareTaskRun(task, run) {
    // Resolve the model for this task's tier — WITH the owner's org and
    // user id. Without them the resolver sees no org, applyEUOverrides
    // never fires and an org custom tier can't resolve: an org that
    // switched EU mode on got EU models in chat while its scheduled runs
    // silently kept calling the non-EU model. `{}` rather than null —
    // resolveUserOrgIds reads `req.session` off the object. A failed org
    // lookup degrades to the global tier map (the old behaviour), never
    // to a failed task.
    run.userOrgForTier = await resolveEffectiveOrgId({}, { userId: task.userId }).catch((e) => fallback('core/aiTaskRunner:prepareTaskRun', e, null));
    run.modelId = await resolveModelForTier(`tier:${task.modelTier || 'fast'}`, {
        userOrgId: run.userOrgForTier,
        userId: task.userId,
    });
    if (!run.modelId) {
        throw new Error(`Could not resolve model for tier: ${task.modelTier || 'fast'}`);
    }

    const config = await getProviderForModel(run.modelId);
    const adapter = getAdapter(config.providerType, config.url);

    if (!adapter || typeof adapter.chat !== 'function') {
        throw new Error(`Provider adapter does not support non-streaming chat`);
    }

    // ── Resolve user session & integrations ─────────────────
    const session = await resolveUserSession(task.userId);
    const { tools, toolHint } = await loadTaskTools(task, session);
    const hasWebSearch = tools.some((/** @type {{ function?: { name?: string } }} */ t) => t.function?.name === 'agent_search');
    const messages = [
        { role: 'system', content: buildTaskSystemPrompt(task, toolHint, hasWebSearch) + await require('./cowork/sinceLastTime.mts').sinceLine(task) },
        { role: 'user', content: task.prompt },
    ];

    // ── Privacy shield on the non-agent path (CW-10) ─────────
    // Behind the per-org opt-in flag (core/entitlements/coworkShieldFlag):
    // when ON, the input runs through the exact PII passage the agent
    // runtime applies before its first model call — resolveShieldFor +
    // validateInputForPii, with the agent path's failmode semantics
    // (BFSF-269: fail-closed on a degraded guard unless the org chose
    // fail_open). A masking action swaps task.prompt for its tokenized
    // form in-place; a block ('PII Detected') or a fail-closed outage
    // throws — before any adapter call — into the caller's catch, so the run
    // fails visibly (urgent notification) instead of sending unscanned
    // text to the model. Flag OFF or no org: the helper returns null
    // without touching the shield stack — byte-identical behaviour.
    // Lazy require, like the other optional collaborators in this file.
    await require('./cowork/coworkShield').applyCoworkShieldToInput({
        orgId: run.userOrgForTier,
        userId: task.userId,
        messages,
    });
    // The same opt-in decides whether the shield's tool block lists
    // ("Outside tools" / "Own server") hold in the tool loop (BFSF-354).
    // Flag OFF: null, and the loop runs exactly as before.
    const shieldGate = require('./privacy/toolPiiGate').toolLoopGate({
        shield: tools.length > 0
            ? await require('./cowork/coworkShield').resolveCoworkToolShield({ orgId: run.userOrgForTier, userId: task.userId })
            : null,
        tag: 'AITaskRunner',
        audit: (fields) => require('../stores/guardrailEventStore').logGuardrailEvent({
            organization_id: run.userOrgForTier || null, user_id: task.userId || null,
            agent_name: task.title || null, conversation_id: task.id || null,
            ...fields, source: SOURCE, model: run.modelId,
        }),
    });
    return { config, adapter, session, tools, messages, shieldGate };
}

/** The owner's integration tools and their system-prompt hint; at least web search when that fails. */
async function loadTaskTools(task, session) {
    let tools = [];
    let toolHint = '';
    try {
        const { getIntegrationTools, buildToolHint } = require('./integrations/integrationTools');
        const result = await getIntegrationTools({
            userId: task.userId,
            session: session,
            isAdmin: false,
            // A cowork item can carry its own, narrower app list; null: the
            // user's workspace-wide preference decides, as it always did.
            enabledAppsOverride: Array.isArray(task.enabledApps) ? task.enabledApps : null,
        });
        // The organisation's apps that may run while nobody watches (./cowork/runApps.mts); a plan checks its own.
        tools = withinRunApps(task, result.tools || []);
        toolHint = await buildToolHint(tools, task.userId);
        log.info(`[AITaskRunner] Loaded ${tools.length} integration tools for user ${task.userId}`);
    } catch (err) {
        log.warn(`[AITaskRunner] Failed to load integration tools: ${/** @type {Error} */ (err).message}`);
        // Fallback: try to load at least web search
        try {
            const { AGENT_SEARCH_TOOLS } = featureModule('integrations/agentSearchTools');
            tools = [...AGENT_SEARCH_TOOLS];
        } catch (err) { fallback('core/aiTaskRunner:loadTaskTools', err); /* no search available */ }
    }
    return { tools, toolHint };
}

/**
 * Execute one tool call of a plain-prompt run via the unified dispatcher.
 * @param {string} toolName
 */
async function dispatchTaskTool(task, run, session, toolName, toolArgs) {
    const { executeTool } = require('./tools/toolDispatcher');
    const result = await executeTool(toolName, toolArgs, {
        userId: task.userId,
        session: session,
        // Nobody is watching a scheduled run. Without this,
        // gmail_compose returns an "email draft prepared —
        // waiting for user approval" object, and there is
        // no approval surface for a task run: the mail is
        // never sent, while the run reports success and
        // tells the user it drafted something. A cowork
        // whose whole brief is "email me every morning"
        // then silently does nothing. Scheduling the job is
        // the authorisation — same call the automation
        // runner makes on a live run.
        autoSend: true,
        // ...but keep custom integrations dispatching
        // exactly as they did before: their runner refuses
        // unattended calls, so inheriting autoSend here
        // would turn working schedules into hard failures.
        unattended: false,
        // The dispatcher's chokepoint writes this call's
        // egress row; these say whose run it was.
        egress: {
            source: SOURCE,
            model: run.modelId,
            ids: {
                organization_id: run.userOrgForTier || null,
                user_id: task.userId || null,
                agent_name: task.title || null,
                conversation_id: task.id || null,
            },
        },
    });
    return result;
}

/** Advance the schedule after a successful plain-prompt run (not for a manual run-now). */
async function advanceAfterTaskRun(task, { manual, store, startTime }) {
    if (isRepeating(task) && !manual) {
        const next = await store.advanceSchedule(task.id, task.nextRunAt, task.repeatInterval, task.daysOfWeek);
        log.info(`[AITaskRunner] Task ${task.id} completed (${Date.now() - startTime}ms), next run: ${next}`);
    } else if (isRepeating(task) && manual) {
        log.info(`[AITaskRunner] Task ${task.id} completed manually (${Date.now() - startTime}ms), next scheduled run unchanged: ${task.nextRunAt}`);
    } else {
        await endOneOff(store, task);
        log.info(`[AITaskRunner] Task ${task.id} completed (one-time, ${Date.now() - startTime}ms)`);
    }
}

// ── Background timer ─────────────────────────────────────
// Armed by start(), which boot calls (boot/startupJobs.js), never by requiring this
// module. Unref'd: a janitor timer has no business keeping the process alive on
// its own.

/** @type {NodeJS.Timeout | null} */
let _coveragePruneInterval = null;

// R3: prune expired schedule_coverage memories once per hour. Keeps the
// "previously covered" addendum from suppressing topics forever (default TTL
// is 30 days inside memoryStore).
async function pruneCoverage() {
    try {
        const memoryStore = require('../stores/memoryStore');
        const expired = await memoryStore.pruneExpiredCoverage();
        if (expired > 0) log.info(`[AITaskRunner] R3: pruned ${expired} expired coverage memorie(s)`);
    } catch (err) {
        log.warn(`[AITaskRunner] R3 prune failed: ${/** @type {Error} */ (err).message}`);
    }
}

/**
 * Arm the hourly coverage prune. Idempotent.
 * @returns {boolean} whether this call armed it
 */
function start() {
    if (_coveragePruneInterval) return false;
    _coveragePruneInterval = setInterval(pruneCoverage, 60 * 60_000);
    _coveragePruneInterval.unref?.();
    log.info('[AITaskRunner] Coverage prune armed (hourly)');
    return true;
}

/**
 * Stop the timer start() armed.
 *
 * Unref'ing keeps the timer from holding the process open, but it does not
 * make it cancellable, and a background sweep that nothing can ever call off
 * is a defect in its own right in a long-running server. A caller that is
 * shutting down, or a test that wants the module inert, has a way.
 */
function stop() {
    if (_coveragePruneInterval) clearInterval(_coveragePruneInterval);
    _coveragePruneInterval = null;
}

module.exports = {
    executeTask,
    failRun, // the failure path, for a run that never started (core/cowork/coworkRunner.js)
    start,
    stop,
};

/**
 * The schedule fields a run reads (coworkStore's rowToSchedule shape).
 * @typedef {{ id: string, userId: string, title?: string, prompt?: string, repeatInterval?: string | null, daysOfWeek?: string[] | null, timeOfDay?: string | null, nextRunAt?: string | null, modelTier?: string, enabledApps?: string[] | null, timezone?: string, agentId?: string | null, planId?: string | null, unattendedApps?: string[] | null, setup?: import('../stores/coworkSetup.mts').TaskSetup | null }} CoworkTask
 */

/**
 * The per-run state a plain-prompt run carries between its phases.
 * @typedef {{ userOrgForTier: string | null, modelId: string | null, usageAcc: ReturnType<typeof createUsageAccumulator>, lastIter: number, usageLogged: boolean }} TaskRun
 */

/**
 * @typedef {{ manual?: boolean, store?: typeof import('../stores/coworkStore'), due?: boolean, maxMs?: number, claimed?: string | null, lease?: import('./cowork/runLease.mts').RunLease }} RunOpts
 */

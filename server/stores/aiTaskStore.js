// @typecheck
/**
 * AI Task Store — PostgreSQL-backed scheduled AI tasks.
 *
 * AI Tasks are user-scheduled, recurring prompts that the system
 * autonomously executes via the LLM and delivers results as
 * notifications (category: 'ai_task').
 *
 * A background runner (aiTaskRunner.js) picks up due tasks every 60s.
 */

const crypto = require('crypto');
const { run, getOne, getAll, exec } = require('../db');
const { makeStoreInit } = require('./lib/storeInit');
const { buildUpdate } = require('./lib/sqlBuilder');
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');
// prompt and last_result are sealed under the owner's key, as for Cowork items (./cowork/coworkSeal.mts).
const coworkSeal = require('./cowork/coworkSeal.mts');

const initDB = makeStoreInit('AITaskStore', _initDB);

async function _initDB() {

    await exec(`
        CREATE TABLE IF NOT EXISTS ai_tasks (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            prompt TEXT NOT NULL,
            repeat_interval TEXT,
            next_run_at TIMESTAMPTZ NOT NULL,
            last_run_at TIMESTAMPTZ,
            last_result TEXT,
            last_status TEXT DEFAULT 'pending',
            is_active BOOLEAN DEFAULT TRUE,
            model_tier TEXT DEFAULT 'fast',
            tools_enabled TEXT DEFAULT '["agent_search"]',
            max_result_length INTEGER DEFAULT 50000,
            run_count INTEGER DEFAULT 0,
            timezone TEXT DEFAULT 'Europe/Amsterdam',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_ai_tasks_user ON ai_tasks(user_id);
        CREATE INDEX IF NOT EXISTS idx_ai_tasks_due ON ai_tasks(next_run_at, is_active);

        ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS agent_id TEXT DEFAULT NULL;
        ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS conversation_id TEXT DEFAULT NULL;
        ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS days_of_week TEXT DEFAULT NULL;
        ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS time_of_day TEXT DEFAULT NULL;
        CREATE INDEX IF NOT EXISTS idx_ai_tasks_agent ON ai_tasks(agent_id);
    `);

    // Migrate existing tasks with old default (2000) to new default (50000)
    await exec(`
        ALTER TABLE ai_tasks ALTER COLUMN max_result_length SET DEFAULT 50000;
        UPDATE ai_tasks SET max_result_length = 50000 WHERE max_result_length <= 2000;
    `).catch((e) => bestEffort('stores/aiTaskStore:_initDB', e));
    log.info('[AITaskStore] PostgreSQL initialized');
}

// ── Helpers ─────────────────────────────────────────────

function rowToTask(r) {
    if (!r) return null;
    return {
        id: r.id,
        userId: r.user_id,
        title: r.title,
        prompt: r.prompt,
        repeatInterval: r.repeat_interval,
        nextRunAt: r.next_run_at ? new Date(r.next_run_at).toISOString() : null,
        lastRunAt: r.last_run_at ? new Date(r.last_run_at).toISOString() : null,
        lastResult: r.last_result,
        lastStatus: r.last_status,
        isActive: r.is_active,
        modelTier: r.model_tier,
        toolsEnabled: safeParseJSON(r.tools_enabled, ['agent_search']),
        maxResultLength: r.max_result_length,
        runCount: r.run_count,
        timezone: r.timezone,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
        // Automation extensions — agent-scoped scheduled tasks (beta).
        agentId: r.agent_id || null,
        conversationId: r.conversation_id || null,
        daysOfWeek: r.days_of_week ? safeParseJSON(r.days_of_week, null) : null,
        timeOfDay: r.time_of_day || null,
    };
}

/**
 * @param {string} str
 */
function safeParseJSON(str, fallback = []) {
    if (Array.isArray(str)) return str;
    try { return JSON.parse(str); } catch (_) { return fallback; }
}

// ── CRUD ─────────────────────────────────────────────────

async function createTask({ userId, title, prompt, repeatInterval, nextRunAt, modelTier, timezone, toolsEnabled, agentId, daysOfWeek, timeOfDay }) {
    await initDB();
    const id = crypto.randomUUID();
    const sealedPrompt = await coworkSeal.sealColumn('task', id, userId, 'prompt', prompt);
    const daysJson = Array.isArray(daysOfWeek) && daysOfWeek.length > 0 ? JSON.stringify(daysOfWeek) : null;
    await run(
        `INSERT INTO ai_tasks (id, user_id, title, prompt, repeat_interval, next_run_at, model_tier, timezone, tools_enabled, agent_id, days_of_week, time_of_day)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
            id, userId, title, sealedPrompt,
            repeatInterval || null,
            nextRunAt,
            modelTier || 'fast',
            timezone || 'Europe/Amsterdam',
            JSON.stringify(toolsEnabled || ['agent_search']),
            agentId || null,
            daysJson,
            timeOfDay || null,
        ]
    );
    log.info(`[AITaskStore] Created ${agentId ? 'automation' : 'task'} "${title}" for user ${userId}${agentId ? ` (agent ${agentId})` : ''}, next run: ${nextRunAt}`);
    return rowToTask({
        id, user_id: userId, title, prompt,
        repeat_interval: repeatInterval,
        next_run_at: nextRunAt,
        last_run_at: null, last_result: null, last_status: 'pending',
        is_active: true, model_tier: modelTier || 'fast',
        tools_enabled: JSON.stringify(toolsEnabled || ['agent_search']),
        max_result_length: 50000, run_count: 0,
        timezone: timezone || 'Europe/Amsterdam',
        created_at: new Date().toISOString(),
        agent_id: agentId || null,
        conversation_id: null,
        days_of_week: daysJson,
        time_of_day: timeOfDay || null,
    });
}

async function getTask(id) {
    await initDB();
    const r = await getOne('SELECT * FROM ai_tasks WHERE id = $1', [id]);
    return rowToTask(await coworkSeal.openRow('task', r));
}

async function getTasks(userId) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM ai_tasks WHERE user_id = $1 ORDER BY created_at DESC',
        [userId]
    );
    return (await coworkSeal.openRows('task', rows)).map(rowToTask);
}

async function getTasksByAgent(userId, agentId) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM ai_tasks WHERE user_id = $1 AND agent_id = $2 ORDER BY created_at DESC',
        [userId, agentId]
    );
    return (await coworkSeal.openRows('task', rows)).map(rowToTask);
}

const TASK_COLUMNS = {
    title: 'title',
    prompt: 'prompt',
    repeatInterval: 'repeat_interval',
    nextRunAt: 'next_run_at',
    isActive: 'is_active',
    modelTier: 'model_tier',
    timezone: 'timezone',
    toolsEnabled: { col: 'tools_enabled', transform: v => (Array.isArray(v) ? JSON.stringify(v) : v) },
    maxResultLength: 'max_result_length',
    agentId: 'agent_id',
    conversationId: 'conversation_id',
    daysOfWeek: { col: 'days_of_week', transform: v => ((Array.isArray(v) && v.length > 0) ? JSON.stringify(v) : null) },
    timeOfDay: 'time_of_day',
    // Needed by the reauth pause: resumeNeedsReauthForUser only matches
    // rows whose last_status is 'needs_reauth', so the pause must set it.
    lastStatus: 'last_status',
};

async function updateTask(id, updates) {
    await initDB();
    const built = buildUpdate({
        table: 'ai_tasks',
        updates: await coworkSeal.sealPromptUpdate('task', id, updates),
        columnMap: TASK_COLUMNS,
        where: [{ col: 'id', value: id }],
        quoteCols: true,
    });
    if (!built) return false;
    const { rowCount } = await run(built.sql, built.params);
    return rowCount > 0;
}

async function deleteTask(id) {
    await initDB();
    const { rowCount } = await run('DELETE FROM ai_tasks WHERE id = $1', [id]);
    return rowCount > 0;
}

// ── Execution helpers ───────────────────────────────────

async function getDueTasks() {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM ai_tasks
         WHERE next_run_at <= NOW()
           AND is_active = TRUE
           AND last_status != 'running'
         ORDER BY next_run_at ASC
         LIMIT 20`
    );
    return (await coworkSeal.openRows('task', rows)).map(rowToTask);
}

async function markRunning(id) {
    await initDB();
    await run(`UPDATE ai_tasks SET last_status = 'running' WHERE id = $1`, [id]);
}

async function markCompleted(id, result) {
    await initDB();
    await run(
        `UPDATE ai_tasks
         SET last_status = 'success',
             last_result = $1,
             last_run_at = NOW(),
             run_count = run_count + 1
         WHERE id = $2`,
        [await coworkSeal.sealForRow('task', id, 'last_result', result), id]
    );
}

async function markError(id, error) {
    await initDB();
    const msg = typeof error === 'string' ? error : error?.message || 'Unknown error';
    // Tag credential-expired runs distinctly so the UI can render a
    // "Reconnect <provider>" affordance instead of a generic error chip,
    // and so resume-on-reauth can find the right rows.
    const isReauth = msg.startsWith('needs_reauth');
    await run(
        `UPDATE ai_tasks
         SET last_status = $1,
             last_result = $2,
             last_run_at = NOW(),
             run_count = run_count + 1
         WHERE id = $3`,
        [isReauth ? 'needs_reauth' : 'error', await coworkSeal.sealForRow('task', id, 'last_result', msg), id]
    );
}

/**
 * Re-activate every automation of `userId` that was paused with
 * last_status='needs_reauth'. Called from the OAuth callback once the user
 * has reconnected. The runner picks them up on the next minute tick.
 * Returns the number of resumed automations.
 */
async function resumeNeedsReauthForUser(userId) {
    await initDB();
    const { rowCount } = await run(
        `UPDATE ai_tasks
         SET is_active = TRUE, last_status = 'pending'
         WHERE user_id = $1 AND is_active = FALSE AND last_status = 'needs_reauth'`,
        [userId]
    );
    return rowCount || 0;
}

// Map a JS getDay() (0 = Sun … 6 = Sat) to the automation day-of-week tokens used
// in the days_of_week JSON array. Keep in sync with the frontend day picker.
const DOW_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * @param {string | number | Date} currentNextRun
 */
function advanceNextRun(currentNextRun, interval, daysOfWeek = null) {
    const d = new Date(currentNextRun);
    // Automation day-of-week mode: advance one day at a time until we hit a
    // permitted weekday. Falls through to standard intervals below if the
    // array is empty.
    if (Array.isArray(daysOfWeek) && daysOfWeek.length > 0) {
        const allowed = new Set(daysOfWeek.map(s => String(s).toLowerCase().slice(0, 3)));
        for (let i = 0; i < 7; i += 1) {
            d.setDate(d.getDate() + 1);
            if (allowed.has(DOW_TOKENS[d.getDay()])) return d.toISOString();
        }
        return null; // no valid day in a week — defensive
    }
    switch (interval) {
        case 'hourly':    d.setHours(d.getHours() + 1); break;
        case 'daily':     d.setDate(d.getDate() + 1); break;
        case 'weekdays': {
            do { d.setDate(d.getDate() + 1); }
            while (d.getDay() === 0 || d.getDay() === 6);
            break;
        }
        case 'weekly':    d.setDate(d.getDate() + 7); break;
        case 'biweekly':  d.setDate(d.getDate() + 14); break;
        case 'monthly':   addMonthsClamped(d, 1); break;
        case 'quarterly': addMonthsClamped(d, 3); break;
        case 'yearly':    addMonthsClamped(d, 12); break;
        default: return null;
    }
    return d.toISOString();
}

/**
 * Calendar roll in place, clamped to the last day of the target month. A bare
 * setMonth overflows instead: 31 Jan + 1 month is "31 Feb", which JS reads as
 * 3 March, so a schedule on the 31st skipped February and ran on the 3rd from
 * then on (and 29 Feb + 1 year landed on 1 March).
 * @param {Date} d
 * @param {number} months
 */
function addMonthsClamped(d, months) {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
}

/**
 * @param {string | number | Date} currentNextRun
 */
async function advanceSchedule(id, currentNextRun, interval, daysOfWeek = null) {
    const next = advanceNextRun(currentNextRun, interval, daysOfWeek);
    if (next) {
        await run('UPDATE ai_tasks SET next_run_at = $1 WHERE id = $2', [next, id]);
        return next;
    }
    // No repeat → deactivate
    await run('UPDATE ai_tasks SET is_active = FALSE WHERE id = $1', [id]);
    return null;
}

async function getTaskCount(userId) {
    await initDB();
    const r = await getOne(
        'SELECT COUNT(*)::int AS count FROM ai_tasks WHERE user_id = $1',
        [userId]
    );
    return r?.count || 0;
}

async function deleteUserTasks(userId) {
    await initDB();
    const { rowCount } = await run('DELETE FROM ai_tasks WHERE user_id = $1', [userId]);
    if (rowCount > 0) log.info(`[AITaskStore] Deleted ${rowCount} task(s) for user ${userId}`);
    return rowCount;
}

module.exports = {
    createTask,
    getTask,
    getTasks,
    getTasksByAgent,
    updateTask,
    resumeNeedsReauthForUser,
    deleteTask,
    getDueTasks,
    markRunning,
    markCompleted,
    markError,
    advanceSchedule,
    advanceNextRun,
    getTaskCount,
    deleteUserTasks,
    // Awaitbare init-ingang voor migrateDb (memoised — zelfde promise als de load-time init).
    initDB,
};

/**
 * @typedef AiTaskRow
 * @property {string} id
 * @property {string} user_id
 * @property {string} title
 * @property {string} prompt
 * @property {string | null} repeat_interval
 * @property {string | Date | null} next_run_at
 * @property {string | Date | null} last_run_at
 * @property {string | null} last_result
 * @property {string} last_status
 * @property {boolean} is_active
 * @property {string} model_tier
 * @property {string} tools_enabled
 * @property {number} max_result_length
 * @property {number} run_count
 * @property {string} timezone
 * @property {string | Date | null} created_at
 * @property {string | null} agent_id
 * @property {string | null} conversation_id
 * @property {string | null} days_of_week
 * @property {string | null} time_of_day
 */

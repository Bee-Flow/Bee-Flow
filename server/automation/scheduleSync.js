/** @typedef {import('./validate/helpers').GraphDoc} GraphDoc */
// @typecheck
/**
 * Keep `automation_schedules` in step with an automation's ADDITIONAL schedule
 * triggers (`definition.triggers[]`, kind 'schedule').
 *
 * Called beside syncAppEventSubscription from the two places a definition
 * becomes live: PUT /:id on an active automation (only when the schedule
 * fingerprint changed — a node nudge must not re-anchor a slot) and
 * POST /:id/activate (always, re-armed). The primary schedule is NOT handled
 * here: it lives on the automations row (triggerColumns.js) and the activate
 * route computes its next_run_at itself.
 *
 * Dependencies are injectable so the unit test needs no database.
 */

const DEFAULT_TZ = require('./triggerColumns').DEFAULT_SCHEDULE_TZ;

/**
 * @param {GraphDoc} def
 */
function secondarySchedules(def) {
    return (Array.isArray(def?.triggers) ? def.triggers : [])
        .filter(t => t && typeof t === 'object' && t.kind === 'schedule' && typeof t.id === 'string' && t.id
            && typeof t.schedule?.cron === 'string' && t.schedule.cron.trim())
        .map(t => ({
            id: t.id,
            cron: t.schedule.cron.trim(),
            tz: (typeof t.schedule.tz === 'string' && t.schedule.tz.trim()) ? t.schedule.tz.trim() : DEFAULT_TZ,
            // Handoff 5: part of the firing config, so the fingerprint moves
            // (and the slot is recomputed) when it is switched.
            skipHolidays: t.schedule.skipHolidays === true,
        }));
}

/**
 * Order-insensitive fingerprint of the secondary schedules' firing config.
 * @param {GraphDoc} def
 */
function scheduleFingerprint(def) {
    return JSON.stringify(secondarySchedules(def).sort((a, b) => a.id.localeCompare(b.id)));
}

/**
 * @param {string} automationId
 * @param {import('../core/automationModel/automationGraph').AutomationDefinition} def            the automation definition
 * @param {{ rearm?: boolean }} [opts]  rearm: recompute every next_run_at (activation)
 * @param {{automationStore?: any, cron?: any}} [deps]         { automationStore, cron } — injectable for tests
 * @returns {Promise<{ synced: string[], removed: boolean }>}
 */
async function syncSchedules(automationId, def, { rearm = false } = {}, deps = {}) {
    const automationStore = deps.automationStore || require('../stores/automationStore');
    const cron = deps.cron || require('./cron');
    // A store build without the aggregate (older image, stubbed test) keeps
    // the old behaviour rather than throwing on every save.
    if (typeof automationStore.upsertSchedule !== 'function') return { synced: [], removed: false };

    return replaceSecondarySchedules(automationStore, automationId, planSecondarySchedules(automationId, def, rearm, cron));
}

async function replaceSecondarySchedules(automationStore, automationId, wanted) {
    const synced = [];
    for (const row of wanted) {
        await automationStore.upsertSchedule(row);
        synced.push(row.triggerStepId);
    }
    if (typeof automationStore.deleteSchedulesExcept === 'function') {
        await automationStore.deleteSchedulesExcept(automationId, synced);
    }
    return { synced, removed: true };
}

/**
 * @param {string} automationId
 * @param {import('../core/automationModel/automationGraph').AutomationDefinition} def
 * @param {boolean} rearm
 * @param {{nextRunAt: (cron: string, tz?: string, from?: number, opts?: {skipDate: (year: number, month: number, day: number) => boolean}) => Date|string|number|null}} [cron]
 * @param {import('../core/automationModel/automationGraph').AutomationDefinition|null} [previousLive]
 */
function planSecondarySchedules(automationId, def, rearm, cron = require('./cron'), previousLive = null) {
    const { isDutchHoliday } = require('./holidays');
    const wanted = secondarySchedules(def);
    // A change of the holiday policy alone invalidates the next slot
    // even when the cron and timezone stayed the same.
    const policies = new Map(secondarySchedules(previousLive).map(t => [t.id, t.skipHolidays]));
    const planned = [];
    for (const s of wanted) {
        let next = null;
        try {
            next = s.skipHolidays
                ? cron.nextRunAt(s.cron, s.tz, Date.now(), { skipDate: (y, m, d) => isDutchHoliday(y, m, d) })
                : cron.nextRunAt(s.cron, s.tz, Date.now());
        } catch (_) { next = null; }
        const changed = policies.has(s.id) && policies.get(s.id) !== s.skipHolidays;
        planned.push({ automationId, triggerStepId: s.id, cron: s.cron, tz: s.tz, nextRunAt: next, rearm: rearm || changed });
    }
    return planned;
}

module.exports = { planSecondarySchedules, replaceSecondarySchedules, syncSchedules, scheduleFingerprint, secondarySchedules };

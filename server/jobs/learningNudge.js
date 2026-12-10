// @typecheck strict
/**
 * Learning Center weekly review nudge (daily tick).
 *
 * The retention layer (v2) only works if learners come back: this job posts a
 * gentle notification-center nudge to users who STARTED learning, aren't done,
 * and have gone quiet — "a 5-minute review keeps it stuck". It deliberately
 * targets the lapsed middle, never the active (they don't need it) and never
 * the long-gone (nudging a 3-month absence is spam, not teaching).
 *
 * Candidates come straight from the progress blobs
 * (configStore `learning_progress_user_<id>` — only users who ever started),
 * so there is no full users-table sweep. Dedup: max one nudge per user per
 * 14 days via a configStore marker (`learning_nudge_last_<userId>`), advanced
 * only after a notification actually landed — the ncOnboardingReminder
 * contract. Multi-replica safety via a Postgres advisory lock, the
 * opsMetricsPush pattern: every pod ticks, one wins.
 *
 * The same tick also reminds people of training an admin assigned to them
 * (learning/assignmentReminders.mts, runAssignmentRemindersSafely below).
 *
 * run() never throws (scheduler-safe). start() from server/index.js,
 * staggered first run, unref'd interval.
 */

const { pool } = require('../db');
const { recordJobRun } = require('../telemetry/metrics');
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');

const DAY_MS = 24 * 60 * 60 * 1000;
const NUDGE_IDLE_DAYS = 7;      // quiet at least this long before we nudge
const NUDGE_GIVE_UP_DAYS = 60;  // quiet longer than this → stop nudging entirely
const REPEAT_EVERY_DAYS = 14;   // max one nudge per user per two weeks
const TICK_INTERVAL_MS = 24 * 60 * 60 * 1000;
// Bounds NOTIFICATIONS (the work that matters), not candidates examined. Every
// progress key is scanned each tick: truncating the candidate list without a
// cursor would examine the same prefix forever and never reach the rest. A
// nudged user gets a dedup marker, so whoever is left over when the cap is hit
// is reached on the next tick. Also keeps a day on which many users cross the
// 7-day line together from landing as one burst in everyone's bell.
const MAX_NUDGES_PER_TICK = 50;

const MARKER_PREFIX = 'learning_nudge_last_';
const PROGRESS_PREFIX = 'learning_progress_user_';
const LOCK_KEY = 0xBEEF10D; // unique among jobs/* advisory locks

// The freshest timestamp anywhere in a progress blob — completions, mastery,
// or graded step activity. Null when the blob carries no usable timestamps
// (e.g. only legacy `true` entries) — those users are skipped, not guessed at.
/**
 * @typedef {Record<string, LearningProgressEntry | true | null | undefined>} LearningProgress
 * @typedef {{ completedAt?: string, masteredAt?: string, steps?: Record<string, { answeredAt?: string, reviewedAt?: string } | null> }} LearningProgressEntry
 */
/** @param {LearningProgress | null | undefined} progress */
function _lastActivityAt(progress) {
    let last = null;
    for (const entry of Object.values(progress || {})) {
        if (!entry || typeof entry !== 'object') continue;
        const stamps = [entry.completedAt, entry.masteredAt];
        for (const step of Object.values(entry.steps || {})) {
            if (step && typeof step === 'object') stamps.push(step.answeredAt, step.reviewedAt);
        }
        for (const s of stamps) {
            const ts = typeof s === 'string' ? Date.parse(s) : NaN;
            if (Number.isFinite(ts) && (!last || ts > last)) last = ts;
        }
    }
    return last;
}

// Pure eligibility: started, not finished with every course, and lapsed —
// idle between NUDGE_IDLE_DAYS and NUDGE_GIVE_UP_DAYS.
/**
 * @param {LearningProgress | null | undefined} progress
 * @param {number} now
 */
function _isEligible(progress, now) {
    if (!progress || typeof progress !== 'object' || !Object.keys(progress).length) return false;
    if (require('../learning/completion').allCoursesComplete(progress)) return false; // graduated
    const last = _lastActivityAt(progress);
    if (!last) return false;
    const idle = now - last;
    return idle > NUDGE_IDLE_DAYS * DAY_MS && idle < NUDGE_GIVE_UP_DAYS * DAY_MS;
}

async function run({ now = Date.now() } = {}) {
    const result = { checked: 0, notified: 0, seeded: 0, skipped: 0, errors: 0 };
    const configStore = require('../stores/configStore');

    let keys;
    try {
        keys = await configStore.listKeysWithPrefix(PROGRESS_PREFIX);
    } catch (err) {
        log.warn(`[learningNudge] Could not list progress keys: ${err.message}`);
        return result;
    }

    // ── First tick on an existing install: SEED, do not nudge. ──────────
    // Eligibility is "lapsed 7-60 days", and on the very first run of this job
    // that describes a BACKLOG, not an event: every learner who drifted off in
    // the last two months qualifies at the same instant, and none of them has a
    // dedup marker yet. On an install with real history that is a notification
    // blast 12 minutes after boot — hundreds of bells at once, for nothing the
    // recipient just did. It also catches people who had finished every course
    // that existed, because two new ones shipped and courseComplete() is
    // therefore false for them again.
    //
    // So when no marker exists ANYWHERE, write markers and send nothing. The
    // job then behaves normally from the next tick on, nudging people as they
    // genuinely cross the threshold. The cost is that a currently-lapsed
    // learner waits one REPEAT_EVERY_DAYS window for their first nudge, which
    // is the right trade against mailing the entire backlog on release day.
    let seeding = false;
    try {
        const markers = await configStore.listKeysWithPrefix(MARKER_PREFIX);
        seeding = !(markers && markers.length);
    } catch (err) {
        // Can't prove it's a cold start → assume it is NOT, so a transient
        // listing failure can never turn into the blast this guard prevents.
        log.warn(`[learningNudge] marker listing failed, skipping this tick: ${err.message}`);
        return result;
    }

    for (const key of (keys || [])) {
        const userId = key.slice(PROGRESS_PREFIX.length);
        if (!userId) continue;
        // Cap reached: stop reading blobs. The rest are picked up tomorrow (the
        // ones nudged today now carry a marker, so the window moves on).
        if (result.notified >= MAX_NUDGES_PER_TICK && !seeding) break;
        result.checked++;
        try {
            // Dedup first — cheaper than reading the blob.
            const marker = await configStore.getConfig(`${MARKER_PREFIX}${userId}`);
            if (marker) {
                const lastNudge = new Date(String(marker)).getTime();
                if (Number.isFinite(lastNudge) && (now - lastNudge) < REPEAT_EVERY_DAYS * DAY_MS) {
                    result.skipped++;
                    continue;
                }
            }

            const progress = await configStore.getConfig(key);
            if (!_isEligible(progress, now)) {
                result.skipped++;
                continue;
            }

            if (seeding) {
                // Baseline only — the marker without the bell.
                await configStore.setConfig(`${MARKER_PREFIX}${userId}`, new Date(now).toISOString());
                result.seeded++;
                continue;
            }

            await require('../stores/notificationStore').createNotification({
                userId,
                category: 'learning',
                title: 'A 5-minute review keeps it stuck',
                message: 'You have lessons waiting in the Learning Center — a short review of what you '
                    + 'learned is exactly how it becomes second nature. Pick up where you left off.',
                link: require('../utils/appPaths').learningSettingsPath(),
            });
            result.notified++;
            // Marker only after the notification actually landed.
            await configStore.setConfig(`${MARKER_PREFIX}${userId}`, new Date(now).toISOString());
        } catch (err) {
            result.errors++;
            log.warn(`[learningNudge] user=${userId} error: ${err.message}`);
        }
    }

    if (result.seeded > 0) {
        log.info(`[learningNudge] first run on this install — seeded ${result.seeded} marker(s), nudged nobody`);
    }
    if (result.notified > 0) {
        log.info(`[learningNudge] nudged=${result.notified} skipped=${result.skipped} errors=${result.errors}`);
    }
    return result;
}

// Reminders about training an admin assigned (learning/assignmentReminders.mts):
// same tick, same lock, same module check, their own per-day cap and interval
// (LEARNING_ASSIGNMENT_REMINDERS_PER_TICK, LEARNING_ASSIGNMENT_REMIND_EVERY_DAYS).
// Never throws: a failure here must not count as a failed review-nudge tick.
/** @param {{ now?: number, deps?: import('../learning/assignmentReminders.mts').ReminderDeps }} [opts] */
async function runAssignmentRemindersSafely({ now = Date.now(), deps } = {}) {
    try {
        const reminders = require('../learning/assignmentReminders.mts');
        const result = await reminders.runAssignmentReminders({ now, deps: deps || reminders.realReminderDeps() });
        if (result.reminded > 0 || result.errors > 0) {
            log.info(`[learningNudge] assignment reminders=${result.reminded} skipped=${result.skipped} errors=${result.errors}`);
        }
        return result;
    } catch (err) {
        log.warn(`[learningNudge] assignment reminders failed (will retry tomorrow): ${/** @type {Error} */ (err).message}`);
        return null;
    }
}

// Advisory-locked entrypoint — safe to call from every pod; only one wins.
async function _tick() {
    let acquired = false;
    let client;
    const t0 = Date.now();
    let ok = true;
    try {
        client = await pool.connect();
        const lockRes = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY]);
        acquired = !!lockRes.rows[0]?.locked;
        if (!acquired) return; // another pod owns this tick
        // Removing Learning from the admin Modules panel has to stop the
        // nudges too, not just hide the routes — a notification for a section
        // the instance no longer has is the worst kind. Runtime row, not the
        // boot-time catalog flag; fails open.
        try {
            if (!await require('../modules').isModuleActive('learning')) return;
        } catch (err) { bestEffort('jobs/learningNudge:_tick', err); /* fail open — a state read blip must not stop the job */ }
        await run();
        await runAssignmentRemindersSafely();
    } catch (e) {
        ok = false;
        log.warn('[learningNudge] tick failed (will retry tomorrow):', e && e.message);
    } finally {
        if (client) {
            try { if (acquired) await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); } catch (err) { bestEffort('jobs/learningNudge:_tick#2', err); /* best-effort */ }
            client.release();
        }
        if (acquired) recordJobRun({ job: 'learning_nudge', status: ok ? 'ok' : 'error', durationMs: Date.now() - t0 });
    }
}

/** @type {NodeJS.Timeout | null} */
let _interval = null;

function start() {
    if (_interval) return;
    // Stagger first run by 12 min after boot so we don't compete with init load.
    setTimeout(() => { _tick().catch((e) => bestEffort('jobs/learningNudge:start', e)); }, 12 * 60 * 1000).unref?.();
    _interval = setInterval(() => { _tick().catch((e) => bestEffort('jobs/learningNudge:start#2', e)); }, TICK_INTERVAL_MS);
    if (typeof _interval.unref === 'function') _interval.unref();
    log.info('[learningNudge] Scheduled (daily; lapsed 7-60d learners; 1 nudge/user/14d; assigned-training reminders)');
}

function stop() {
    if (_interval) {
        clearInterval(_interval);
        _interval = null;
    }
}

module.exports = { start, stop, run, runAssignmentRemindersSafely, _isEligible, _lastActivityAt, MARKER_PREFIX, MAX_NUDGES_PER_TICK };

// @typecheck strict
/**
 * Collect changes for five seconds from the first edit. Listing a check's
 * subjects can read the entire organisation. A batch therefore asks once for
 * all changed ids of one kind in one organisation. Nothing is awaited by the
 * user, and an edit during a run gets a fresh batch.
 */
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');
const DEBOUNCE_MS = require('../utils/envNumber.mts').envInt('COMPLIANCE_SUBJECT_REVIEW_DEBOUNCE_MS', 5000);
const _armed = new Map();
const _running = new Set();

/**
 * Every spelling under which a check may hold this automation as a subject.
 *
 * There are two in the tree today and they are not interchangeable:
 * `AIA-Art50-content-marking` lists automations under their bare id, while
 * `MACHINERY-Art18-safety-component-assessment` lists everything it detects as
 * `<source>:<id>` and so holds the same automation as `automation:<id>`. Asking
 * with only one spelling silently reviews only half of what applies to it,
 * which looks exactly like working.
 * @param {string} automationId
 */
function subjectSpellings(automationId) {
    const id = String(automationId);
    return [id, `automation:${id}`];
}

/**
 * Every spelling under which a check may hold a collaborative project. The
 * project checks list `project:<id>`; the bare id is asked too, for the same
 * reason as above — a check written later that forgets the prefix must still
 * be found.
 * @param {string} projectId
 */
function projectSpellings(projectId) {
    const id = String(projectId);
    return [`project:${id}`, id];
}

const spellings = { automation: subjectSpellings, project: projectSpellings };

/** @param {string} key */
function arm(key) {
    const batch = _armed.get(key);
    batch.timer = setTimeout(() => {
        runBatch(key).catch(e => bestEffort('compliance/subjectReview:batch', e));
    }, DEBOUNCE_MS);
    batch.timer.unref?.();
}

/** @param {string} key */
async function runBatch(key) {
    const batch = _armed.get(key);
    if (!batch) return;
    clearTimeout(batch.timer);
    batch.timer = null;
    // Leave the new batch in place. The previous run will restart its timer.
    if (_running.has(key)) return;
    _armed.delete(key);
    _running.add(key);
    try {
        const { orgId, ids, kind } = batch;
        const wanted = [...ids].flatMap(spellings[/** @type {keyof typeof spellings} */ (kind)]);
        await require('./runner').runForSubject(orgId, wanted, { runType: 'event' });
    } catch (e) {
        log.warn('[ComplianceSubjectReview] review failed:', /** @type {Error} */ (e).name);
    } finally {
        _running.delete(key);
        if (_armed.get(key)?.timer === null) arm(key);
    }
}

/**
 * @param {keyof typeof spellings} kind
 * @param {string} orgId
 * @param {string} subjectId
 */
function _queue(kind, orgId, subjectId) {
    try {
        if (!orgId || subjectId == null || !String(subjectId).trim()) return;
        const key = JSON.stringify([String(orgId), kind]);
        const pending = _armed.get(key);
        if (pending) {
            pending.ids.add(String(subjectId));
            return;
        }
        _armed.set(key, { orgId, kind, ids: new Set([String(subjectId)]), timer: null });
        arm(key);
    } catch (e) {
        bestEffort('compliance/subjectReview:queue', e);
    }
}

/**
 * Queue a compliance review of one automation. Returns immediately, always.
 *
 * `orgId` is the organisation whose checks can see this automation — the
 * automation's own organisation, falling back to its OWNER's, which is the
 * COALESCE the checks themselves scope by. Without one there is no per-source
 * check that could match it, so there is nothing to do.
 * @param {string} orgId
 * @param {string} automationId
 */
function reviewAutomation(orgId, automationId, _opts = {}) {
    _queue('automation', orgId, automationId);
}

/**
 * Queue a compliance review of one collaborative project — its members, a
 * chat's AI mode or its files changed (compliance/events.js PROJECT_CHANGED).
 * Returns immediately, always; never touches the request that caused it.
 * @param {string} orgId
 * @param {string} projectId
 */
function reviewProject(orgId, projectId, _opts = {}) {
    _queue('project', orgId, projectId);
}

/** Test-only: run everything currently armed, now, and wait for it. */
async function _drain() {
    for (const key of [..._armed.keys()]) await runBatch(key);
}

/** Test-only: forget everything armed without running it. */
function _reset() {
    for (const batch of _armed.values()) clearTimeout(batch.timer);
    _armed.clear();
    _running.clear();
}

/** Test-only: how many distinct subjects are waiting. */
function _armedCount() {
    let count = 0;
    for (const batch of _armed.values()) count += batch.ids.size;
    return count;
}

module.exports = {
    reviewAutomation,
    reviewProject,
    subjectSpellings,
    projectSpellings,
    DEBOUNCE_MS,
    _drain, _reset, _armedCount,
};

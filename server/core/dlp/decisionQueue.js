// @typecheck strict
/**
 * In-memory queue of pending DLP decisions.
 *
 * When the DLP runner returns `action: 'ask'`, the chat stream emits a
 * `dlp_preview` SSE event with a `decisionId` and then `await`s a Promise
 * from this queue. The client POSTs the user's choice to
 * `/api/chat/dlp-decision`, which calls `resolve(decisionId, choice)` here
 * and unblocks the stream.
 *
 * The stream waits in THIS process, but the answer is its own request, and a
 * load balancer without session affinity hands it to whichever process it
 * likes: with more than one server process, an answer held only in memory
 * lands where the question is unknown ("Decision not found"). So every question is
 * also written to the database (stores/dlpDecisionStore.mts): the process that
 * receives the answer stores it there (`resolveAnywhere`), and the waiting
 * process looks for it every POLL_MS. A heartbeat (`touchAnywhere`) moves the
 * shared expiry, which the waiting process reads before it gives up. In one
 * process the answer still lands in memory at once; the database is the way
 * across, and a database that cannot be reached leaves the local path as it was.
 *
 * A server restart still invalidates the questions of the process that
 * restarted — its stream is gone with it; the client sees the SSE error.
 *
 * Each entry also carries `userId` so the resolve-endpoint can verify that
 * only the user who raised the prompt can answer it (here and in the shared row).
 */

const crypto = require('crypto');
const log = require('../../telemetry/log');

/** How often a waiting process looks for an answer another process received. */
const POLL_MS = 1000;

/**
 * The shared copy (stores/dlpDecisionStore.mts), loaded on first use; null in a test that keeps to one process.
 * @typedef {typeof import('../../stores/dlpDecisionStore.mts')} SharedStore
 * @type {SharedStore | null | undefined}
 */
let _shared;
/** @returns {SharedStore | null} */
function shared() {
    if (_shared === undefined) _shared = require('../../stores/dlpDecisionStore.mts');
    return _shared ?? null;
}
/** Test seam: null keeps the queue to this process; undefined loads the real store again. @param {SharedStore | null | undefined} s */
function _setSharedForTests(s) { _shared = s; }

/**
 * A shared-store call that may fail without taking the question down: the local path still works.
 * @template T
 * @param {string} what
 * @param {(s: SharedStore) => Promise<T>} fn
 * @param {T} fallbackValue
 * @returns {Promise<T>}
 */
async function viaShared(what, fn, fallbackValue) {
    const s = shared();
    if (!s) return fallbackValue;
    try { return await fn(s); } catch (err) {
        log.debug(`[decisionQueue] shared ${what} failed: ${/** @type {Error} */ (err).message}`);
        return fallbackValue;
    }
}

/**
 * @typedef {{ resolve: (d: Decision) => void, reject: (e: Error) => void, timeoutId: ReturnType<typeof setTimeout> | null,
 *   pollId: ReturnType<typeof setInterval> | null,
 *   userId: string | null, conversationId: string | null, createdAt: number, timeoutMs: number }} PendingEntry
 */
/** @type {Map<string, PendingEntry>} */
const _pending = new Map(); // decisionId → { resolve, reject, timeoutId, userId, conversationId, createdAt, timeoutMs }

// Reviewing a finding list and marking spans takes minutes, not seconds —
// 60s expired under a person mid-edit, and the answer then came back as
// "Decision not found". Ten minutes of silence is the genuine expiry; the
// review UI also heartbeats (touch) while it is open.
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

function _generateId() {
    return `dlp_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

/**
 * Register a new pending decision and return { decisionId, promise } that the
 * chat stream should await. If the timeout elapses with no resolve call, the
 * promise rejects — the caller should treat that as `block` (fail-closed).
 *
 * @param {RegisterOpts} opts
 * @returns {{ decisionId: string, promise: Promise<Decision> }}
 */
function register({ conversationId, userId, timeoutMs = DEFAULT_TIMEOUT_MS } = /** @type {RegisterOpts} */ ({})) {
    const decisionId = _generateId();
    /** @type {Promise<Decision>} */
    const promise = new Promise((resolve, reject) => {
        /** @type {PendingEntry} */
        const entry = {
            resolve,
            reject,
            timeoutId: null,
            pollId: null,
            userId: userId || null,
            conversationId: conversationId || null,
            createdAt: Date.now(),
            timeoutMs,
        };
        entry.timeoutId = _armTimeout(decisionId, entry);
        _pending.set(decisionId, entry);
        if (shared()) {
            void viaShared('create', (st) => st.createPending(decisionId, entry.userId, new Date(Date.now() + timeoutMs)), undefined);
            entry.pollId = setInterval(() => { void _pollShared(decisionId); }, POLL_MS);
            entry.pollId.unref?.();
        }
    });
    return { decisionId, promise };
}

/**
 * Did another process receive the answer? Then settle it here, where the stream waits.
 * @param {string} decisionId
 */
async function _pollShared(decisionId) {
    if (!_pending.has(decisionId)) return;
    const row = await viaShared('read', (st) => st.readPending(decisionId), null);
    if (row && row.decision && _pending.has(decisionId)) _settle(decisionId, /** @type {Decision} */ (row.decision));
}

/**
 * Hand the answer to the waiting stream and forget the question, here and in the shared copy.
 * @param {string} decisionId
 * @param {Decision} decision
 */
function _settle(decisionId, decision) {
    const entry = _pending.get(decisionId);
    if (!entry) return false;
    _forget(decisionId, entry);
    entry.resolve(decision);
    return true;
}

/**
 * @param {string} decisionId
 * @param {PendingEntry} entry
 */
function _forget(decisionId, entry) {
    clearTimeout(entry.timeoutId ?? undefined);
    if (entry.pollId) clearInterval(entry.pollId);
    _pending.delete(decisionId);
    void viaShared('delete', (st) => st.deletePending(decisionId), undefined);
}

/**
 * @param {string} decisionId
 * @param {PendingEntry} entry
 */
function _armTimeout(decisionId, entry) {
    return setTimeout(() => { void _expire(decisionId, entry); }, entry.timeoutMs);
}

/**
 * The local timer ran out. Before giving up, ask the shared copy: an answer may be waiting there, or a heartbeat
 * that reached another process moved the expiry.
 * @param {string} decisionId
 * @param {PendingEntry} entry
 */
async function _expire(decisionId, entry) {
    if (_pending.get(decisionId) !== entry) return;
    const row = await viaShared('read', (st) => st.readPending(decisionId), null);
    if (_pending.get(decisionId) !== entry) return;
    if (row && row.decision) { _settle(decisionId, /** @type {Decision} */ (row.decision)); return; }
    const left = row ? row.expiresAt - Date.now() : 0;
    if (left > 0) { entry.timeoutId = setTimeout(() => { void _expire(decisionId, entry); }, left); return; }
    _forget(decisionId, entry);
    const err = new Error('DLP decision timed out');
    err.code = 'DLP_TIMEOUT';
    entry.reject(err);
}

/**
 * Refresh a pending decision's TTL — the review UI heartbeats while it is
 * open so a person mid-edit is never expired from under their cursor.
 * Same ownership rule as resolve. Returns false on not-found / not-owner.
 *
 * @param {string} decisionId
 * @param {string} callerUserId
 * @returns {boolean}
 */
function touch(decisionId, callerUserId) {
    const entry = _pending.get(decisionId);
    if (!entry) return false;
    if (entry.userId && callerUserId && entry.userId !== callerUserId) return false;
    clearTimeout(entry.timeoutId ?? undefined);
    entry.timeoutId = _armTimeout(decisionId, entry);
    return true;
}

/**
 * Resolve a pending decision. Verifies the userId matches so one user can't
 * answer another user's prompt. Returns true on success, false on not-found /
 * not-owner.
 *
 * @param {string} decisionId
 * @param {Decision} decision
 * @param {string} callerUserId
 * @returns {boolean}
 */
function resolve(decisionId, decision, callerUserId) {
    const entry = _pending.get(decisionId);
    if (!entry) return false;
    if (entry.userId && callerUserId && entry.userId !== callerUserId) return false;
    return _settle(decisionId, decision);
}

/**
 * The answer endpoint's resolve: here when the question waits in this process, else in the shared copy, where the
 * waiting process picks it up. Same owner rule. False when no process has the question (answered, expired, or not theirs).
 * @param {string} decisionId
 * @param {Decision} decision
 * @param {string} callerUserId
 * @returns {Promise<boolean>}
 */
async function resolveAnywhere(decisionId, decision, callerUserId) {
    if (_pending.has(decisionId)) return resolve(decisionId, decision, callerUserId);
    return viaShared('answer', (st) => st.answerPending(decisionId, callerUserId, decision), false);
}

/**
 * The heartbeat endpoint's touch: the local timer when the question waits here, and always the shared expiry, which
 * the waiting process reads before it gives up.
 * @param {string} decisionId
 * @param {string} callerUserId
 * @returns {Promise<boolean>}
 */
async function touchAnywhere(decisionId, callerUserId) {
    const entry = _pending.get(decisionId);
    if (entry) {
        if (!touch(decisionId, callerUserId)) return false;
        void viaShared('touch', (st) => st.touchPending(decisionId, callerUserId, new Date(Date.now() + entry.timeoutMs)), false);
        return true;
    }
    return viaShared('touch', (st) => st.touchPending(decisionId, callerUserId, new Date(Date.now() + DEFAULT_TIMEOUT_MS)), false);
}

/**
 * Reject a pending decision (e.g. if the conversation is deleted mid-flight).
 * @param {string} decisionId
 * @param {string} reason
 */
function reject(decisionId, reason) {
    const entry = _pending.get(decisionId);
    if (!entry) return false;
    _forget(decisionId, entry);
    const err = new Error(reason || 'DLP decision rejected');
    err.code = 'DLP_REJECTED';
    entry.reject(err);
    return true;
}

function size() {
    return _pending.size;
}

module.exports = {
    register,
    resolve,
    resolveAnywhere,
    reject,
    touch,
    touchAnywhere,
    size,
    DEFAULT_TIMEOUT_MS,
    POLL_MS,
    _setSharedForTests,
};

/** @typedef {{ conversationId?: string | null, userId?: string | null, timeoutMs?: number }} RegisterOpts */

/**
 * `manualAdditions` are the spans the user marked in the review UI as personal data the detector missed.
 * @typedef {{ choice: 'redact'|'block'|'allow', rememberForConversation?: boolean,
 *   manualAdditions?: Array<{offset:number,length:number}> }} Decision
 */

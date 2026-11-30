// @typecheck strict
/**
 * A review answer that reaches ANOTHER server process than the one whose chat stream waits for it.
 *
 * The bug this pins: the questions lived only in the memory of the process that asked them. Behind a load balancer
 * without session affinity the answer request often went to another process, which did not know the question and
 * said "Decision not found, expired, or not owned by this user." — at once, however fast the person clicked.
 *
 * The shared copy (stores/dlpDecisionStore.mts) is replaced here by an in-memory one with the same rules (owner,
 * one answer, expiry). "The other process" is the answer arriving for a question this process does not hold, and
 * the store row being written directly.
 *
 * Run: node --test server/core/dlp/decisionQueue.crossProcess.test.js
 */

const assert = require('node:assert');
const { test, beforeEach, after } = require('node:test');

const queue = require('./decisionQueue');

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @type {Map<string, { userId: string | null, expiresAt: number, decision: any }>} */
const rows = new Map();
const fake = {
    createPending: async (/** @type {string} */ id, /** @type {string | null} */ userId, /** @type {Date} */ at) => { rows.set(id, { userId, expiresAt: at.getTime(), decision: null }); },
    answerPending: async (/** @type {string} */ id, /** @type {string} */ caller, /** @type {any} */ decision) => {
        const r = rows.get(id);
        if (!r || r.decision || r.expiresAt <= Date.now() || (r.userId && r.userId !== caller)) return false;
        r.decision = decision;
        return true;
    },
    touchPending: async (/** @type {string} */ id, /** @type {string} */ caller, /** @type {Date} */ at) => {
        const r = rows.get(id);
        if (!r || r.decision || (r.userId && r.userId !== caller)) return false;
        r.expiresAt = at.getTime();
        return true;
    },
    readPending: async (/** @type {string} */ id) => { const r = rows.get(id); return r ? { decision: r.decision, expiresAt: r.expiresAt } : null; },
    deletePending: async (/** @type {string} */ id) => { rows.delete(id); },
};

beforeEach(() => { rows.clear(); queue._setSharedForTests(/** @type {any} */ (fake)); });
after(() => queue._setSharedForTests(null));

test('an answer that reached another process is picked up by the process whose stream waits', async () => {
    const { decisionId, promise } = queue.register({ conversationId: 'c1', userId: 'u1' });
    await sleep(5);
    assert.ok(rows.has(decisionId), 'the question is in the shared copy');
    // The other process: it does not hold the question, so it writes the answer to the shared copy.
    assert.strictEqual(await fake.answerPending(decisionId, 'u1', { choice: 'redact' }), true);
    const decision = await Promise.race([promise, sleep(queue.POLL_MS * 3).then(() => 'still waiting')]);
    assert.deepStrictEqual(decision, { choice: 'redact' });
    await sleep(5);
    assert.ok(!rows.has(decisionId), 'the row goes once the stream has its answer');
});

test('resolveAnywhere answers here when the question waits here, and in the shared copy when it does not', async () => {
    const { decisionId, promise } = queue.register({ conversationId: 'c1', userId: 'u1' });
    assert.strictEqual(await queue.resolveAnywhere(decisionId, { choice: 'allow' }, 'u1'), true);
    assert.deepStrictEqual(await promise, { choice: 'allow' });

    // A question of another process: only its row exists here.
    rows.set('dlp_elsewhere', { userId: 'u1', expiresAt: Date.now() + 60_000, decision: null });
    assert.strictEqual(await queue.resolveAnywhere('dlp_elsewhere', { choice: 'block' }, 'u2'), false, 'never someone else\'s question');
    assert.strictEqual(await queue.resolveAnywhere('dlp_elsewhere', { choice: 'block' }, 'u1'), true);
    assert.strictEqual(await queue.resolveAnywhere('dlp_elsewhere', { choice: 'allow' }, 'u1'), false, 'one answer only');
    assert.deepStrictEqual(rows.get('dlp_elsewhere')?.decision, { choice: 'block' });
    assert.strictEqual(await queue.resolveAnywhere('dlp_unknown', { choice: 'block' }, 'u1'), false);
});

test('a heartbeat that reached another process keeps the question alive past its local timer', async () => {
    const { decisionId, promise } = queue.register({ conversationId: 'c1', userId: 'u1', timeoutMs: 40 });
    let settled = false;
    promise.then(() => { settled = true; }, () => { settled = true; });
    await sleep(5);
    // The other process moves the shared expiry.
    assert.strictEqual(await fake.touchPending(decisionId, 'u1', new Date(Date.now() + 200)), true);
    await sleep(100);
    assert.strictEqual(settled, false, 'the local timer ran out, but the shared expiry says the review is still open');
    await assert.rejects(promise, (/** @type {any} */ err) => err.code === 'DLP_TIMEOUT');
});

test('touchAnywhere: here for a local question, in the shared copy for another process\'s', async () => {
    const { decisionId, promise } = queue.register({ conversationId: 'c1', userId: 'u1' });
    assert.strictEqual(await queue.touchAnywhere(decisionId, 'u1'), true);
    assert.strictEqual(await queue.touchAnywhere(decisionId, 'u2'), false);
    queue.resolve(decisionId, { choice: 'block' }, 'u1');
    await promise;
    rows.set('dlp_elsewhere', { userId: 'u1', expiresAt: Date.now() + 1000, decision: null });
    assert.strictEqual(await queue.touchAnywhere('dlp_elsewhere', 'u1'), true);
    assert.ok((rows.get('dlp_elsewhere')?.expiresAt ?? 0) > Date.now() + 60_000, 'the shared expiry moved');
});

test('a shared copy that cannot be reached leaves the local path as it was', async () => {
    queue._setSharedForTests(/** @type {any} */ ({
        createPending: async () => { throw new Error('db down'); },
        readPending: async () => { throw new Error('db down'); },
        deletePending: async () => { throw new Error('db down'); },
        answerPending: async () => { throw new Error('db down'); },
        touchPending: async () => { throw new Error('db down'); },
    }));
    const { decisionId, promise } = queue.register({ conversationId: 'c1', userId: 'u1' });
    assert.strictEqual(await queue.resolveAnywhere(decisionId, { choice: 'redact' }, 'u1'), true);
    assert.deepStrictEqual(await promise, { choice: 'redact' });
    assert.strictEqual(await queue.resolveAnywhere('dlp_elsewhere', { choice: 'redact' }, 'u1'), false);
});

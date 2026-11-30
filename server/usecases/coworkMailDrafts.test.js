// @typecheck strict
/**
 * The drafts overview of a mail task (./coworkMailDrafts.mts): statuses asked of Graph at most once per RECHECK_MS
 * and MAX_CHECKS per request, a known fate never again, the counts, and nothing of the text.
 *
 * Run: cd server && node --test usecases/coworkMailDrafts.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { mailDraftOverview, MAX_CHECKS, RECHECK_MS } = require('./coworkMailDrafts.mts');

const NOW = Date.parse('2026-11-30T12:00:00Z');
const rec = (/** @type {any} */ over = {}) => JSON.stringify({ provider: 'outlook', mailbox: null, draftId: 'D', webLink: 'https://o/D', inThread: true, unverified: [], fingerprint: null, status: 'waiting', checkedAt: null, ...over });
const run = (/** @type {string} */ id, /** @type {any} */ over = {}) => ({ runId: id, startedAt: '2026-11-30T10:00:00Z', subject: `Mail ${id}`, threadId: 'C1', draft: rec({ draftId: `D${id}`, ...over }) });

/** @param {any[]} runs @param {(path: string) => any} reply */
function deps(runs, reply = () => ({ isDraft: true })) {
    /** @type {any[]} */
    const saved = [];
    /** @type {string[]} */
    const asked = [];
    return {
        saved, asked,
        deps: {
            listRuns: async () => runs,
            save: async (/** @type {string} */ _s, /** @type {string} */ runId, /** @type {any} */ r) => { saved.push({ runId, status: r.status, checkedAt: r.checkedAt }); },
            graph: async () => async (/** @type {string} */ path) => { asked.push(path); return reply(path); },
            now: () => NOW,
        },
    };
}

test('waiting drafts are checked and stored; known fates and fresh checks are not asked again', async () => {
    const d = deps([
        run('1'),
        run('2', { status: 'sent_unchanged', checkedAt: '2026-11-30T11:00:00Z' }),
        run('3', { checkedAt: new Date(NOW - RECHECK_MS / 2).toISOString() }),
        run('4', { checkedAt: new Date(NOW - RECHECK_MS).toISOString() }),
    ]);
    const out = await mailDraftOverview('s1', 'u1', d.deps);
    assert.deepStrictEqual(d.saved.map(s => s.runId), ['1', '4']);
    assert.strictEqual(d.asked.length, 2);
    assert.deepStrictEqual(out.drafts.map(r => r.status), ['waiting', 'sent_unchanged', 'waiting', 'waiting']);
    assert.deepStrictEqual(out.totals, { drafts: 4, waiting: 3, sentUnchanged: 1, sentEdited: 0, gone: 0, withFiguresToCheck: 0 });
    assert.deepStrictEqual(Object.keys(out.drafts[0]).sort(), ['inThread', 'runId', 'startedAt', 'status', 'subject', 'unverified', 'webLink']);
});

test('at most MAX_CHECKS asked per request', async () => {
    const d = deps(Array.from({ length: MAX_CHECKS + 5 }, (_, i) => run(String(i))));
    await mailDraftOverview('s1', 'u1', d.deps);
    assert.strictEqual(d.asked.length, MAX_CHECKS);
});

test('without a Microsoft connection the stored statuses are shown, nothing is stored', async () => {
    const d = deps([run('1')]);
    const out = await mailDraftOverview('s1', 'u1', { ...d.deps, graph: async () => null });
    assert.deepStrictEqual(out.drafts.map(r => r.status), ['waiting']);
    assert.deepStrictEqual(d.saved, []);
});

test('a Graph refusal keeps the old status (logged), the overview still answers', async () => {
    const d = deps([run('1')], () => { throw Object.assign(new Error('nope'), { graphStatus: 401 }); });
    const out = await mailDraftOverview('s1', 'u1', d.deps);
    assert.deepStrictEqual(out.drafts.map(r => r.status), ['waiting']);
    assert.deepStrictEqual(d.saved, []);
});

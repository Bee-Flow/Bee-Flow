/**
 * What the feedback routes accept, and what they say when they refuse
 * (routes/feedback.js).
 *
 * The reads are filters over other people's feedback, and a dropped filter is
 * not "no filter" to the person asking:
 *
 *   - `?raitng=down` answered with EVERY rating to someone looking for the
 *     complaints; `?rating=Down` with none at all, which reads as "nobody
 *     complained";
 *   - `/org?limit=` reached SQL unclamped — and `?limit=abc` as NaN, a 500;
 *   - a date the database could not parse was a 500 as well.
 *
 * On the POST, a `source` other than 'agent' or 'direct' was stored as a third
 * word no dashboard tab groups on. And a rating without a `messageId` was
 * filed under the conversation's one `…_none_…` row, so rating a second answer
 * REPLACED the rating of the first (the store upserts on that id).
 *
 * What this file pins:
 *
 *   - the 400 NAMES the field (`query.rating`), not just "invalid request";
 *   - the message is a sentence, including for a field simply left out;
 *   - the store is never reached, so a refused request reads and writes nothing.
 *
 * Run: cd server && node --test routes/feedback.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'q'.repeat(40);

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every store call lands in `touched`. A refused request must leave it empty.
const touched = [];
const fx = { rows: [] };
const pass = (req, res, next) => next();

const MOCKS = {
    '../stores/feedbackStore': {
        saveFeedback: async (row) => { touched.push({ what: 'saveFeedback', args: [row] }); return { id: 'fb-1' }; },
        getFeedback: async (filters, limit) => { touched.push({ what: 'getFeedback', args: [filters, limit] }); return fx.rows; },
        getFeedbackSummary: async (filters) => { touched.push({ what: 'getFeedbackSummary', args: [filters] }); return { total: 0 }; },
        feedbackRowId: ({ conversationId, messageId, userId }) => `${conversationId || 'none'}_${messageId || 'none'}_${userId || 'anon'}`,
    },
    // The organisation here encrypts nothing: what is sealed is stored as it is (core/feedback/sealedText.mts).
    '../core/feedback/sealedText.mts': {
        sealText: async (text) => text || null,
        openText: async (stored) => stored ?? null,
        requestSealDeps: () => ({}),
        SealUnavailableError: class SealUnavailableError extends Error {},
    },
    '../auth/permissions': {
        requireAuth: pass,
        requireSuperAdmin: pass,
        resolveUserOrgIds: async () => new Set(['org-1']),
        isOrgAdminRole: () => true,
        // The /org routes' organisation (routes/monitoringOrg.mts): the caller administers org-1.
        resolveAdminOrgId: async () => 'org-1',
    },
    '../stores/userStore': { getUser: async () => ({ id: 'u1', orgRole: 'org_admin' }), getOrganization: async () => ({ id: 'org-1', name: 'Org One' }) },
    '../db': { getAll: async () => [] },
    '../core/entitlements/entitlements': { requireCapability: () => pass },
};

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:feedback-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}

// The person column (core/privacy/personColumn.js) reaches the database for the audit row and the names.
const audit = { rows: [], fail: false };
const PERSON_MOCKS = {
    '../../db': { run: async (sql, params) => { if (audit.fail) throw new Error('db down'); audit.rows.push(params); } },
    '../../stores/userStore': { getUserAvatarsByIds: async () => [{ id: 'u1', username: 'kim', displayName: 'Kim Jansen' }] },
};
for (const [request, exportsObj] of Object.entries(PERSON_MOCKS)) {
    const mockId = `mock:feedback-validation:person:${request}`;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /core[\\/]privacy[\\/]personColumn\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(PERSON_MOCKS, request)) {
        return `mock:feedback-validation:person:${request}`;
    }
    if (parent && /routes[\\/]feedback\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./feedback');
test.after(() => { Module._resolveFilename = originalResolve; });

// A schema refusal travels as an error to the terminal handler, so the
// harness has to answer one the way index.js does.
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

function dispatch({ method, url, body }) {
    return new Promise((resolve, reject) => {
        const [pathname, search = ''] = url.split('?');
        const query = {};
        for (const [k, v] of new URLSearchParams(search)) query[k] = v;
        const req = {
            method, url, originalUrl: url, path: pathname, body, query, headers: {},
            session: { user: { id: 'u1' } }, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error(`fell through: ${method} ${url}`));
            terminalErrorHandler(err, req, res, (e) => reject(e));
        });
    });
}

test.beforeEach(() => { touched.length = 0; fx.rows = []; audit.rows.length = 0; audit.fail = false; });

test('a misspelled rating filter is refused, instead of answering with every rating', async () => {
    for (const url of ['/?raitng=down', '/org?raitng=down']) {
        const res = await dispatch({ method: 'GET', url });
        assert.strictEqual(res.statusCode, 400, url);
    }
    assert.deepStrictEqual(touched, []);
});

test('?rating=Down is refused in words, instead of an empty list that reads as "nobody complained"', async () => {
    const res = await dispatch({ method: 'GET', url: '/org?rating=Down' });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'rating must be "up" or "down"');
    assert.ok(res.body.details.some((d) => d.path === 'query.rating'));
    assert.deepStrictEqual(touched, []);
});

test('/org clamps its page size like the global list, and refuses one that is not a number', async () => {
    let res = await dispatch({ method: 'GET', url: '/org?limit=100000' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(touched[0].args[1], 500, 'the same cap as GET /');

    touched.length = 0;
    res = await dispatch({ method: 'GET', url: '/org?limit=abc' });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'query.limit'));
    assert.deepStrictEqual(touched, [], 'NaN never reaches the SQL LIMIT');
});

test('a date the database cannot read is refused; one it can is handed over as ISO text', async () => {
    let res = await dispatch({ method: 'GET', url: '/org/summary?startDate=last-week' });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'startDate is a date, like 2026-09-01T00:00:00Z.');
    assert.deepStrictEqual(touched, []);

    res = await dispatch({ method: 'GET', url: '/summary?startDate=2026-09-01&endDate=2026-09-22T12:00:00Z' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(touched[0].args[0], { startDate: '2026-09-01T00:00:00.000Z', endDate: '2026-09-22T12:00:00.000Z' });
});

test('the admin dashboards\' own query strings still read', async () => {
    const qs = 'startDate=2026-08-23T00:00:00.000Z&endDate=2026-09-22T00:00:00.000Z';
    for (const url of [`/?${qs}`, `/summary?${qs}`, `/org?${qs}`, `/org/summary?${qs}`]) {
        const res = await dispatch({ method: 'GET', url });
        assert.strictEqual(res.statusCode, 200, url);
    }
});

test('the summaries say which organisation they cover; only /org takes an orgId', async () => {
    const org = await dispatch({ method: 'GET', url: '/org/summary?orgId=org-1' });
    assert.strictEqual(org.statusCode, 200);
    assert.deepStrictEqual(org.body.scope, { organizationId: 'org-1', organizationName: 'Org One', allOrganizations: false });
    assert.strictEqual(touched[0].args[0].organizationId, 'org-1');

    const all = await dispatch({ method: 'GET', url: '/summary' });
    assert.deepStrictEqual(all.body.scope, { organizationId: null, organizationName: null, allOrganizations: true });

    touched.length = 0;
    const ignored = await dispatch({ method: 'GET', url: '/summary?orgId=org-1' });
    assert.strictEqual(ignored.statusCode, 400, 'the instance-wide summary refuses a filter it would not apply');
    assert.deepStrictEqual(touched, []);
});

test('a rating with an unknown source is refused rather than filed under a heading no tab shows', async () => {
    const res = await dispatch({ method: 'POST', url: '/', body: { rating: 'up', messageId: 'm1', source: 'Direct' } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'source is "agent" or "direct".');
    assert.deepStrictEqual(touched, []);
});

test('a rating without the message it rates is refused — the next one would have overwritten it', async () => {
    for (const body of [
        { conversationId: 'c1', rating: 'up' },
        { conversationId: 'c1', messageId: null, rating: 'down' },
        { conversationId: 'c1', messageId: '   ', rating: 'down' },
    ]) {
        const res = await dispatch({ method: 'POST', url: '/', body });
        assert.strictEqual(res.statusCode, 400, JSON.stringify(body));
        assert.strictEqual(res.body.error, 'Say which message the rating is for (messageId).');
        assert.ok(res.body.details.some((d) => d.path === 'body.messageId'));
    }
    const typo = await dispatch({ method: 'POST', url: '/', body: { conversationId: 'c1', messageID: 'm2', rating: 'down' } });
    assert.strictEqual(typo.statusCode, 400, 'a misspelled messageId is refused too');
    assert.deepStrictEqual(touched, [], 'no rating was written over another');
});

test('two ratings in one conversation reach the store as two messages', async () => {
    await dispatch({ method: 'POST', url: '/', body: { conversationId: 'c1', messageId: 'm1', rating: 'up' } });
    await dispatch({ method: 'POST', url: '/', body: { conversationId: 'c1', messageId: 42, rating: 'down' } });
    const ids = touched.filter((t) => t.what === 'saveFeedback').map((t) => t.args[0].messageId);
    assert.deepStrictEqual(ids, ['m1', '42'], 'a numeric message id is kept, as text');
});

test('a rating left out is refused in words, not with "Required"', async () => {
    const res = await dispatch({ method: 'POST', url: '/', body: { messageId: 'm1' } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'rating must be "up" or "down"');
    assert.ok(res.body.details.some((d) => d.path === 'body.rating'));
    assert.deepStrictEqual(touched, []);
});

test('a snapshot that is not a list of messages is refused', async () => {
    const res = await dispatch({ method: 'POST', url: '/', body: { messageId: 'm1', rating: 'down', conversationSnapshot: 'the whole chat' } });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body.conversationSnapshot'));
    assert.deepStrictEqual(touched, []);
});

test('the web chat\'s rating, snapshot and all, is saved as sent', async () => {
    const body = {
        conversationId: 'c1', messageId: 'm7', agentId: 'a1', agentName: 'Helper',
        model: 'claude-x', modelTier: null, rating: 'down', comment: 'Wrong year',
        source: 'direct',
        conversationSnapshot: [{ id: 'm6', role: 'user', content: 'When?', timestamp: 1, model: null }],
    };
    const res = await dispatch({ method: 'POST', url: '/', body });
    assert.strictEqual(res.statusCode, 200);
    const row = touched.find((t) => t.what === 'saveFeedback').args[0];
    assert.strictEqual(row.source, 'direct');
    assert.strictEqual(row.comment, 'Wrong year');
    // Changed on purpose: the conversation reaches the store as the text that is sealed (here: not encrypted).
    assert.deepStrictEqual(JSON.parse(row.conversationSnapshot), body.conversationSnapshot);
});

test('the phone\'s rating — no model, no comment — is saved with the defaults filled server-side', async () => {
    const res = await dispatch({
        method: 'POST', url: '/',
        body: { conversationId: null, messageId: 'm1', agentId: null, agentName: null, rating: 'up', source: 'agent' },
    });
    assert.strictEqual(res.statusCode, 200);
    const row = touched.find((t) => t.what === 'saveFeedback').args[0];
    assert.strictEqual(row.rating, 'up');
    assert.strictEqual(row.conversationSnapshot, null);
});

const dispatchGet = (url) => dispatch({ method: 'GET', url });

// ═══ The person behind a row ═════════════════════════════════════════

const pseudonym = require('../core/privacy/pseudonym');
const ORG_LABEL = pseudonym.pseudonymFor('u1', 'org-1', process.env.SESSION_SECRET);
const ORG_ID = pseudonym.pseudonymId('u1', 'org-1', process.env.SESSION_SECRET);

test('feedback: rows carry the Adoption pseudonym and no user id by default', async () => {
    fx.rows = [{ id: 'f1', rating: 'up', user_id: 'u1' }, { id: 'f2', rating: 'down', user_id: null }];
    const res = dispatchGet('/org');
    const out = await res;
    assert.strictEqual(out.statusCode, 200);
    const rows = out.body;
    assert.deepStrictEqual(rows[0].person, { id: ORG_ID, name: ORG_LABEL });
    assert.match(rows[0].person.name, /^Member · [A-Z2-9]{4}$/);
    assert.strictEqual(rows[1].person, null, 'an anonymous row stays null');
    assert.ok(rows.every((r) => !('user_id' in r)));
    assert.strictEqual(audit.rows.length, 0, 'no reveal, no audit row');
    assert.ok(!JSON.stringify(out.body).includes('Kim'));
});

test('feedback: reveal=true records the audit row first and names the person', async () => {
    fx.rows = [{ id: 'f1', rating: 'up', user_id: 'u1' }, { id: 'f2', rating: 'down', user_id: null }];
    const out = await dispatchGet('/org?reveal=true');
    assert.strictEqual(out.statusCode, 200);
    assert.strictEqual(audit.rows.length, 1);
    assert.strictEqual(audit.rows[0][1], 'usage_quality_people_revealed');
    assert.strictEqual(audit.rows[0][2], 'org-1');
    const rows = out.body;
    assert.deepStrictEqual(rows[0].person, { id: 'u1', name: 'Kim Jansen' });
    assert.strictEqual(rows[1].person, null);
    assert.ok(rows.every((r) => !('user_id' in r)));
});

test('feedback: a failed audit write answers 503 audit_unavailable and no rows', async () => {
    fx.rows = [{ id: 'f1', rating: 'up', user_id: 'u1' }, { id: 'f2', rating: 'down', user_id: null }];
    audit.fail = true;
    const out = await dispatchGet('/org?reveal=true');
    assert.strictEqual(out.statusCode, 503);
    assert.strictEqual(out.body.code, 'audit_unavailable');
    assert.ok(!JSON.stringify(out.body).includes('Kim'));
});

test('feedback: reveal must be true or false', async () => {
    const out = await dispatchGet('/org?reveal=yes');
    assert.strictEqual(out.statusCode, 400);
    assert.strictEqual(audit.rows.length, 0);
});

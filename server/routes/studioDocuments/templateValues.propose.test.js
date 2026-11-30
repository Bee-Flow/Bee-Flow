/**
 * POST /api/studio-documents/:id/values/propose (routes/studioDocuments/templateValues.mts):
 * "Let Bee fill in from a source". DB-free: the store, the source reader and the
 * model are fakes handed to the router factory; the request goes through express
 * (body validation, error answers) for real. Organisation isolation against the
 * real store: tenantIsolation.matrix.test.js.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { makeTemplateValuesRouter } = require('./templateValues.mts');

const CONTRACT = { parameters: [{ key: 'client_name', type: 'text', label: 'Client name', required: true }] };
const pass = (_req, _res, next) => next();

function fakeStore() {
    const docs = new Map([
        ['doc-1', { id: 'doc-1', userId: 'alice', name: 'Offer', kind: 'document', settings: { contract: CONTRACT } }],
        ['doc-viewer', { id: 'doc-viewer', userId: 'bob', name: 'Read only', kind: 'document', sharingRole: 'viewer', settings: { contract: CONTRACT } }],
        ['tpl-1', { id: 'tpl-1', userId: 'alice', name: 'A template', kind: 'template', settings: { contract: CONTRACT } }],
    ]);
    const writes = [];
    return {
        writes,
        async getDocument(id, userId) {
            const d = docs.get(id);
            return d && (d.userId === userId || d.sharingRole) ? structuredClone(d) : null;
        },
        async updateDocument(id, userId, updates) { writes.push({ id, userId, updates }); return null; },
    };
}

async function withServer(deps, fn) {
    const app = express();
    app.use(express.json());
    const requireAuth = (req, _res, next) => { req.session = { user: { id: String(req.headers['x-user'] || 'alice'), organizationId: 'org-1' } }; next(); };
    const store = deps.store || fakeStore();
    app.use('/api/studio-documents', makeTemplateValuesRouter({ store: () => store, requireAuth, limiter: pass, proposeLimiter: pass, limit: async () => null, ...deps }));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/api/studio-documents`;
    const propose = async (id, body, user = 'alice') => {
        const res = await fetch(`${base}/${id}/values/propose`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
    };
    try { await fn(propose, store); } finally { server.close(); }
}

const MEETING = { kind: 'meeting', name: 'Kick-off Van Dijk', text: 'Van Dijk BV asked for a quote.' };

test('reads the chosen meeting for the person, asks for proposals, and saves nothing', async () => {
    const seen = [];
    await withServer({
        readSource: async (ref, _req, who) => { seen.push({ ref, who }); return MEETING; },
        proposer: async (doc, source, who) => ({ source: { kind: source.kind, name: source.name }, proposals: [{ key: 'client_name', value: `Van Dijk BV (${doc.id}, ${who.userId})` }] }),
    }, async (propose, store) => {
        const res = await propose('doc-1', { source: { kind: 'meeting', id: 'm-1' } });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { source: { kind: 'meeting', name: 'Kick-off Van Dijk' }, proposals: [{ key: 'client_name', value: 'Van Dijk BV (doc-1, alice)' }] });
        assert.deepEqual(seen, [{ ref: { kind: 'meeting', id: 'm-1' }, who: { userId: 'alice', orgId: 'org-1' } }]);
        assert.equal(store.writes.length, 0, 'a proposal is not a value until the person confirms it');
    });
});

test('a source the person cannot open, the document itself, a template or a read-only document is refused', async () => {
    const proposer = async () => assert.fail('never asked');
    await withServer({ readSource: async () => null, proposer }, async (propose) => {
        const missing = await propose('doc-1', { source: { kind: 'document', id: 'other' } });
        assert.equal(missing.status, 404);
        assert.equal(missing.body.code, 'fill_source_not_found');
        assert.equal((await propose('doc-1', { source: { kind: 'document', id: 'doc-1' } })).body.code, 'fill_source_self');
        assert.equal((await propose('tpl-1', { source: { kind: 'meeting', id: 'm-1' } })).status, 400);
        assert.equal((await propose('doc-viewer', { source: { kind: 'meeting', id: 'm-1' } }, 'carol')).status, 403);
        assert.equal((await propose('nope', { source: { kind: 'meeting', id: 'm-1' } })).status, 404);
    });
});

test('the body names a meeting or a document, and the AI limit and a failing model have their own answers', async () => {
    await withServer({ readSource: async () => MEETING, proposer: async () => assert.fail('never asked') }, async (propose) => {
        const bad = await propose('doc-1', { source: { kind: 'chat', id: 'c-1' } });
        assert.equal(bad.status, 400);
    });
    await withServer({ readSource: async () => MEETING, limit: async () => 'Your AI budget is used up.', proposer: async () => assert.fail('never asked') }, async (propose) => {
        const res = await propose('doc-1', { source: { kind: 'meeting', id: 'm-1' } });
        assert.equal(res.status, 402);
        assert.equal(res.body.code, 'ai_limit_reached');
    });
    const blocked = Object.assign(new Error('The privacy policy does not allow sending this source to the AI.'), { status: 422, errorClass: 'fill_propose_blocked' });
    await withServer({ readSource: async () => MEETING, proposer: async () => { throw blocked; } }, async (propose) => {
        const res = await propose('doc-1', { source: { kind: 'meeting', id: 'm-1' } });
        assert.equal(res.status, 422);
        assert.equal(res.body.code, 'fill_propose_blocked');
    });
    await withServer({ readSource: async () => MEETING, proposer: async () => { throw new Error('socket hang up'); } }, async (propose) => {
        const res = await propose('doc-1', { source: { kind: 'meeting', id: 'm-1' } });
        assert.equal(res.status, 502);
        assert.equal(res.body.code, 'fill_propose_failed');
    });
});

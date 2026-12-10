'use strict';

/**
 * The derive routes (routes/studioAppDerive.mts): owner only with the uniform 404, closed bodies,
 * a real run answered 202 and a dry run 200, a busy table 409, and each answer passed on. The work
 * is injected; the gates (sign-in, manage_apps, the limiters) are the route contract's and the
 * tenant matrix's to prove, so they are left out here.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioAppDerive.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { deriveRouter } = require('./studioAppDerive.mts');
const { HttpError } = require('../core/http/errors');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1', secretSetting: 'not for the work' };
const TABLE = { id: 'tbl_prices1', key: 'prices', fields: [{ key: 'description', type: 'text' }, { key: 'speeds', type: 'number' }] };
const model = { tables: [TABLE], connectors: [] };
const RULE = { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)SPD'] };

let server;
let base;
let calls;
let startImpl;

before(async () => {
    const web = express();
    web.use((req, _res, next) => { req.session = { user: { id: String(req.headers['x-user'] || '') } }; next(); });
    web.use('/api/studio-apps', deriveRouter({
        gates: [],
        deps: {
            getApp: async (id) => (id === app.id ? app : null),
            getModel: async () => model,
            start: async (ctx) => { calls.push(['start', ctx]); return startImpl(ctx); },
            status: async (ctx) => { calls.push(['status', ctx]); return { jobId: '7', status: 'running', rows: 10, done: 4, changed: 3, errors: 0, startedAt: '2026-01-01T00:00:00.000Z', endedAt: null }; },
            pending: async (ctx) => { calls.push(['pending', ctx]); return { rulesChanged: true, stale: false }; },
            dryRun: async (ctx, opts) => { calls.push(['dryRun', ctx, opts]); return { dryRun: true, rows: 10, wouldChange: 2, sample: [], errors: 0, total: 10 }; },
            tryRules: async (ctx, input) => { calls.push(['try', ctx, input]); return { rows: [{ input: { description: 'A 3SPD' }, output: { speeds: 3 }, errors: [] }], fill: { speeds: 1 } }; },
            propose: async (ctx, body, who) => { calls.push(['propose', ctx, body, who]); return { rules: [RULE], fields: [], fill: { speeds: 0.8 }, sampled: 120 }; },
        },
    }));
    web.use(require('../core/http/terminalErrorHandler').terminalErrorHandler);
    server = http.createServer(web);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}/api/studio-apps`;
});
after(() => new Promise((r) => server.close(r)));
beforeEach(() => { calls = []; startImpl = async () => ({ jobId: '7', status: 'running', finished: Promise.resolve() }); });

async function call(method, tail, user, body) {
    const res = await fetch(`${base}/${tail}`, {
        method, headers: { 'content-type': 'application/json', 'x-user': user },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    return { status: res.status, body: await res.json() };
}
const at = (tail, appId = app.id, tableId = TABLE.id) => `${appId}/data/tables/${tableId}/derive/${tail}`;

test('someone other than the owner gets the 404 of an app that does not exist, on every route, and nothing runs', async () => {
    for (const [method, tail, body] of [['POST', 'run', {}], ['GET', 'run'], ['POST', 'try', { rules: [RULE] }], ['POST', 'propose', { from: 'description' }]]) {
        const r = await call(method, at(tail), 'someone-else', body);
        assert.deepEqual([r.status, r.body.error], [404, 'App not found'], `${method} ${tail}`);
        const gone = await call(method, at(tail, 'app-none'), OWNER, body);
        assert.deepEqual([gone.status, gone.body.error], [404, 'App not found']);
    }
    assert.deepEqual(calls, []);
});

test('a table the app does not have is a 404', async () => {
    const r = await call('POST', at('run', app.id, 'tbl_other'), OWNER, {});
    assert.deepEqual([r.status, r.body.error], [404, 'Table not found']);
    assert.deepEqual(calls, []);
});

test('a table the designer has not saved yet: try and propose with sample rows work on it as an empty table; without rows, and for a run, it is a 404', async () => {
    const draft = 'tbl_newone01';
    const tried = await call('POST', at('try', app.id, draft), OWNER, { rules: [RULE], rows: [{ description: 'A 3SPD' }], fields: [{ key: 'description', type: 'text' }] });
    assert.equal(tried.status, 200);
    assert.deepEqual(calls[0][1].table, { id: draft, key: '', fields: [] });
    assert.equal(calls[0][1].model, model);
    const proposed = await call('POST', at('propose', app.id, draft), OWNER, { from: 'description', rows: [{ description: 'A 3SPD' }] });
    assert.equal(proposed.status, 200);
    assert.deepEqual(calls[1][1].table, { id: draft, key: '', fields: [] });
    calls = [];
    for (const [method, tail, body] of [['POST', 'try', { rules: [RULE] }], ['POST', 'try', { rules: [RULE], rows: [] }], ['POST', 'propose', { from: 'description' }],
        ['POST', 'run', {}], ['POST', 'run', { dryRun: true, rules: [RULE] }], ['GET', 'run']]) {
        const r = await call(method, at(tail, app.id, draft), OWNER, body);
        assert.deepEqual([r.status, r.body.error], [404, 'Table not found'], `${method} ${tail} ${JSON.stringify(body)}`);
    }
    assert.deepEqual(calls, []);
    const stranger = await call('POST', at('try', app.id, draft), 'someone-else', { rules: [RULE], rows: [{ description: 'A 3SPD' }] });
    assert.deepEqual([stranger.status, stranger.body.error], [404, 'App not found']);
});

test('a run starts the job and answers 202 with it; the work gets the app, the model and the table only', async () => {
    const r = await call('POST', at('run'), OWNER, {});
    assert.deepEqual([r.status, r.body], [202, { jobId: '7', status: 'running' }]);
    const [what, ctx] = calls[0];
    assert.equal(what, 'start');
    assert.deepEqual(ctx.app, { id: app.id, userId: OWNER, organizationId: 'org-1' });
    assert.equal(ctx.table, TABLE);
    assert.equal(ctx.model, model);
});

test('a dry run answers 200 with what would change and starts nothing', async () => {
    const r = await call('POST', at('run'), OWNER, { dryRun: true, sample: 5 });
    assert.deepEqual([r.status, r.body], [200, { dryRun: true, rows: 10, wouldChange: 2, sample: [], errors: 0, total: 10 }]);
    assert.deepEqual(calls.map((c) => c[0]), ['dryRun']);
    assert.deepEqual(calls[0][2], { sample: 5 });
});

test('a dry run of unsaved rules passes the rules and the draft fields they fill to the work', async () => {
    const fields = [{ key: 'size_mm', type: 'number', name: 'Size' }];
    const r = await call('POST', at('run'), OWNER, { dryRun: true, rules: [RULE], fields });
    assert.equal(r.status, 200);
    assert.deepEqual(calls.map((c) => c[0]), ['dryRun']);
    assert.deepEqual(calls[0][2], { rules: [RULE], fields });
});

test('unsaved rules are only tried in a dry run: a real run with rules is a 400 and starts nothing', async () => {
    const r = await call('POST', at('run'), OWNER, { rules: [RULE] });
    assert.deepEqual([r.status, r.body.code], [400, 'rules_need_dry_run']);
    assert.deepEqual(calls, []);
});

test('a table whose rules are running answers 409 derive_busy', async () => {
    startImpl = async () => { throw new HttpError(409, 'derive_busy', 'The rules are already running over this table. Wait until that run is done.'); };
    const r = await call('POST', at('run'), OWNER, {});
    assert.deepEqual([r.status, r.body.code], [409, 'derive_busy']);
});

test('the run body is closed and typed', async () => {
    for (const body of [{ dryRun: 'yes' }, { sample: 1000 }, { sample: 1.5 }, { rules: [] }]) {
        const r = await call('POST', at('run'), OWNER, body);
        assert.equal(r.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(calls, []);
});

test('the progress of the newest run is read as { job, pending }', async () => {
    const r = await call('GET', at('run'), OWNER);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.pending, { rulesChanged: true, stale: false });
    assert.deepEqual(r.body.job, { jobId: '7', status: 'running', rows: 10, done: 4, changed: 3, errors: 0, startedAt: '2026-01-01T00:00:00.000Z', endedAt: null });
});

test('try passes the rules and the rows on and answers what the rules made of them', async () => {
    const r = await call('POST', at('try'), OWNER, { rules: [RULE], rows: [{ description: 'A 3SPD' }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { rows: [{ input: { description: 'A 3SPD' }, output: { speeds: 3 }, errors: [] }], fill: { speeds: 1 } });
    assert.deepEqual(calls[0][2], { rules: [RULE], rows: [{ description: 'A 3SPD' }] });
    const stored = await call('POST', at('try'), OWNER, { rules: [RULE], sample: 50 });
    assert.equal(stored.status, 200);
    assert.deepEqual(calls[1][2], { rules: [RULE], sample: 50 });
    const drafted = await call('POST', at('try'), OWNER, { rules: [RULE], fields: [{ key: 'speeds', type: 'number', name: 'Speeds' }] });
    assert.equal(drafted.status, 200);
    assert.deepEqual(calls[2][2].fields, [{ key: 'speeds', type: 'number', name: 'Speeds' }]);
    const sampleOnly = await call('POST', at('try'), OWNER, { rules: [], sample: 200 });
    assert.equal(sampleOnly.status, 200, 'no rules asks for the stored rows themselves');
    const destination = { kind: 'details', table: 'tbl_specs001', link: 'fld_link0001' };
    const details = await call('POST', at('try'), OWNER, { rules: [RULE], rows: [{ description: 'A 3SPD' }], destination });
    assert.equal(details.status, 200);
    assert.deepEqual(calls[4][2].destination, destination);
});

test('try refuses a body without rules, with too many, with rows that are no objects, or with a key it does not know', async () => {
    const many = Array.from({ length: 41 }, () => RULE);
    const badFields = [{ rules: [RULE], fields: [{ key: 'x' }] }, { rules: [RULE], fields: [{ key: 'x', type: 'text', extra: 1 }] },
        { rules: [RULE], destination: { kind: 'details', table: 'tbl_specs001' } }, { rules: [RULE], destination: { kind: 'elsewhere' } }, { rules: [RULE], destination: { kind: 'fields', table: 'x' } }];
    for (const body of [{}, { rules: many }, { rules: 'x' }, { rules: [RULE], rows: ['text'] }, { rules: [RULE], sample: 0 }, { rules: [RULE], dryRun: true }, ...badFields]) {
        const r = await call('POST', at('try'), OWNER, body);
        assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.deepEqual(calls, []);
});

test('propose passes the request and who asks on, and answers the proposal', async () => {
    const r = await call('POST', at('propose'), OWNER, { from: 'description', goal: 'the number of speeds', targets: ['speeds'], unmatched: ['X 12 SPEED'] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { rules: [RULE], fields: [], fill: { speeds: 0.8 }, sampled: 120 });
    assert.deepEqual(calls[0][2], { from: 'description', goal: 'the number of speeds', targets: ['speeds'], unmatched: ['X 12 SPEED'] });
    assert.deepEqual(calls[0][3], { userId: OWNER });
    const sampled = await call('POST', at('propose'), OWNER, { from: 'notes', rows: [{ notes: 'TORVEL BIKE 11SPD' }] });
    assert.equal(sampled.status, 200);
    assert.deepEqual(calls[1][2].rows, [{ notes: 'TORVEL BIKE 11SPD' }]);
});

test('propose refuses a body without a source field or with fields it does not take', async () => {
    for (const body of [{}, { from: '' }, { from: 'description', goal: 'x'.repeat(1001) }, { from: 'description', targets: Array.from({ length: 13 }, (_, i) => `f${i}`) }, { from: 'description', rules: [] }, { from: 'description', rows: ['text'] }]) {
        const r = await call('POST', at('propose'), OWNER, body);
        assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.deepEqual(calls, []);
});

test('the router that is mounted has its own gates in front of every route', () => {
    const { studioAppDeriveRouter } = require('./studioAppDerive.mts');
    const routes = studioAppDeriveRouter.stack.filter((l) => l.route).map((l) => [Object.keys(l.route.methods)[0], l.route.path, l.route.stack.length]);
    assert.deepEqual(routes.map(([m, p]) => `${m} ${p}`), [
        'post /:id/data/tables/:tableId/derive/run', 'get /:id/data/tables/:tableId/derive/run',
        'post /:id/data/tables/:tableId/derive/try', 'post /:id/data/tables/:tableId/derive/propose',
    ]);
    for (const [, path, handlers] of routes) assert.ok(handlers >= 5, `${path}: sign-in, manage_apps, a limiter, the schema, the handler`);
    const limiters = require('../appStudio/rateLimits.js');
    assert.deepEqual(['deriveRunLimiter', 'deriveTryLimiter', 'deriveProposeLimiter'].map((n) => limiters[n].limiterName), ['studio-derive-run', 'studio-derive-try', 'studio-derive-propose']);
});

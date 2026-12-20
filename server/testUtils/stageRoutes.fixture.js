'use strict';

// Shared HTTP harness with real stage rows and a fresh set of projects per test.
const { before, after } = require('node:test');
const http = require('node:http');
const express = require('express');
const { newPglite } = require('./pgliteTemplate');

const { makeProjectStore, applyProjectSchema } = require('../stores/projectStore');
const { makeSolutionStageStore, applySolutionStageSchema } = require('../stores/solutionStageStore');
const { pgliteDb, dbFacade } = require('./pgliteDb');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');
const { makeStagesRouter } = require('../routes/projects/stages');

const runDdl = (pg) => async (_tag, statements) => {
    for (const stmt of statements) await pg.exec(typeof stmt === 'string' ? stmt : stmt.sql);
};

// ── The world ─────────────────────────────────────────────────────────────────

let pg;
let projects;
let store;
let server;
let base;

/** Per test: ids, shares and the doubles' state. */
let w;
let seq = 0;

const fx = {
    locked: new Set(),
    calls: [],
    admit: null,
    plan: null,
    notified: [],
    activity: [],
};

const ORG_ADMINS = new Set(['oa']);

/** An in-memory blueprint store: stamps, releases, the ref ledger and payloads. */
function makeBlueprint() {
    const bp = {
        stamps: new Map(),
        releases: [],
        refs: [],
        payloads: new Map(),
        async listStamps(projectId) { return new Map(bp.stamps.get(projectId) || []); },
        async listPipelineReleases(_id, { limit = 50 } = {}) {
            return bp.releases.filter(r => r.channel !== 'gallery').slice(0, limit).map(({ manifest, ...meta }) => meta);
        },
        async getRelease(_id, releaseId) { return bp.releases.find(r => r.id === releaseId) || null; },
        async getReleasePayloads(releaseId) { return bp.payloads.get(releaseId) || []; },
        async refsFor() { return bp.refs; },
    };
    return bp;
}

function stamp(ref, kind, entityId, over = {}) {
    return { ref, kind, entityId, installHash: null, retiredAt: null, ...over };
}

async function fresh() {
    seq += 1;
    const dev = await projects.createProject({ name: `Invoices ${seq}`, ownerId: 'owner', organizationId: 'org1', kind: 'solution' });
    const [uat, prd] = await store.createStages({ devProject: dev, stages: ['uat', 'prd'], actorId: 'owner' });
    const ws = await projects.createProject({ name: `Team ${seq}`, ownerId: 'owner', organizationId: 'org1' });
    // SE / SV of UAT, a viewer of PRD, a Dev editor and a Dev viewer.
    await projects.shareProject(uat.projectId, 'user', 'se', 'editor');
    await projects.shareProject(uat.projectId, 'user', 'sv', 'viewer');
    await projects.shareProject(prd.projectId, 'user', 'pv', 'viewer');
    await projects.shareProject(dev.id, 'user', 'de', 'editor');
    await projects.shareProject(dev.id, 'user', 'dv', 'viewer');
    w = {
        dev, uat, prd, ws,
        bp: makeBlueprint(),
        shapes: new Map(),
        automations: [],
        webhooks: new Map(),
    };
    fx.locked.clear();
    fx.calls.length = 0;
    fx.notified.length = 0;
    fx.activity.length = 0;
    fx.admit = null;
    fx.plan = null;
    return w;
}

const ADMITTED = (over = {}) => ({
    id: 'dep_1', solutionId: w.dev.id, stageProjectId: w.uat.projectId, stage: 'uat', kind: 'deploy', status: 'queued',
    releaseId: 'rel_1', releaseSeq: 3, requestKey: 'SECRET-KEY', leaseOwner: 'worker-1', ...over,
});

function deps() {
    return {
        requireFeature: (feature) => (req, res, next) => (fx.locked.has(feature)
            ? res.status(403).json({ error: 'feature_locked', feature }) : next()),
        stageStore: store,
        projectStore: projects,
        blueprintStore: w.bp,
        getProjectRole: (userId, projectId) => projects.getProjectRole(userId, projectId, []),
        isOrgAdminForOrg: async (req) => ORG_ADMINS.has(req.session.user.id),
        logActivity: async (projectId, actorId, action, details) => { fx.activity.push({ projectId, actorId, action, details }); },
        notify: async (n) => { fx.notified.push(n); },
        runner: {
            workerId: 'w1',
            async admit(input) {
                fx.calls.push(['admit', input]);
                if (fx.admit) return fx.admit(input);
                return { deployment: ADMITTED({ kind: input.kind, stage: input.stage }), replayed: false };
            },
            async resumeStale() { fx.calls.push(['resumeStale']); return []; },
        },
        plan: async (input) => {
            fx.calls.push(['plan', input]);
            if (fx.plan) return fx.plan(input);
            return { kind: input.kind, planHash: 'ph_1', acknowledgementsRequired: [{ code: 'stage.remove' }], blocking: [] };
        },
        cutRelease: async (input) => {
            fx.calls.push(['cut', input]);
            const release = { id: 'rel_9', seq: 9, publishedAt: '2026-10-01T00:00:00Z', notes: { changes: [] }, gate: { blocked: false } };
            return { release, reused: false, replayed: false, findings: [] };
        },
        readStageShape: async (_kind, id) => w.shapes.get(id) || null,
        automationStore: {
            getAutomationsForProject: async () => w.automations,
            getAutomation: async (id) => w.automations.find(a => a.id === id) || null,
            getWebhooksForAutomation: async (id) => w.webhooks.get(id) || [],
        },
        goLive: {
            activateCore: async ({ automation }) => { automation.isActive = true; fx.calls.push(['activate', automation.id]); return { ok: true, automation }; },
            deactivateCore: async ({ automation }) => { automation.isActive = false; fx.calls.push(['deactivate', automation.id]); return { ok: true, automation }; },
        },
        setAppAudience: async (input) => { fx.calls.push(['appAudience', input.publishing]); return { ok: true, isPublished: input.publishing, sharedGroups: [] }; },
        appAudienceDeps: {}, syncAppTriggers: async (id) => { fx.calls.push(['triggers', id]); },
        validateSharedGroupsForOrg: async (_org, groups) => groups,
        webpageStore: { setWebpagePublished: async (...a) => { fx.calls.push(['webpage', ...a.slice(0, 2)]); return true; } },
        agentStore: { setAgentPublished: async (...a) => { fx.calls.push(['agent', ...a.slice(0, 2)]); return true; } },
        userStore: { getUser: async (id) => ({ id, name: `User ${id}` }) },
        releaseGate: async () => ({ blocked: false, findings: [{ code: 'x' }] }),
        readCutState: async () => ({ tokens: { 'automation:a1': { version: 2 }, 'app:new': { v: 1 } } }),
        readSourceCut: async () => ({ tokens: { 'automation:a1': { version: 1 }, 'app:gone': { v: 1 } } }),
        publicBaseUrl: () => 'https://bee.test',
        webhookUrl: (id) => `https://bee.test/api/automation/webhook/${id}`,
        defer: (fn) => fn(),
        bindingDeps: {
            get solutionStageStore() { return store; },
            ownersOf: async () => new Map([['tbl_dev', { projectId: w.dev.id, stage: 'dev' }]]),
        },
    };
}

// ── HTTP ──────────────────────────────────────────────────────────────────────

function call(user, method, path, body) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const headers = { ...(user ? { 'x-user': user } : {}), ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) };
        const req = http.request(`${base}${path}`, { method, headers }, (r) => {
            let text = '';
            r.on('data', (c) => { text += c; });
            r.on('end', () => {
                let json = null;
                if (text) {
                    try { json = JSON.parse(text); } catch (error) { reject(error); return; }
                }
                resolve({ status: r.statusCode, body: json });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

const P = () => `/api/projects/${w.dev.id}`;
const statusOf = async (user, method, path, body) => (await call(user, method, path, body)).status;

before(async () => {
    pg = newPglite();
    await applyProjectSchema({ exec: (sql) => pg.exec(sql), runDdl: runDdl(pg) });
    await applySolutionStageSchema({ runDdl: runDdl(pg) });
    const { db } = pgliteDb(pg);
    projects = makeProjectStore(dbFacade(db));
    store = makeSolutionStageStore(db, { projectStore: projects });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const u = req.headers['x-user']; req.session = u ? { user: { id: u, organizationId: 'org1' }, isAuthenticated: true } : {}; next(); });
    // The router is built per request from the CURRENT doubles: `deps()` reads the test's world.
    app.use('/api/projects', (req, res, next) => makeStagesRouter(deps())(req, res, next));
    app.use(terminalErrorHandler);
    await new Promise((resolve) => { server = app.listen(0, resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await pg.close();
});

function stageFixture() {
    return { pg, store, projects, seq, w };
}

module.exports = { stageFixture, stamp, fresh, deps, ADMITTED, fx, P, call, statusOf };

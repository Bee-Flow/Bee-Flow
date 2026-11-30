// @typecheck
/**
 * GET /api/search (routes/globalSearch.mts): the contract, with every store
 * injected. What is pinned:
 *   - each member kind searches through its own list's store function and
 *     returns { id, name, … } with a server-built excerpt where text matched,
 *   - agents leave out system agents,
 *   - a gated kind is left out and is not an error; a kind that throws is in
 *     `errors`, the answer is still 200; `searched` names what answered,
 *   - project chats and project items come only from projects where the
 *     member holds a role,
 *   - under encryption `scope.chats` says how far the chat search read, and
 *     `?older=` searches the next window, chats only,
 *   - a query under two characters touches no store; an unknown key is a 400.
 *
 * Run: cd server && node --test routes/globalSearch.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');

const { makeGlobalSearchRouter } = require('./globalSearch.mts');

/** @param {Record<string, any>} [over] */
function memberDeps(over = {}) {
    /** @type {Record<string, number>} */
    const calls = {};
    /** @param {string} n */
    const bump = (n) => { calls[n] = (calls[n] || 0) + 1; };
    const deps = {
        calls,
        agentStore: {
            searchConversations: async (/** @type {string} */ _u, /** @type {string} */ _q, /** @type {any} */ filters) => {
                bump('agentChats');
                Object.assign(filters.scope, { encrypted: true, scanned: 200, truncated: filters.scanOffset === 0, nextOffset: filters.scanOffset + 200 });
                return [{ id: 'c1', title: 'Quarterly figures', snippet: '…the zebra crossed…', match_role: 'assistant', agent_id: 'ag1', agent_name: 'Helper', updated_at: '2026-01-02' }];
            },
            searchDirectConversations: async (/** @type {string} */ _u, /** @type {string} */ _q, /** @type {any} */ filters) => {
                Object.assign(filters.scope, { encrypted: true, scanned: 12, truncated: false, nextOffset: filters.scanOffset });
                return [{ id: 'd1', title: 'Zebra plan', snippet: null, match_role: 'title', model_tier: 'fast', updated_at: '2026-01-03' }];
            },
            getAgents: async () => [
                { id: 'ag1', name: 'Zebra helper', owner_id: 'u1', avatar: '🦓' },
                { id: 'sys', name: 'Zebra title generator', owner_id: 'system' },
            ],
            getPublishedAgents: async () => [],
            getPublishedAgentsForUser: async () => [{ id: 'pub', name: 'Contract reviewer', description: 'Checks a zebra clause', owner_id: 'u2' }, { id: 'sw', name: 'Zebra swarm', owner_id: 'swarm' }],
        },
        userStore: { getUser: async () => ({ id: 'u1', organizationId: 'orgA', groups: [] }), getAllGroups: async () => [] },
        auth: { resolveUserGroups: async () => [], resolveUserOrgIds: async () => new Set(['orgA']) },
        documentStore: {
            listDocumentsPage: async (/** @type {string} */ _u, /** @type {any} */ o) => {
                bump('documents');
                calls.documentQuery = o.query;
                return { documents: [{ id: 'doc1', name: 'Zebra report', docType: 'page' }, { id: 'nb1', name: 'Notes', description: 'all about the zebra', docType: 'notebook' }] };
            },
        },
        notebooksVisible: async () => true,
        projectStore: {
            listUserProjects: async () => [{ id: 'p1', name: 'Zebra move' }, { id: 'p2', name: 'Other' }],
            getProjectRole: async (/** @type {string} */ _u, /** @type {string} */ id) => (id === 'p1' ? 'viewer' : null),
        },
        catalogue: async (/** @type {any} */ project) => {
            bump(`catalogue:${project.id}`);
            return [
                { type: 'task', id: 't1', title: 'Book the zebra van' },
                { type: 'chat', id: 'tc1', title: 'Zebra logistics' },
                { type: 'chat', id: 'c1', title: 'Quarterly figures zebra' },
                { type: 'chat', id: 'sh1', title: 'zebra shared', threadType: 'agent', agentId: 'ag9' },
            ];
        },
        coworkStore: { getSchedules: async () => [{ id: 'w1', title: 'Weekly zebra digest' }, { id: 'w2', title: 'Other' }] },
        documentBodies: async () => {
            bump('bodies');
            return { hits: [{ id: 'doc1', name: 'Zebra report', snippet: 'repeat' }, { id: 'doc9', name: 'Lease', snippet: '…the zebra enclosure…', docType: 'letter', projectId: null }] };
        },
        meetingStore: {
            searchTranscriptions: async (/** @type {string} */ _u, /** @type {string} */ _q, /** @type {any} */ scope) => {
                bump('meetings');
                calls.meetingScope = scope;
                return { hits: [{ id: 'm1', title: 'Zebra standup', snippet: null, matchIn: 'title', projectId: null }] };
            },
        },
        meetingAccess: async () => ({ orgIds: ['orgA'], userGroupIds: [], isSuperAdmin: false }),
        meetingsGate: async () => true,
        projectsGate: async () => true,
        ...over,
    };
    return deps;
}

/** @param {Record<string, any>} [studioOver] */
function studioDeps(studioOver = {}) {
    return {
        kinds: [
            { key: 'meetingNotes', gate: async () => true, search: async () => [{ id: 'm1', title: 'Zebra standup' }] },
            { key: 'automations', gate: async () => false, search: async () => { throw new Error('never asked'); } },
            { key: 'agents', gate: async () => true, search: async () => [{ id: 'x', name: 'Zebra draft' }] },
            ...(studioOver.kinds || []),
        ],
        deps: {},
        rankAndCap: (/** @type {any[]} */ rows) => rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.title ?? '') })),
    };
}

/** @type {http.Server | null} */
let server = null;
test.after(() => server?.close());

/**
 * @param {any} member
 * @param {any} [studio]
 */
async function serve(member, studio = studioDeps()) {
    server?.close();
    const app = express();
    app.use((req, _res, next) => { Object.assign(req, { session: { user: { id: 'u1', organizationId: 'orgA' } } }); next(); });
    app.use('/api/search', makeGlobalSearchRouter({ member, studio }, (_req, _res, next) => next()));
    app.use(require('../core/http/terminalErrorHandler').terminalErrorHandler);
    const s = http.createServer(app);
    server = s;
    await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
    const port = /** @type {import('node:net').AddressInfo} */ (s.address()).port;
    return async (/** @type {string} */ qs) => {
        const res = await fetch(`http://127.0.0.1:${port}/api/search${qs}`);
        return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
    };
}

test('every member kind answers through its own store, with excerpts, and system agents are left out', async () => {
    const deps = memberDeps();
    const get = await serve(deps);
    const { status, body, cache } = await get('?q=Zebra');
    assert.strictEqual(status, 200);
    assert.strictEqual(cache, 'private, no-store');
    assert.deepStrictEqual(body.errors, []);
    assert.deepStrictEqual(body.searched, ['agents', 'chats', 'coworkTasks', 'documents', 'meetingNotes', 'projectChats', 'projectItems', 'projects']);
    const chats = body.results.chats;
    assert.deepStrictEqual(chats.map((/** @type {any} */ c) => [c.id, c.chatKind]), [['d1', 'direct'], ['c1', 'agent']], 'own chats, newest first');
    assert.strictEqual(chats[1].snippet, '…the zebra crossed…');
    assert.strictEqual(chats[1].matchRole, 'assistant');
    assert.strictEqual(chats[0].matchRole, 'title');
    const projectChats = body.results.projectChats;
    assert.deepStrictEqual(projectChats.map((/** @type {any} */ c) => [c.id, c.chatKind]), [['tc1', 'project'], ['sh1', 'shared']],
        'a title that starts with the term first; an own chat shared into the project is listed once, as an own chat');
    assert.deepStrictEqual({ projectId: chats[1].projectId, projectName: chats[1].projectName }, { projectId: 'p1', projectName: 'Zebra move' });
    assert.deepStrictEqual({ projectId: projectChats[0].projectId, projectName: projectChats[0].projectName }, { projectId: 'p1', projectName: 'Zebra move' });
    assert.deepStrictEqual({ threadType: projectChats[1].threadType, agentId: projectChats[1].agentId }, { threadType: 'agent', agentId: 'ag9' });
    assert.deepStrictEqual(body.results.agents.map((/** @type {any} */ a) => a.id), ['ag1', 'pub'], 'no system or swarm agents');
    assert.strictEqual(body.results.agents[1].snippet, 'Checks a zebra clause');
    assert.deepStrictEqual(body.results.documents.map((/** @type {any} */ d) => [d.id, d.docType]), [['doc1', 'page'], ['nb1', 'notebook'], ['doc9', 'letter']],
        'by name first, then by the text of the body, each document once');
    assert.strictEqual(body.results.documents[2].snippet, '…the zebra enclosure…');
    assert.strictEqual(deps.calls.documentQuery, 'zebra');
    assert.deepStrictEqual(body.results.projects.map((/** @type {any} */ p) => p.id), ['p1']);
    assert.deepStrictEqual(body.results.projectItems.map((/** @type {any} */ i) => [i.id, i.itemType, i.projectId]), [['t1', 'task', 'p1']]);
    assert.deepStrictEqual(body.results.coworkTasks.map((/** @type {any} */ w) => w.id), ['w1']);
    assert.deepStrictEqual(body.results.meetingNotes.map((/** @type {any} */ m) => [m.id, m.name, m.matchIn]), [['m1', 'Zebra standup', 'title']]);
    assert.deepStrictEqual(body.scopes, { all: 13, chats: 4, meetings: 1, documents: 3, projects: 1, tasks: 1 });
    assert.ok(!('automations' in body.results), 'a gated Studio kind is left out, not an error');
    assert.ok(!('agents' in body.results && body.results.agents.some((/** @type {any} */ a) => a.id === 'x')), 'Studio\'s own agents kind is not mixed in');
    assert.strictEqual(deps.calls['catalogue:p1'], 1, 'one catalogue read per project, shared by chats and items');
    assert.strictEqual(deps.calls['catalogue:p2'], undefined, 'a project without a role is not read');
    assert.deepStrictEqual(body.scope, { chats: { encrypted: true, scanned: 200, truncated: true, nextOffset: 200 }, projects: { scanned: 2, total: 2 }, project: null });
});

test('a kind that throws is named in errors; the rest still answers', async () => {
    const get = await serve(memberDeps({
        documentStore: { listDocumentsPage: async () => { throw new Error('store down'); } },
        projectsGate: async () => { throw new Error('gate undecidable'); },
    }));
    const { status, body } = await get('?q=zebra');
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body.errors, ['documents', 'projectChats', 'projectItems', 'projects']);
    assert.deepStrictEqual(body.results.chats.map((/** @type {any} */ c) => c.id), ['d1', 'c1'], 'own chats do not depend on the projects gate');
    assert.ok(!('documents' in body.results));
    assert.deepStrictEqual(body.results.coworkTasks.map((/** @type {any} */ w) => w.id), ['w1']);
});

test('a projects gate that says no leaves projects out, and chats keep only the member\'s own', async () => {
    const deps = memberDeps({ projectsGate: async () => false });
    const get = await serve(deps);
    const { body } = await get('?q=zebra');
    assert.deepStrictEqual(body.errors, []);
    assert.ok(!('projects' in body.results) && !('projectItems' in body.results) && !('projectChats' in body.results));
    assert.deepStrictEqual(body.results.chats.map((/** @type {any} */ c) => c.id), ['d1', 'c1']);
    assert.strictEqual(deps.calls['catalogue:p1'], undefined);
});

test('?older= searches the next window of chats and nothing else', async () => {
    const deps = memberDeps();
    const get = await serve(deps);
    const { body } = await get('?q=zebra&older=200');
    assert.deepStrictEqual(body.searched, ['chats']);
    assert.deepStrictEqual(Object.keys(body.results), ['chats']);
    assert.deepStrictEqual(body.results.chats.map((/** @type {any} */ c) => c.id), ['d1', 'c1'], 'older windows are own chats only');
    assert.deepStrictEqual(body.scope.chats, { encrypted: true, scanned: 200, truncated: false, nextOffset: 400 });
    assert.strictEqual(deps.calls.documents, undefined);
});

test('a short query touches no store; an unknown key is refused', async () => {
    const deps = memberDeps();
    const get = await serve(deps);
    const short = await get('?q=z');
    assert.strictEqual(short.status, 200);
    assert.deepStrictEqual(short.body, {
        query: 'z', tooShort: true, results: {}, counts: {}, errors: [], searched: [],
        scopes: { all: 0, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 }, scope: { chats: null, projects: null, project: null },
    });
    assert.deepStrictEqual(deps.calls, {});
    const bad = await get('?query=zebra');
    assert.strictEqual(bad.status, 400);
    const negative = await get('?q=zebra&older=-1');
    assert.strictEqual(negative.status, 400);
});

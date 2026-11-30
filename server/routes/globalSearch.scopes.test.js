// @typecheck
/**
 * GET /api/search (routes/globalSearch.mts): the six scopes, each item once,
 * and the search within one project. What is pinned:
 *   - a meeting filed in a project is listed once, as a meeting, with the
 *     project's name on it; the same for a document filed in a project,
 *   - the six scope counts are always there, zeros included, and count every
 *     match before the list is cut (`?limit=` widens the cut),
 *   - `?project=` searches only that project's chats, items, documents and
 *     meetings, and a project the caller holds no role in is a 404.
 *
 * Run: cd server && node --test routes/globalSearch.scopes.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');

const { makeGlobalSearchRouter } = require('./globalSearch.mts');
const { dedupe, countAndCap, scopeOf } = require('../usecases/globalSearchMerge.mts');

const PROJECTS = [{ id: 'p1', name: 'Office move' }, { id: 'p2', name: 'Secret' }];

/** A member of p1 only, with one meeting and one document filed in p1, and nine tasks. */
function fakes() {
    const tasks = Array.from({ length: 9 }, (_, i) => ({ type: 'task', id: `t${i}`, title: `Pack the move crates ${i}` }));
    return {
        agentStore: {
            searchConversations: async () => [],
            searchDirectConversations: async () => [],
            getAgents: async () => [],
            getPublishedAgents: async () => [],
            getPublishedAgentsForUser: async () => [],
        },
        userStore: { getUser: async () => ({ id: 'u1', groups: [] }), getAllGroups: async () => [] },
        auth: { resolveUserGroups: async () => [], resolveUserOrgIds: async () => new Set(['orgA']) },
        documentStore: { listDocumentsPage: async () => ({ documents: [{ id: 'd1', name: 'Move checklist', docType: 'letter', projectId: 'p1' }, { id: 'd2', name: 'Own move notes', docType: 'letter', projectId: null }] }) },
        documentBodies: async () => ({ hits: [] }),
        notebooksVisible: async () => false,
        projectStore: {
            listUserProjects: async () => PROJECTS,
            getProjectRole: async (/** @type {string} */ _u, /** @type {string} */ id) => (id === 'p1' ? 'editor' : null),
        },
        catalogue: async (/** @type {any} */ project) => (project.id === 'p1' ? [
            { type: 'meeting', id: 'm1', title: 'Move kick-off' },
            { type: 'document', id: 'd1', title: 'Move checklist' },
            { type: 'chat', id: 'tc1', title: 'Move day planning' },
            ...tasks,
        ] : [{ type: 'task', id: 'secret', title: 'Move the secret' }]),
        coworkStore: { getSchedules: async () => [{ id: 'w1', title: 'Move reminder', prompt: '' }] },
        meetingStore: {
            searchTranscriptions: async (/** @type {string} */ _u, /** @type {string} */ q) => ({ hits: q !== 'move' ? [] : [
                { id: 'm1', title: 'Move kick-off', snippet: '…the move to the new building…', matchIn: 'transcript', projectId: 'p1' },
                { id: 'm2', title: 'Standup', snippet: '…after the move…', matchIn: 'notes', projectId: null },
            ] }),
        },
        meetingAccess: async () => ({ orgIds: ['orgA'], userGroupIds: [] }),
        meetingsGate: async () => true,
        projectsGate: async () => true,
    };
}

const studio = { kinds: [], deps: {}, rankAndCap: (/** @type {any[]} */ rows) => rows };

/** @type {http.Server | null} */
let server = null;
test.after(() => server?.close());

async function serve() {
    const app = express();
    app.use((req, _res, next) => { Object.assign(req, { session: { user: { id: 'u1' } } }); next(); });
    app.use('/api/search', makeGlobalSearchRouter({ member: /** @type {any} */ (fakes()), studio }, (_req, _res, next) => next()));
    app.use(require('../core/http/terminalErrorHandler').terminalErrorHandler);
    const s = http.createServer(app);
    server = s;
    await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
    const port = /** @type {import('node:net').AddressInfo} */ (s.address()).port;
    return async (/** @type {string} */ qs) => {
        const res = await fetch(`http://127.0.0.1:${port}/api/search${qs}`);
        return { status: res.status, body: await res.json() };
    };
}

/** @type {Awaited<ReturnType<typeof serve>>} */
let get;
test.before(async () => { get = await serve(); });

/** @param {any[] | undefined} hits */
const ids = (hits) => (hits || []).map((h) => h.id);

test('a meeting and a document filed in a project are listed once, with the project name', async () => {
    const { status, body } = await get('?q=move');
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(ids(body.results.meetingNotes), ['m1', 'm2']);
    assert.strictEqual(body.results.meetingNotes[0].projectName, 'Office move');
    assert.strictEqual(body.results.meetingNotes[0].snippet, '…the move to the new building…');
    assert.deepStrictEqual(ids(body.results.documents), ['d1', 'd2']);
    assert.strictEqual(body.results.documents[0].projectName, 'Office move');
    const items = body.results.projectItems.map((/** @type {any} */ i) => i.id);
    assert.ok(!items.includes('m1') && !items.includes('d1'), `project items repeat nothing: ${items}`);
});

test('the six scopes always count, zeros included, before the list is cut', async () => {
    const { body } = await get('?q=move');
    assert.deepStrictEqual(body.scopes, { all: 16, chats: 1, meetings: 2, documents: 2, projects: 1, tasks: 9 });
    assert.strictEqual(body.counts.projectItems, 9);
    assert.strictEqual(body.results.projectItems.length, 8, 'cut to eight per kind');
    const wide = await get('?q=move&limit=20');
    assert.strictEqual(wide.body.results.projectItems.length, 9);
    const none = await get('?q=zzzz');
    assert.deepStrictEqual(none.body.scopes, { all: 0, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 });
    assert.strictEqual((await get('?q=move&limit=51')).status, 400);
});

test('?project= searches that project only, and a project without a role is not found', async () => {
    const { status, body } = await get('?q=move&project=p1');
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body.scope.project, { id: 'p1', name: 'Office move' });
    assert.deepStrictEqual(ids(body.results.meetingNotes), ['m1'], 'a meeting of no project is left out');
    assert.deepStrictEqual(ids(body.results.documents), ['d1']);
    assert.deepStrictEqual(ids(body.results.projectChats), ['tc1']);
    assert.ok(!('projects' in body.results) && !('coworkTasks' in body.results) && !('chats' in body.results), 'only the kinds of a project');
    assert.strictEqual(body.scopes.tasks, 9);
    const other = await get('?q=move&project=p2');
    assert.strictEqual(other.status, 404);
    assert.ok(!JSON.stringify(other.body).includes('secret'));
    assert.strictEqual((await get('?q=m&project=p2')).status, 404, 'also for a query too short to search');
});

test('scopeOf files every kind under one of the six, or under All only', () => {
    assert.strictEqual(scopeOf('projectItems', { id: 'x', name: '', itemType: 'file' }), 'documents');
    assert.strictEqual(scopeOf('projectItems', { id: 'x', name: '', itemType: 'meeting' }), 'meetings');
    assert.strictEqual(scopeOf('agents', { id: 'x', name: '' }), null);
    assert.strictEqual(scopeOf('coworkTasks', { id: 'x', name: '' }), null);
    const merged = dedupe({ chats: [{ id: 'c', name: 'A' }], projectChats: [{ id: 'c', name: 'A', projectId: 'p', projectName: 'P' }] }, new Map());
    assert.deepStrictEqual(merged.projectChats, []);
    assert.strictEqual(merged.chats[0].projectName, 'P');
    assert.deepStrictEqual(countAndCap(merged, () => 0).scopes, { all: 1, chats: 1, meetings: 0, documents: 0, projects: 0, tasks: 0 });
});

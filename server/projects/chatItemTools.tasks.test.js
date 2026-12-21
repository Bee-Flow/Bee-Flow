// @typecheck
'use strict';
/**
 * The team chat reads the project's open tasks (list_project_tasks): as the
 * member who asked, an editor or the owner of THIS project, never a Studio
 * Solution, and only this project's tasks.
 *
 * Run: cd server && node --test projects/chatItemTools.tasks.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeProjectItemTools } = require('./chatItemTools.mts');

const PROJECT = { id: 'p1', name: 'Launch', organizationId: 'org1', kind: 'workspace' };
const OTHER = { id: 'p2', name: 'Other team', organizationId: 'org2', kind: 'workspace' };

function kit() {
    /** @type {string[]} */
    const boards = [];
    const tools = makeProjectItemTools({
        getProjectRole: async (userId, projectId) => (userId === 'ann' && projectId === 'p1' ? 'editor' : userId === 'vic' ? 'viewer' : null),
        membership: () => ({ isAllowedIn: () => true }),
        notebooksAllowed: async () => true,
        projectOrg: () => ({ projectOrgOf: async (p) => p.organizationId || '', belongsToProjectOrg: async (_u, org) => org === 'org1' }),
        work: {
            listUserProjects: async () => [PROJECT, OTHER],
            userGroups: async () => [],
            getProjectRole: async (userId, projectId) => (userId === 'ann' && projectId === 'p1' ? 'editor' : null),
            projectOrg: { projectOrgOf: async (p) => p.organizationId || '', belongsToProjectOrg: async (_u, org) => org === 'org1' },
            listBoard: async (id) => {
                boards.push(id);
                return { tasks: id === 'p1'
                    ? [{ id: 't1', title: 's:Plan the launch', status: 'doing', assigneeIds: ['bob'], dueDate: '2026-12-20' }, { id: 't2', title: 's:Old', status: 'done', assigneeIds: [] }]
                    : [{ id: 'x', title: 's:Not yours', status: 'todo', assigneeIds: ['ann'] }] };
            },
            boxFor: async () => ({ openTitle: (_id, sealed) => sealed.slice(2) }),
            nameOf: async (id) => (id === 'bob' ? 'Bob' : ''),
        },
    });
    return { tools, boards };
}

test('the open tasks of this project, by the allow-list, and only this project\'s board is read', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T23:59:59Z') });
    const { tools, boards } = kit();
    const list = async () => JSON.parse(await tools.forAnswer({ project: PROJECT, userId: 'ann' }).execute('list_project_tasks', {})).tasks;
    const task = { title: 'Plan the launch', project: 'Launch', status: 'in progress', due: '2026-12-20', assignees: ['Bob'] };
    assert.deepEqual(await list(), [task]);
    assert.deepEqual(boards, ['p1']);

    // The due day itself is on time. The flag appears at the next UTC midnight.
    t.mock.timers.tick(1000);
    assert.deepEqual(await list(), [{ ...task, overdue: true }]);
    assert.deepEqual(boards, ['p1', 'p1']);
});

test('a viewer, a non-member and a Studio Solution get a refusal, and nothing is read', async () => {
    const { tools, boards } = kit();
    for (const who of [{ project: PROJECT, userId: 'vic' }, { project: PROJECT, userId: 'zed' }, { project: { ...PROJECT, kind: 'solution' }, userId: 'ann' }]) {
        const out = JSON.parse(await tools.forAnswer(who).execute('list_project_tasks', {}));
        assert.equal(out.ok, false);
    }
    assert.deepEqual(boards, []);
});

test('a chat of another organisation\'s project does not read its tasks', async () => {
    const { tools, boards } = kit();
    const out = JSON.parse(await tools.forAnswer({ project: OTHER, userId: 'ann' }).execute('list_project_tasks', {}));
    assert.equal(out.ok, false);
    assert.deepEqual(boards, []);
});

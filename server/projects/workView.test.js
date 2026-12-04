// @typecheck
'use strict';
/**
 * What the AI may read of a member's work (projects/workView.mts, offered by
 * projects/workTools.mts): only the tasks of projects the member holds a role
 * on, in their own organisation, never a Studio Solution or an archived
 * project; only the meeting notes the store's read rule lets them open; and
 * only allow-listed fields. An action item that became a task shows the
 * task's state.
 *
 * Run: cd server && node --test projects/workView.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listTasks, listMeetings, isMine } = require('./workView.mts');
const { executeWorkTool, offeredWorkTools, WORK_TOOLS } = require('./workTools.mts');

const ME = 'ann';
const P = {
    mine: { id: 'p1', name: 'Kantoorverhuizing', organizationId: 'org1' },
    otherOrg: { id: 'p2', name: 'Their project', organizationId: 'org2' },
    noRole: { id: 'p3', name: 'Left project', organizationId: 'org1' },
    solution: { id: 'p4', name: 'Studio app', organizationId: 'org1', kind: 'solution' },
    archived: { id: 'p5', name: 'Old', organizationId: 'org1', archivedAt: '2026-01-01' },
};
const task = (id, over = {}) => ({ id, title: `sealed:${id}`, status: 'todo', assigneeIds: [ME], createdBy: 'bob', dueDate: null, description: 'secret text', ...over });
const BOARDS = {
    p1: [
        task('t1', { dueDate: '2026-12-10' }),
        task('t2', { assigneeIds: ['bob'] }),
        task('t3', { assigneeIds: [], createdBy: ME }),
        task('t4', { status: 'done' }),
    ],
    p2: [task('x1')],
    p3: [task('x2')],
    p4: [task('x3')],
    p5: [task('x4')],
};

/** @param {Record<string, any>} [over] */
function deps(over = {}) {
    /** @type {string[]} */
    const boardsRead = [];
    /** @type {string[]} */
    const notesRead = [];
    return {
        boardsRead,
        notesRead,
        d: /** @type {import('./workView.mts').WorkDeps} */ ({
            listUserProjects: async () => Object.values(P),
            userGroups: async () => [],
            getProjectRole: async (/** @type {string} */ _u, /** @type {string} */ id) => (id === 'p3' ? null : 'editor'),
            projectOrg: { projectOrgOf: async (/** @type {any} */ p) => p.organizationId, belongsToProjectOrg: async (/** @type {string} */ _u, /** @type {string} */ org) => org === 'org1' },
            listBoard: async (/** @type {string} */ id) => { boardsRead.push(id); return { tasks: BOARDS[/** @type {keyof typeof BOARDS} */ (id)] || [] }; },
            boxFor: async () => ({ openTitle: (/** @type {string} */ _id, /** @type {string} */ sealed) => sealed.replace('sealed:', 'Task ') }),
            nameOf: async (/** @type {string} */ id) => ({ ann: 'Ann Smit', bob: 'Bob Jansen' })[id] || '',
            tasksFromMeeting: async () => new Map([['ai-1', 't4']]),
            listNotes: async () => [{ id: 'n1', title: 'Weekly', status: 'completed', createdAt: '2026-12-01' }, { id: 'n9', title: 'Not mine', status: 'completed', createdAt: '2026-12-02' }],
            listProjectMeetings: async (/** @type {string} */ id) => (id === 'p1' ? [{ id: 'n2', title: 'Overleg kantoorverhuizing', status: 'completed', createdAt: '2026-11-27' }] : [{ id: 'nx', title: 'Leaked', status: 'completed', createdAt: '2026-12-03' }]),
            readNote: async (/** @type {string} */ id) => {
                notesRead.push(id);
                if (id === 'n1') return { id, title: 'Weekly', createdAt: '2026-12-01', actionItems: [{ id: 'a', text: 'Call the mover', done: false }] };
                if (id === 'n2') return { id, title: 'Overleg kantoorverhuizing', projectId: 'p1', createdAt: '2026-11-27', summary: 'secret', actionItems: [{ id: 'ai-1', text: 'Medewerkers informeren', due: '2026-12-01', done: false }] };
                return null;
            },
            orgIdsOf: async () => ['org1'],
            ...over,
        }),
    };
}

test('a task is mine when given to me, or made by me and given to nobody', () => {
    assert.equal(isMine({ assigneeIds: [ME] }, ME), true);
    assert.equal(isMine({ assigneeIds: [], createdBy: ME }, ME), true);
    assert.equal(isMine({ assigneeIds: ['bob'], createdBy: ME }, ME), false);
    assert.equal(isMine({ assigneeIds: [], createdBy: 'bob' }, ME), false);
});

test('my open tasks: only projects with a role, in my organisation, no Solution or archived project', async () => {
    const { d, boardsRead } = deps();
    const out = await listTasks(d, { userId: ME });
    assert.equal(out.ok, true);
    assert.deepEqual(boardsRead, ['p1'], 'another organisation, a project without a role, a Solution and an archived project are never read');
    assert.deepEqual(out.tasks?.map((t) => t.title), ['Task t1', 'Task t3']);
});

test('a task comes back by the allow-list: no ids, no description', async () => {
    const { d } = deps();
    const out = await listTasks(d, { userId: ME });
    assert.deepEqual(out.tasks?.[0], { title: 'Task t1', project: 'Kantoorverhuizing', status: 'to do', due: '2026-12-10', assignees: ['Ann Smit'] });
    assert.doesNotMatch(JSON.stringify(out), /secret text|"id"|sealed/);
});

test('one project by name: every open task in it, and another organisation\'s project is not found', async () => {
    const { d } = deps();
    const out = await listTasks(d, { userId: ME, project: 'verhuiz' });
    assert.deepEqual(out.tasks?.map((t) => t.title), ['Task t1', 'Task t2', 'Task t3']);
    const theirs = await listTasks(d, { userId: ME, project: 'Their project' });
    assert.equal(theirs.ok, false);
    const left = await listTasks(d, { userId: ME, project: 'Left project' });
    assert.equal(left.ok, false);
});

test('meetings: the store decides per note, and only my projects\' meetings are candidates', async () => {
    const { d, notesRead } = deps();
    const out = await listMeetings(d, { userId: ME, limit: 10 });
    assert.equal(out.ok, true);
    assert.ok(!notesRead.includes('nx'), 'a meeting of a project I cannot read is never a candidate');
    assert.deepEqual(out.meetings?.map((m) => m.title), ['Weekly', 'Overleg kantoorverhuizing'], 'a note the store refuses (n9) is left out');
    assert.doesNotMatch(JSON.stringify(out), /secret/);
});

test('an action item that became a task follows the task', async () => {
    const { d } = deps();
    const out = await listMeetings(d, { userId: ME, query: 'kantoor' });
    assert.deepEqual(out.meetings?.[0]?.actionItems, [{ text: 'Medewerkers informeren', due: '2026-12-01', done: true, task: 'done' }]);
});

test('the chat tool runs as the person who chats, and refuses without one', async () => {
    const { d } = deps();
    assert.deepEqual(WORK_TOOLS.map((t) => t.function.name), ['list_my_tasks', 'list_my_meetings']);
    const out = await executeWorkTool('list_my_tasks', {}, { userId: ME }, d);
    assert.equal(out.ok, true);
    assert.equal((await executeWorkTool('list_my_tasks', {}, { userId: null }, d)).ok, false);
    const failing = await executeWorkTool('list_my_meetings', {}, { userId: ME }, { ...d, listNotes: async () => { throw new Error('db down'); } });
    assert.deepEqual(failing, { ok: false, error: 'Your work could not be read just now.' });
});

test('offered only where the projects and meeting notes areas are open to the person', async () => {
    const gates = (/** @type {Record<string, boolean>} */ on) => ({
        moduleActive: async (/** @type {string} */ id) => on[`module:${id}`] !== false,
        capability: async (/** @type {string} */ id) => on[`cap:${id}`] !== false,
        projectsSwitchedOn: async () => on.switch !== false,
    });
    const names = async (/** @type {Record<string, boolean>} */ on) => (await offeredWorkTools({ userId: ME }, gates(on))).map((t) => t.function.name);
    assert.deepEqual(await names({}), ['list_my_tasks', 'list_my_meetings']);
    assert.deepEqual(await names({ 'cap:projects': false }), ['list_my_meetings']);
    assert.deepEqual(await names({ switch: false }), ['list_my_meetings']);
    assert.deepEqual(await names({ 'module:meetingNotes': false }), ['list_my_tasks']);
    assert.deepEqual(await offeredWorkTools({ userId: ME }, { ...gates({}), moduleActive: async () => { throw new Error('down'); } }), []);
});

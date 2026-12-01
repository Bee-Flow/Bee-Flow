/**
 * routes/projects/tasks.js over a real Express app (testUtils/routeHarness),
 * with the real task and chat stores over PGlite, real sealing with an
 * injected project key, and a fake role gate and feed.
 *
 * Proven: the role ladder (viewer reads, editor writes, only the author or the
 * owner deletes); title and description stored sealed and served opened; a key
 * that cannot be produced is a 503 and writes nothing; assignees must be
 * members; links must point into the project (documents and notebooks filed in
 * it, its chats, a thread root of its own chat); a Solution holds no tasks;
 * closed bodies; the feed carries ids only and names new assignees.
 *
 * Run: cd server && node --test routes/projects/tasks.test.js
 */

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { serve, assertRefused } = require('../../testUtils/routeHarness');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { fakeRequireProjectRole, projectUser } = require('../../testUtils/projectRoleGate');
const taskStoreModule = require('../../stores/projectTaskStore');
const chatStoreModule = require('../../stores/projectChatStore');
const { makeChatCrypto } = require('../../projects/chatCrypto');
const { makeProjectTasksRouter } = require('./tasks');

const who = projectUser;
const OWNER = who('olga');
const EDITOR = who('ed');
const EDITOR2 = who('eve');
const VIEWER = who('vic');
const STRANGER = who('sam');
const ROLES = {
    p1: { olga: 'owner', ed: 'editor', eve: 'editor', vic: 'viewer' },
    sol: { olga: 'owner', ed: 'editor' },
    nokey: { olga: 'owner', ed: 'editor' },
    solo: { olga: 'owner' },
};
const PROJECTS = {
    p1: { id: 'p1', name: 'Launch', organizationId: 'org1', kind: 'workspace' },
    sol: { id: 'sol', name: 'Bundle', organizationId: 'org1', kind: 'solution' },
    solo: { id: 'solo', name: 'Alone', organizationId: 'org1', kind: 'workspace' },
    nokey: { id: 'nokey', name: 'Broken vault', organizationId: 'org1', kind: 'workspace' },
};
const FILED = { document: new Set(['doc-1']), notebook: new Set(['nb-1']), meeting: new Set(['mt-1']) };
const NOTE = {
    id: 'mt-1', title: 'Weekly', projectId: 'p1',
    actionItems: [
        { id: 'ai-1', text: 'Send the offer', assignee: 'ed', due: '2026-11-03', timestamp: 65, done: false },
        { id: 'ai-2', text: 'Book a room', assignee: 'Niet toegewezen', done: false },
    ],
};

const KEYS = new Map();
const { pg, db } = pgliteDb();
const store = taskStoreModule.makeProjectTaskStore(db);
const chatStore = chatStoreModule.makeProjectChatStore(db);
const chatCrypto = makeChatCrypto({
    getProjectKey: async (projectId) => {
        if (projectId === 'nokey') throw new Error('vault locked');
        if (!KEYS.has(projectId)) KEYS.set(projectId, crypto.randomBytes(32));
        return KEYS.get(projectId);
    },
});

let events;
let activity;
let bell;
let asked;
let transient;

const requireProjectRole = fakeRequireProjectRole(ROLES);

const api = serve('/api/projects', makeProjectTasksRouter({
    requireProjectRole,
    getProjectRole: async (userId, projectId) => ROLES[projectId]?.[userId] || null,
    getProject: async (id) => (PROJECTS[id] ? { ...PROJECTS[id] } : null),
    store,
    chatStore,
    chatCrypto,
    filedIds: async (projectId, kind) => (projectId === 'p1' ? FILED[kind] : new Set()),
    readMeeting: async (req, project, id) => (id === NOTE.id && project.id === 'p1' ? NOTE : null),
    listAudience: async (project) => Object.keys(ROLES[project.id] || {}),
    listPeople: async () => [{ id: 'olga', name: 'Olga' }, { id: 'ed', name: 'Ed Editor' }, { id: 'eve', name: 'Eve' }],
    emit: async (projectId, event) => { events.push({ projectId, ...event }); },
    publishTransient: async (...args) => { transient.push(args); },
    notifier: { assigned: async (a) => { bell.push(a); } },
    resolveOrgs: async () => ({ orgId: 'org1', limitOrgId: 'org1' }),
    improveLimiter: function rateLimitMiddleware(req, res, next) { next(); },
    assistant: {
        forMeeting: async (a) => { asked.push(['meeting', a.userId, a.items.map((i) => i.id), a.people.map((p) => p.id)]); return a.items.map((i) => ({ itemId: i.id, title: i.text, description: 'more', priority: 'normal', labels: [], checklist: [], assigneeId: null })); },
        forTask: async (a) => { asked.push(['task', a.userId, a.task.title, a.task.labels]); if (a.task.title === 'boom') { throw new (require('../../core/http/errors').HttpError)(503, 'ai_unavailable', 'The AI is not available right now.'); } return { title: a.task.title, description: 'better', priority: 'high', labels: ['x'], checklist: [], assigneeId: null }; },
    },
    commentStore: { deleteForTarget: async () => 0 },
    logActivity: async (projectId, actorId, action, details) => { activity.push({ projectId, actorId, action, details }); },
}), { user: EDITOR });

before(async () => {
    await pg.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL)');
    await pg.exec(chatStoreModule.DDL);
    await pg.exec(taskStoreModule.DDL);
    for (const id of Object.keys(PROJECTS)) await pg.query('INSERT INTO projects (id, name, owner_id) VALUES ($1, $1, $2)', [id, 'olga']);
});
after(async () => { await api.close(); await pg.close(); });
beforeEach(() => { events = []; activity = []; bell = []; asked = []; transient = []; });

const call = (method, url, opts = {}) => api.call(method, url, opts);
async function make(body = {}, user = EDITOR, projectId = 'p1') {
    const res = await call('POST', `/api/projects/${projectId}/tasks`, { body: { title: 'Write the brief', ...body }, user });
    assert.strictEqual(res.status, 201, res.text);
    return res.body.task;
}

test('no session is 401, no role is 404; a viewer reads but cannot write', async () => {
    const task = await make();
    assert.strictEqual((await call('GET', '/api/projects/p1/tasks', { user: null })).status, 401);
    assert.strictEqual((await call('GET', '/api/projects/p1/tasks', { user: STRANGER })).status, 404);
    assert.strictEqual((await call('GET', '/api/projects/p1/tasks', { user: VIEWER })).status, 200);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x' }, user: VIEWER })).status, 403);
    assert.strictEqual((await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { status: 'done' }, user: VIEWER })).status, 403);
    assert.strictEqual((await call('DELETE', `/api/projects/p1/tasks/${task.id}`, { user: VIEWER })).status, 403);
});

test('title and description are stored sealed and served opened', async () => {
    const task = await make({ title: 'Secret plan', description: 'Details nobody outside should read' });
    assert.strictEqual(task.title, 'Secret plan');
    assert.strictEqual(task.description, 'Details nobody outside should read');
    const stored = (await pg.query('SELECT title, description FROM project_tasks WHERE id = $1', [task.id])).rows[0];
    assert.ok(!stored.title.includes('Secret'), 'title is not plaintext');
    assert.ok(!stored.description.includes('Details'), 'description is not plaintext');
    const list = (await call('GET', '/api/projects/p1/tasks')).body.tasks.find((t) => t.id === task.id);
    assert.strictEqual(list.title, 'Secret plan');
});

test('a key that cannot be produced is a 503 and nothing is written', async () => {
    const before = (await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n;
    const res = await call('POST', '/api/projects/nokey/tasks', { body: { title: 'x' }, user: EDITOR });
    assert.strictEqual(res.status, 503);
    assert.match(res.body.error, /^Tasks cannot be used right now/, 'names tasks, not team chat');
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n, before);
});

test('assignees must be members of the project', async () => {
    const task = await make({ assigneeIds: ['eve'] });
    assert.deepStrictEqual(task.assigneeIds, ['eve']);
    const res = await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', assigneeIds: ['sam'] }, user: EDITOR });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.code, 'assignee_not_member');
    assert.ok(events.some((e) => e.kind === 'task.assigned' && e.payload.assigneeIds.join() === 'eve'));
});

test('a hand-over names only the people newly given the task', async () => {
    const task = await make({ assigneeIds: ['eve'] });
    events = [];
    const res = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { assigneeIds: ['eve', 'vic'] } });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(events.find((e) => e.kind === 'task.assigned').payload.assigneeIds, ['vic']);
    for (const e of events) assert.ok(!JSON.stringify(e).includes('Write the brief'), 'no content in the feed');
});

test('links must point into this project', async () => {
    const chat = await chatStore.createChat({ id: 'c-1', projectId: 'p1', title: 'sealed', createdBy: 'ed' });
    const root = (await chatStore.appendMessage({ id: 'm-1', projectId: 'p1', chatId: chat.id, authorKind: 'user', authorUserId: 'ed', content: 'sealed' })).message;
    const reply = (await chatStore.appendMessage({ id: 'm-2', projectId: 'p1', chatId: chat.id, authorKind: 'user', authorUserId: 'ed', content: 'sealed', threadId: root.id })).message;
    const links = [
        { kind: 'document', id: 'doc-1' }, { kind: 'notebook', id: 'nb-1' }, { kind: 'chat', id: chat.id },
        { kind: 'thread', id: root.id, chatId: chat.id },
    ];
    const task = await make({ links });
    assert.deepStrictEqual(task.links, links);
    const refused = async (link) => {
        const res = await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', links: [link] } });
        assert.strictEqual(res.status, 400, JSON.stringify(link));
        assert.strictEqual(res.body.code, 'link_not_in_project');
    };
    await refused({ kind: 'document', id: 'someone-elses' });
    await refused({ kind: 'notebook', id: 'someone-elses' });
    await refused({ kind: 'chat', id: 'nope' });
    await refused({ kind: 'thread', id: reply.id, chatId: chat.id });
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', links: [{ kind: 'thread', id: root.id }] } })).status, 400, 'a thread needs its chat');
});

test('status moves and a task is finished', async () => {
    const task = await make();
    const done = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { status: 'done' }, user: EDITOR2 });
    assert.strictEqual(done.body.task.status, 'done');
    assert.ok(done.body.task.completedAt);
    assert.strictEqual((await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { status: 'later' } })).status, 400);
    assert.strictEqual((await call('PATCH', `/api/projects/p1/tasks/nope`, { body: { status: 'done' } })).status, 404);
});

test('only the author or the owner deletes a task', async () => {
    const task = await make({}, EDITOR);
    const other = await call('DELETE', `/api/projects/p1/tasks/${task.id}`, { user: EDITOR2 });
    assert.strictEqual(other.status, 403);
    assert.strictEqual((await call('DELETE', `/api/projects/p1/tasks/${task.id}`, { user: EDITOR })).status, 200);
    const again = await make({}, EDITOR);
    assert.strictEqual((await call('DELETE', `/api/projects/p1/tasks/${again.id}`, { user: OWNER })).status, 200);
    assert.ok(activity.some((a) => a.action === 'task.deleted'));
});

test('a Studio Solution holds no tasks, and bodies are closed', async () => {
    assert.strictEqual((await call('POST', '/api/projects/sol/tasks', { body: { title: 'x' }, user: EDITOR })).status, 409);
    const res = await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', assignee: 'eve' } });
    assert.strictEqual(res.status, 400);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: '   ' } })).status, 400);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', dueDate: '2026-13-40' } })).status, 400);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', dueDate: '2026-12-24' } })).status, 201);
});

test('priority, labels and the checklist are stored sealed and served opened', async () => {
    const checklist = [{ id: 'c1', text: 'Draft', done: true }, { id: 'c2', text: 'Review', done: false }];
    const task = await make({ priority: 'high', labels: ['launch', 'launch', 'legal'], checklist });
    assert.strictEqual(task.priority, 'high');
    assert.deepStrictEqual(task.labels, ['launch', 'legal']);
    assert.deepStrictEqual(task.checklist, checklist);
    const stored = (await pg.query('SELECT labels, checklist FROM project_tasks WHERE id = $1', [task.id])).rows[0];
    assert.ok(!stored.labels.includes('launch') && !stored.checklist.includes('Draft'), 'sealed');
    const changed = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { labels: [], priority: 'low' } });
    assert.deepStrictEqual(changed.body.task.labels, []);
    assert.strictEqual(changed.body.task.priority, 'low');
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', priority: 'now' } })).status, 400);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', checklist: [{ id: 'a', text: 'y' }] } })).status, 400);
});

test('a task moves to a column and to a place in it', async () => {
    const a = await make({ title: 'A' });
    const b = await make({ title: 'B' });
    const c = await make({ title: 'C' });
    const move = (task, body) => call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body });
    const moved = await move(c, { status: 'todo', beforeId: a.id });
    assert.strictEqual(moved.status, 200, moved.text);
    const order = (await call('GET', '/api/projects/p1/tasks')).body.tasks.filter((t) => [a.id, b.id, c.id].includes(t.id)).map((t) => t.title);
    assert.deepStrictEqual(order, ['C', 'A', 'B']);
    const toDoing = await move(b, { status: 'doing', beforeId: null });
    assert.strictEqual(toDoing.body.task.status, 'doing');
    const wrong = await move(a, { status: 'doing', beforeId: c.id });
    assert.strictEqual(wrong.status, 400, 'the neighbour is in another column');
    assert.strictEqual(wrong.body.code, 'move_target_not_found');
});

test('a meeting\'s action items come as suggestions with a member and a due date', async () => {
    const res = await call('GET', '/api/projects/p1/meetings/mt-1/task-suggestions', { user: VIEWER });
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(res.body.meeting.title, 'Weekly');
    assert.deepStrictEqual(res.body.suggestions.map((x) => [x.itemId, x.suggestedAssigneeId, x.dueDate, x.at, x.createdTaskId]), [
        ['ai-1', 'ed', '2026-11-03', '1:05', null],
        ['ai-2', null, null, '', null],
    ]);
    assert.strictEqual((await call('GET', '/api/projects/p1/meetings/nope/task-suggestions')).status, 404);
    assert.strictEqual((await call('GET', '/api/projects/p1/meetings/mt-1/task-suggestions', { user: STRANGER })).status, 404);
});

test('a batch makes the tasks, links the meeting, and never makes the same item twice', async () => {
    const items = [
        { title: 'Send the offer', description: 'At 1:05', assigneeIds: ['ed'], dueDate: '2026-11-03', source: { kind: 'meeting', id: 'mt-1', itemId: 'bi-1' } },
        { title: 'Book a room', source: { kind: 'meeting', id: 'mt-1', itemId: 'bi-2' } },
    ];
    const first = await call('POST', '/api/projects/p1/tasks/batch', { body: { items } });
    assert.strictEqual(first.status, 201, first.text);
    assert.strictEqual(first.body.tasks.length, 2);
    assert.deepStrictEqual(first.body.tasks[0].links, [{ kind: 'meeting', id: 'mt-1' }]);
    assert.deepStrictEqual(first.body.tasks[0].source, { kind: 'meeting', id: 'mt-1', itemId: 'bi-1' });
    assert.strictEqual(events.filter((e) => e.kind === 'task.created').length, 2);
    const again = await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [...items, { title: 'New one', source: { kind: 'meeting', id: 'mt-1', itemId: 'bi-3' } }] } });
    assert.strictEqual(again.status, 201);
    assert.strictEqual(again.body.skipped, 2);
    assert.strictEqual(again.body.tasks.length, 1);
    const twice = await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [items[0], items[0]] } });
    assert.strictEqual(twice.body.tasks.length, 0, 'already made, and twice in one request');
});

test('a batch is refused as a whole when one task is not valid, and needs an editor', async () => {
    const before = (await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n;
    const bad = await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [{ title: 'fine' }, { title: 'bad', assigneeIds: ['sam'] }] } });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n, before, 'nothing half made');
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [{ title: 'x' }] }, user: VIEWER })).status, 403);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [] } })).status, 400);
    const foreign = await call('POST', '/api/projects/p1/tasks', { body: { title: 'x', links: [{ kind: 'meeting', id: 'other' }] } });
    assert.strictEqual(foreign.body.code, 'link_not_in_project');
});

test('the people given a task get a bell, from create, batch and hand-over', async () => {
    const task = await make({ assigneeIds: ['eve'] });
    assert.deepStrictEqual(bell.map((b) => [b.assigneeIds, b.actorId, b.taskId]), [[['eve'], 'ed', task.id]]);
    bell = [];
    await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { assigneeIds: ['eve', 'vic'] } });
    assert.deepStrictEqual(bell.map((b) => b.assigneeIds), [['vic']]);
    bell = [];
    await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [{ title: 'a', assigneeIds: ['olga'] }, { title: 'b' }] } });
    assert.deepStrictEqual(bell.map((b) => b.assigneeIds), [['olga']]);
});

test('the AI expands a meeting\'s action items as the asker, also the ones already made (marked), and stores nothing', async () => {
    await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [{ title: 'Send the offer', source: { kind: 'meeting', id: 'mt-1', itemId: 'ai-1' } }] } });
    const before = (await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n;
    const res = await call('POST', '/api/projects/p1/meetings/mt-1/task-suggestions/improve', { user: EDITOR });
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(res.body.items.map((i) => [i.itemId, !!i.createdTaskId]), [['ai-1', true], ['ai-2', false]]);
    assert.deepStrictEqual(asked[0], ['meeting', 'ed', ['ai-1', 'ai-2'], ['olga', 'ed', 'eve']]);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS n FROM project_tasks')).rows[0].n, before);
});

test('improving needs an editor, a meeting of this project, and reports the AI\'s own refusals', async () => {
    assert.strictEqual((await call('POST', '/api/projects/p1/meetings/mt-1/task-suggestions/improve', { user: VIEWER })).status, 403);
    assert.strictEqual((await call('POST', '/api/projects/p1/meetings/mt-1/task-suggestions/improve', { user: STRANGER })).status, 404);
    assert.strictEqual((await call('POST', '/api/projects/p1/meetings/nope/task-suggestions/improve')).status, 404);
});

test('one task can be improved: the AI reads it opened, and the answer is a suggestion, not a change', async () => {
    const task = await make({ title: 'Fix the login', description: 'It fails.', labels: ['auth'] });
    const res = await call('POST', `/api/projects/p1/tasks/${task.id}/improve`);
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(res.body.suggestion.description, 'better');
    assert.deepStrictEqual(asked.at(-1), ['task', 'ed', 'Fix the login', ['auth']]);
    const stored = (await call('GET', '/api/projects/p1/tasks')).body.tasks.find((t) => t.id === task.id);
    assert.strictEqual(stored.description, 'It fails.', 'nothing was saved');
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks/nope/improve')).status, 404);
    assert.strictEqual((await call('POST', `/api/projects/p1/tasks/${task.id}/improve`, { user: VIEWER })).status, 403);
    const boom = await make({ title: 'boom' });
    const failed = await call('POST', `/api/projects/p1/tasks/${boom.id}/improve`);
    assert.strictEqual(failed.status, 503);
    assert.strictEqual(failed.body.code, 'ai_unavailable');
});

const ALL_ITEMS = NOTE.actionItems;
const withItems = async (items, fn) => {
    NOTE.actionItems = items;
    try { return await fn(); } finally { NOTE.actionItems = ALL_ITEMS; }
};
const batch = (items) => call('POST', '/api/projects/p1/tasks/batch', { body: { items } });
const src = (itemId) => ({ kind: 'meeting', id: 'mt-1', itemId });
const suggestions = async () => (await call('GET', '/api/projects/p1/meetings/mt-1/task-suggestions')).body.suggestions;

test('after the summary is regenerated a position holding another item is not "already a task", and a renumbered item is', async () => {
    const made = await withItems([{ id: 'ai-7', text: 'Draft the plan' }, { id: 'ai-8', text: 'Call the bank' }], async () => {
        const res = await batch([{ title: 'Draft the plan', source: src('ai-7') }]);
        assert.strictEqual(res.status, 201, res.text);
        assert.match(res.body.tasks[0].source.textHash, /^[0-9a-f]{16}$/);
        return res.body.tasks[0];
    });
    await withItems([{ id: 'ai-7', text: 'Call the bank' }], async () => {
        assert.strictEqual((await suggestions())[0].createdTaskId, null, 'the old ai-7 is gone; this one is new');
        const res = await batch([{ title: 'Call the bank', source: src('ai-7') }]);
        assert.deepStrictEqual([res.body.tasks.length, res.body.skipped], [1, 0]);
    });
    await withItems([{ id: 'ai-9', text: 'Draft the plan' }], async () => {
        // A regenerate renumbers its items: the same words at another position are the same task, not a second one.
        assert.strictEqual((await suggestions())[0].createdTaskId, made.id, 'the same words at another position are the same task');
        assert.strictEqual((await batch([{ title: 'Draft the plan', source: src('ai-9') }])).body.skipped, 1, 'and "Create all" does not make it twice');
    });
    await withItems([{ id: 'ai-7', text: 'draft the  plan' }], async () => {
        assert.strictEqual((await suggestions())[0].createdTaskId, made.id, 'same item, same position');
        assert.strictEqual((await batch([{ title: 'Draft the plan', source: src('ai-7') }])).body.skipped, 1);
    });
});

test('a task made before the text hash existed is still found by its item id', async () => {
    await store.createTask({ id: 'legacy-1', projectId: 'p1', title: 't', description: 'd', createdBy: 'ed', source: src('ai-6') });
    await withItems([{ id: 'ai-6', text: 'Whatever it says now' }], async () => {
        assert.strictEqual((await suggestions())[0].createdTaskId, 'legacy-1');
        const res = await batch([{ title: 'again', source: src('ai-6') }]);
        assert.deepStrictEqual([res.body.tasks.length, res.body.skipped], [0, 1]);
    });
});

test('two batches for the same meeting item at once make one task', async () => {
    await withItems([{ id: 'ai-5', text: 'Sign it' }], async () => {
        const items = [{ title: 'Sign it', source: src('ai-5') }];
        const [one, two] = await Promise.all([batch(items), batch(items)]);
        assert.deepStrictEqual([one.status, two.status], [201, 201]);
        assert.strictEqual(one.body.tasks.length + two.body.tasks.length, 1);
        assert.strictEqual(one.body.skipped + two.body.skipped, 1);
        const n = (await pg.query(`SELECT COUNT(*)::int AS n FROM project_tasks WHERE source->>'itemId' = 'ai-5'`)).rows[0].n;
        assert.strictEqual(n, 1);
        const single = await call('POST', '/api/projects/p1/tasks', { body: { title: 'Sign it', source: src('ai-5') } });
        assert.strictEqual(single.status, 409, 'made on its own, the same item is refused too');
        assert.strictEqual(single.body.code, 'already_a_task');
    });
});

test('a link gone stale stays on the task and never blocks editing the others', async () => {
    const task = await make({ links: [{ kind: 'document', id: 'doc-1' }, { kind: 'notebook', id: 'nb-1' }] });
    FILED.document = new Set();
    try {
        const edit = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { links: [{ kind: 'document', id: 'doc-1' }] } });
        assert.strictEqual(edit.status, 200, 'dropping nb-1 while doc-1 is no longer filed');
        assert.deepStrictEqual(edit.body.task.links, [{ kind: 'document', id: 'doc-1' }]);
        const added = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { links: [{ kind: 'document', id: 'doc-1' }, { kind: 'document', id: 'doc-x' }] } });
        assert.strictEqual(added.status, 400, 'a NEW link is still checked');
        assert.strictEqual(added.body.code, 'link_not_in_project');
    } finally { FILED.document = new Set(['doc-1']); }
});

test('a move that cannot happen changes nothing, and the board says whether it is cut', async () => {
    const task = await make({ title: 'Stay as I am' });
    const res = await call('PATCH', `/api/projects/p1/tasks/${task.id}`, { body: { title: 'Changed', status: 'doing', beforeId: 'no-such-task' } });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.code, 'move_target_not_found');
    const board = (await call('GET', '/api/projects/p1/tasks')).body;
    assert.strictEqual(board.truncated, false);
    const shown = board.tasks.find((t) => t.id === task.id);
    assert.deepStrictEqual([shown.title, shown.status], ['Stay as I am', 'todo']);
});

test('links and meetings are checked by id, not by the first page of the project\'s listing', async () => {
    await pg.exec(`CREATE TABLE notebooks (id TEXT PRIMARY KEY, name TEXT, project_id TEXT);
                   CREATE TABLE studio_documents (id TEXT PRIMARY KEY, name TEXT, project_id TEXT, kind TEXT, archived BOOLEAN DEFAULT false);
                   CREATE TABLE transcriptions (id TEXT PRIMARY KEY, title TEXT, project_id TEXT)`);
    await pg.exec(`INSERT INTO notebooks SELECT 'nb-' || s, 'n', 'p1' FROM generate_series(1, 120) s;
                   INSERT INTO studio_documents SELECT 'd-' || s, 'd', 'p1', 'document' FROM generate_series(1, 150) s;
                   INSERT INTO transcriptions SELECT 'm-' || s, 'm', 'p1' FROM generate_series(1, 150) s;
                   INSERT INTO notebooks VALUES ('nb-other', 'n', 'p2')`);
    const plain = serve('/api/projects', makeProjectTasksRouter({
        requireProjectRole,
        getProjectRole: async (userId, projectId) => ROLES[projectId]?.[userId] || null,
        getProject: async (id) => (PROJECTS[id] ? { ...PROJECTS[id] } : null),
        store, chatStore, chatCrypto, query: (sql, params) => db.query(sql, params),
        listPeople: async () => [],
        readMeeting: async (req, project, id) => ({ id, title: 'Old meeting', projectId: project.id, actionItems: [] }),
        emit: async () => {}, logActivity: async () => {}, notifier: { assigned: async () => {} },
        commentStore: { deleteForTarget: async () => 0 },
    }), { user: EDITOR });
    try {
        const links = [{ kind: 'notebook', id: 'nb-1' }, { kind: 'document', id: 'd-150' }, { kind: 'meeting', id: 'm-1' }];
        const ok = await plain.call('POST', '/api/projects/p1/tasks', { body: { title: 'old items', links } });
        assert.strictEqual(ok.status, 201, ok.text);
        for (const link of [{ kind: 'notebook', id: 'nb-other' }, { kind: 'document', id: 'nope' }, { kind: 'meeting', id: 'nope' }]) {
            const res = await plain.call('POST', '/api/projects/p1/tasks', { body: { title: 'x', links: [link] } });
            assert.strictEqual(res.body.code, 'link_not_in_project', JSON.stringify(link));
        }
        const suggest = await plain.call('GET', '/api/projects/p1/meetings/m-1/task-suggestions');
        assert.strictEqual(suggest.status, 200, 'the 150th-newest meeting is still filed');
        assert.strictEqual((await plain.call('GET', '/api/projects/p1/meetings/nope/task-suggestions')).status, 404);
    } finally { await plain.close(); }
});

test('planning dates persist and date patches validate against the unchanged endpoint', async () => {
    const task = await make({ startDate: '2026-10-02', dueDate: '2026-10-06' });
    assert.strictEqual(task.startDate, '2026-10-02');
    const path = `/api/projects/p1/tasks/${task.id}`;
    const invalid = await call('PATCH', path, { body: { startDate: '2026-10-07' } });
    assert.strictEqual(invalid.status, 400);
    assert.strictEqual((await store.getTask('p1', task.id)).startDate, '2026-10-02');
    assert.strictEqual((await call('PATCH', path, { body: { dueDate: '2026-10-01' } })).status, 400);
    const moved = await call('PATCH', path, { body: { startDate: '2026-10-10', dueDate: '2026-10-14' } });
    assert.strictEqual(moved.status, 200, moved.text);
    assert.strictEqual(moved.body.task.startDate, '2026-10-10');
    assert.strictEqual(moved.body.task.status, 'todo');
    const removed = await call('PATCH', path, { body: { startDate: null, dueDate: null } });
    assert.strictEqual(removed.body.task.startDate, null);
    assert.strictEqual(removed.body.task.dueDate, null);
    assert.strictEqual((await call('PATCH', path, { body: { startDate: '2026-02-30' } })).status, 400);
    assert.strictEqual((await call('PATCH', path, { body: { startDate: '2026-10-01' }, user: VIEWER })).status, 403);
    assert.strictEqual((await call('PATCH', path, { body: { startDate: '2026-10-01' }, user: STRANGER })).status, 404);
});

test('invalid planning ranges refuse single and batch creation before writing anything', async () => {
    const before = (await store.listTasks('p1')).length;
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks', { body: { title: 'Invalid', startDate: '2026-11-02', dueDate: '2026-11-01' } })).status, 400);
    assert.strictEqual((await call('POST', '/api/projects/p1/tasks/batch', { body: { items: [{ title: 'Valid' }, { title: 'Invalid', startDate: '2026-11-02', dueDate: '2026-11-01' }] } })).status, 400);
    assert.strictEqual((await store.listTasks('p1')).length, before);
});

const poker = (step, body, user) => call('POST', `/api/projects/p1/tasks/poker/session/${step}`, { body, user });

test('poker starts on one task alone, and not while a session runs or on a task that is not there', async () => {
    const a = await make({ title: 'Solo' });
    const b = await make({ title: 'Other' });
    const started = await poker('start', { taskId: a.id });
    assert.strictEqual(started.status, 201, started.text);
    assert.strictEqual(started.body.session.taskTitle, 'Solo');
    assert.deepStrictEqual(started.body.session.queueTaskIds, [], 'no queue for a one-task session');
    assert.deepStrictEqual(started.body.session.queueTitles, []);
    assert.strictEqual((await poker('start', { taskIds: [b.id] })).status, 409, 'one session per project');
    assert.strictEqual((await poker('start', {})).status, 400, 'taskId or taskIds is required');
    assert.strictEqual((await poker('start', { taskIds: ['nope'] })).status, 404, 'a queued task must exist in the project');
    const cancelled = await poker('cancel', { sessionId: started.body.session.sessionId });
    assert.strictEqual(cancelled.status, 200, cancelled.text);
});

test('a queued poker session estimates every task in turn and completes at the end of the queue', async () => {
    const a = await make({ title: 'A' });
    const b = await make({ title: 'B' });
    const c = await make({ title: 'C' });
    const started = await poker('start', { taskIds: [a.id, b.id, c.id] });
    assert.strictEqual(started.status, 201, started.text);
    const { sessionId } = started.body.session;
    assert.strictEqual(started.body.session.taskId, a.id);
    assert.strictEqual(started.body.session.taskTitle, 'A');
    assert.deepStrictEqual(started.body.session.queueTaskIds, [b.id, c.id]);
    assert.deepStrictEqual(started.body.session.queueTitles, ['B', 'C'], 'queue titles opened like the task title');
    // Saving an estimate needs the cards on the table first.
    const early = await poker('next', { sessionId, storyPoints: 5 });
    assert.strictEqual(early.status, 409);
    assert.strictEqual(early.body.code, 'poker_session_not_revealed');
    assert.strictEqual((await store.getTask('p1', a.id)).storyPoints, null, 'nothing scored too early');
    // First item: a viewer votes, the editor reveals, next scores it and moves to b.
    assert.strictEqual((await poker('vote', { sessionId, vote: '5' }, VIEWER)).status, 200);
    assert.strictEqual((await poker('reveal', { sessionId })).status, 200);
    const one = await poker('next', { sessionId, storyPoints: 5 });
    assert.strictEqual(one.status, 200, one.text);
    assert.strictEqual(one.body.task.id, a.id);
    assert.strictEqual(one.body.task.storyPoints, 5);
    assert.strictEqual(one.body.session.taskId, b.id);
    assert.strictEqual(one.body.session.phase, 'voting');
    assert.deepStrictEqual(one.body.session.voterIds, [], 'a fresh vote for the next item');
    assert.deepStrictEqual(one.body.session.queueTaskIds, [c.id]);
    assert.deepStrictEqual(one.body.session.queueTitles, ['C']);
    // Second item.
    await poker('vote', { sessionId, vote: '8' }, VIEWER);
    await poker('reveal', { sessionId });
    const two = await poker('next', { sessionId, storyPoints: 8 });
    assert.strictEqual(two.body.task.id, b.id);
    assert.strictEqual(two.body.session.taskId, c.id);
    assert.deepStrictEqual(two.body.session.queueTaskIds, []);
    // Last item: the queue is empty, so saving the estimate closes the session.
    await poker('vote', { sessionId, vote: '3' }, VIEWER);
    await poker('reveal', { sessionId });
    const three = await poker('next', { sessionId, storyPoints: 3 });
    assert.strictEqual(three.body.task.id, c.id);
    assert.strictEqual(three.body.task.storyPoints, 3);
    assert.strictEqual(three.body.session, null, 'the session is over');
    assert.strictEqual((await store.getTask('p1', c.id)).storyPoints, 3);
    assert.strictEqual((await call('GET', '/api/projects/p1/tasks/poker/session', { user: VIEWER })).body.session, null);
    assert.deepStrictEqual(events.filter((e) => e.kind === 'task.updated').map((e) => e.payload.taskId), [a.id, b.id, c.id]);
    assert.ok(transient.every(([, event]) => event.kind === 'task.poker.updated'));
    // A finished session frees the project for the next one.
    assert.strictEqual((await poker('start', { taskId: a.id })).status, 201);
    await poker('cancel', { sessionId: (await store.getPokerSession('p1')).sessionId });
});

test('next needs an editor and a real session', async () => {
    const a = await make({ title: 'Guarded' });
    const started = await poker('start', { taskIds: [a.id] });
    const { sessionId } = started.body.session;
    assert.strictEqual((await poker('next', { sessionId, storyPoints: 5 }, VIEWER)).status, 403);
    assert.strictEqual((await poker('next', { sessionId: 'no-such-session', storyPoints: 5 })).status, 409);
    assert.strictEqual((await poker('next', { sessionId, storyPoints: 4 })).status, 400, 'still a Fibonacci estimate');
    await poker('cancel', { sessionId });
});

test('dependency links survive storage, stay separate from related tasks and reject cycles', async () => {
    const a = await make({ title: 'Predecessor' });
    const b = await make({ title: 'Successor', links: [{ kind: 'task', id: a.id, relation: 'depends_on' }] });
    assert.deepStrictEqual(b.links, [{ kind: 'task', id: a.id, relation: 'depends_on' }]);
    assert.deepStrictEqual((await store.getTask('p1', b.id)).links, b.links);
    const c = await make({ links: [{ kind: 'task', id: b.id, relation: 'depends_on' }] });
    const cycle = await call('PATCH', `/api/projects/p1/tasks/${a.id}`, { body: { links: [{ kind: 'task', id: c.id, relation: 'depends_on' }] } });
    assert.strictEqual(cycle.status, 400);
    assert.deepStrictEqual((await store.getTask('p1', a.id)).links, []);
    const related = await call('PATCH', `/api/projects/p1/tasks/${a.id}`, { body: { links: [{ kind: 'task', id: b.id }] } });
    assert.strictEqual(related.status, 200, related.text);
    const converted = await call('PATCH', `/api/projects/p1/tasks/${a.id}`, { body: { links: [{ kind: 'task', id: b.id, relation: 'depends_on' }] } });
    assert.strictEqual(converted.status, 400);
    const invalid = await call('PATCH', `/api/projects/p1/tasks/${a.id}`, { body: { links: [{ kind: 'document', id: 'doc-1', relation: 'depends_on' }] } });
    assert.strictEqual(invalid.status, 400);
    const removed = await call('PATCH', `/api/projects/p1/tasks/${b.id}`, { body: { links: [] } });
    assert.strictEqual(removed.status, 200, removed.text);
    assert.deepStrictEqual(removed.body.task.links, []);
});

test('the AI improvements take no fields: one sent is refused by name and the AI is not asked', async () => {
    const task = await make({ title: 'Fields' });
    const before = asked.length;
    for (const url of ['/api/projects/p1/meetings/mt-1/task-suggestions/improve', `/api/projects/p1/tasks/${task.id}/improve`]) {
        assertRefused(assert, await call('POST', url, { body: { note: 'shorter' } }), undefined, /does not take "note"/);
    }
    assert.strictEqual(asked.length, before);
    assert.strictEqual((await call('POST', `/api/projects/p1/tasks/${task.id}/improve`, { body: {} })).status, 200);
});

test('a task made by somebody alone in the project is theirs; with colleagues, or when they say nobody, it starts unassigned', async () => {
    const make = async (projectId, body) => (await call('POST', `/api/projects/${projectId}/tasks`, { body: { title: 'Plan', ...body }, user: OWNER })).body.task.assigneeIds;
    assert.deepStrictEqual(await make('solo', {}), ['olga']);
    assert.deepStrictEqual(await make('solo', { assigneeIds: [] }), []);
    assert.deepStrictEqual(await make('p1', {}), []);
});

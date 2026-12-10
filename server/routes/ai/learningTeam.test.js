'use strict';

/**
 * Team learning routes (routes/ai/learningTeam.mts) with fake collaborators: the admin routes act on the admin's
 * own organisation only, refuse what does not exist there, and the learner sees what reaches them.
 *
 * Run: cd server && node --test routes/ai/learningTeam.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLearningTeamRouter } = require('./learningTeam.mts');
const { dispatcher } = require('../../testUtils/routeHarness');

const pass = (_req, _res, next) => next();
const COURSES = [
    { id: 'course-foundations', title: 'Foundations', lessonIds: ['getting-started'] },
    { id: 'orgc-1', title: 'Our policy', lessonIds: ['orgl-abc123'], own: true },
];

function setup({ admin = true } = {}) {
    const rows = [];
    const calls = { forgotten: [], record: [] };
    const store = {
        listForOrg: async (orgId) => rows.filter((r) => r.orgId === orgId),
        create: async (orgId, input, actorId) => {
            const row = { id: `as${rows.length + 1}`, orgId, groupId: null, dueDate: null, remind: true, createdBy: actorId, createdAt: '2026-12-01T00:00:00.000Z', ...input };
            rows.push(row);
            return row;
        },
        remove: async (orgId, id) => {
            const i = rows.findIndex((r) => r.orgId === orgId && r.id === id);
            if (i < 0) return false;
            rows.splice(i, 1);
            return true;
        },
    };
    const router = createLearningTeamRouter({
        requireAuth: pass,
        // The real gate sets primaryOrgId to the admin's own organisation; a non-admin is refused before the handler.
        requirePrimaryOrgAdmin: () => (req, res, next) => {
            if (!admin) return res.status(403).json({ error: 'Organization admin access required' });
            req.primaryOrgId = 'org-a';
            return next();
        },
        store: () => /** @type {any} */ (store),
        orgCourses: async () => COURSES,
        orgGroups: async () => ({ g1: 'Sales' }),
        loadOrgLearning: async () => ({
            members: [{ id: 'u1', displayName: 'Ann', email: null, groups: ['g1'] }],
            courses: COURSES, groupNames: { g1: 'Sales' }, progressByUser: {}, visibleByUser: {},
        }),
        forgetOrgOverview: (orgId) => calls.forgotten.push(orgId),
        learner: async () => ({ groups: ['g1'], progress: {}, visible: undefined }),
        recordFile: async (orgId, query, locale) => {
            calls.record.push({ orgId, query, locale });
            return { body: 'a,b\r\n', contentType: 'text/csv; charset=utf-8', filename: 'training-record-2026-12-10.csv' };
        },
    });
    const dispatch = dispatcher(router, { session: () => ({ user: { id: 'admin-a', organizationId: 'org-a' } }) });
    return { rows, calls, dispatch };
}

test('an admin assigns a path or a course of their organisation; the overview cache is dropped', async () => {
    const { rows, calls, dispatch } = setup();
    let res = await dispatch({ method: 'POST', url: '/assignments', body: { targetType: 'path', targetId: 'everyday', audienceType: 'everyone', dueDate: '2027-01-31' } });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.assignment.orgId, 'org-a');
    assert.equal(res.body.assignment.createdBy, 'admin-a');
    res = await dispatch({ method: 'POST', url: '/assignments', body: { targetType: 'course', targetId: 'orgc-1', audienceType: 'group', groupId: 'g1' } });
    assert.equal(res.statusCode, 201);
    assert.equal(rows.length, 2);
    assert.deepEqual(calls.forgotten, ['org-a', 'org-a']);
});

test('refused: an unknown course or path, a group of another organisation, a missing group, a bad date, an unknown field', async () => {
    const { rows, dispatch } = setup();
    const cases = [
        [{ targetType: 'course', targetId: 'course-nope', audienceType: 'everyone' }, 'unknown_course'],
        [{ targetType: 'path', targetId: 'nope', audienceType: 'everyone' }, 'unknown_path'],
        [{ targetType: 'course', targetId: 'course-foundations', audienceType: 'group', groupId: 'g-other-org' }, 'unknown_group'],
        // An inherited property name is not a group of the organisation.
        [{ targetType: 'course', targetId: 'course-foundations', audienceType: 'group', groupId: 'toString' }, 'unknown_group'],
        [{ targetType: 'course', targetId: 'course-foundations', audienceType: 'group' }, 'group_required'],
    ];
    for (const [body, code] of cases) {
        const res = await dispatch({ method: 'POST', url: '/assignments', body });
        assert.equal(res.statusCode, 400, JSON.stringify(body));
        assert.equal(res.body.code, code);
    }
    for (const body of [
        { targetType: 'course', targetId: 'course-foundations', audienceType: 'everyone', dueDate: '31-01-2027' },
        { targetType: 'course', targetId: 'course-foundations', audienceType: 'everyone', orgId: 'org-b' },
    ]) {
        const res = await dispatch({ method: 'POST', url: '/assignments', body });
        assert.equal(res.statusCode, 400, JSON.stringify(body));
    }
    assert.equal(rows.length, 0);
});

test('removal finds only an assignment of the admin\'s own organisation', async () => {
    const { rows, dispatch } = setup();
    rows.push({ id: 'b1', orgId: 'org-b', targetType: 'course', targetId: 'course-foundations', audienceType: 'everyone' });
    let res = await dispatch({ method: 'POST', url: '/assignments/remove', body: { id: 'b1' } });
    assert.equal(res.statusCode, 404);
    assert.equal(rows.length, 1);
    await dispatch({ method: 'POST', url: '/assignments', body: { targetType: 'course', targetId: 'course-foundations', audienceType: 'everyone' } });
    res = await dispatch({ method: 'POST', url: '/assignments/remove', body: { id: 'as2' } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(rows.map((r) => r.id), ['b1']);
});

test('the admin list: summaries, assignable courses, paths and groups', async () => {
    const { dispatch } = setup();
    await dispatch({ method: 'POST', url: '/assignments', body: { targetType: 'course', targetId: 'course-foundations', audienceType: 'group', groupId: 'g1' } });
    const res = await dispatch({ method: 'GET', url: '/assignments' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.assignments.length, 1);
    assert.equal(res.body.assignments[0].groupName, 'Sales');
    assert.deepEqual(res.body.assignments[0].counts, { not_started: 1, in_progress: 0, done: 0, overdue: 0, unavailable: 0 });
    assert.deepEqual(res.body.courses.map((c) => c.own), [false, true]);
    assert.deepEqual(res.body.paths.find((p) => p.id === 'everyday').courseIds, ['course-foundations'], 'a path lists the courses that exist');
    assert.deepEqual(res.body.groups, [{ id: 'g1', name: 'Sales' }]);
});

test('a member who is not an admin is refused the admin routes but sees their own assignments', async () => {
    const admin = setup();
    await admin.dispatch({ method: 'POST', url: '/assignments', body: { targetType: 'course', targetId: 'course-foundations', audienceType: 'group', groupId: 'g1', dueDate: '2026-01-01' } });
    const member = setup({ admin: false });
    member.rows.push(...admin.rows);
    for (const [method, url, body] of [['GET', '/assignments'], ['POST', '/assignments', { targetType: 'path', targetId: 'everyday', audienceType: 'everyone' }], ['GET', '/training-record?format=csv']]) {
        const res = await member.dispatch({ method, url, body });
        assert.equal(res.statusCode, 403, `${method} ${url}`);
    }
    const mine = await member.dispatch({ method: 'GET', url: '/assignments/mine' });
    assert.equal(mine.statusCode, 200);
    assert.deepEqual(mine.body.assignments.map((a) => [a.id, a.title, a.status]), [['as1', 'Foundations', 'overdue']]);
});

test('the training record: format and dates checked, the file of the admin\'s organisation in their language', async () => {
    const { calls, dispatch } = setup();
    let res = await dispatch({ method: 'GET', url: '/training-record?format=xls' });
    assert.equal(res.statusCode, 400);
    res = await dispatch({ method: 'GET', url: '/training-record?format=csv&from=2026-12-01&to=2026-01-01' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'bad_range');
    res = await dispatch({ method: 'GET', url: '/training-record?format=csv&from=2026-01-01&to=2026-12-31&locale=nl' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'a,b\r\n');
    assert.deepEqual(calls.record, [{ orgId: 'org-a', query: { format: 'csv', from: '2026-01-01', to: '2026-12-31', locale: 'nl' }, locale: 'nl' }]);
});

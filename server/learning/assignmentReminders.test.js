// @typecheck
/**
 * Reminders about assigned training (learning/assignmentReminders.mts), with a fake store and fake bell and mail:
 * who hears, how often, the cap per tick, and that a failed bell leaves no mark.
 *
 * Run: cd server && node --test learning/assignmentReminders.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { runAssignmentReminders, reminderSettings, reminderText } = require('./assignmentReminders.mts');
const { runAssignmentRemindersSafely } = require('../jobs/learningNudge');

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const COURSES = [{ id: 'course-a', title: 'Course A', lessonIds: ['a1'] }];
const assignment = (over = {}) => ({
    id: 'as1', orgId: 'org1', targetType: 'course', targetId: 'course-a', audienceType: 'everyone', groupId: null,
    dueDate: '2026-12-20', remind: true, createdBy: null, createdAt: '2026-12-01T00:00:00.000Z', ...over,
});
const member = (id, over = {}) => ({ id, displayName: id, email: `${id}@example.test`, groups: [], user: { preferredLocale: 'nl' }, ...over });

function fakes({ assignments = [assignment()], members = [member('u1'), member('u2')], progressByUser = {}, marks = [], notifyFails = new Set(), env = {} } = {}) {
    const state = { notified: /** @type {any[]} */ ([]), mailed: /** @type {any[]} */ ([]), marked: /** @type {string[]} */ ([]) };
    const deps = {
        store: /** @type {any} */ ({
            listRemindable: async () => assignments,
            reminderMarks: async () => marks,
            markReminded: async (aid, uid) => { state.marked.push(`${aid}:${uid}`); },
        }),
        loadOrgLearning: async () => ({ members, courses: COURSES, progressByUser, visibleByUser: {} }),
        notify: async (msg) => {
            if (notifyFails.has(msg.userId)) throw new Error('bell down');
            state.notified.push(msg);
        },
        mail: async (msg) => { state.mailed.push(msg.userId); },
        env,
    };
    return { state, deps };
}

test('everyone the assignment reaches who has not finished it hears once, in their own language', async () => {
    const { state, deps } = fakes({ progressByUser: { u2: { a1: { completedAt: '2026-12-05T00:00:00Z' } } } });
    const result = await runAssignmentReminders({ now: NOW, deps });
    assert.deepStrictEqual(result, { reminded: 1, skipped: 1, errors: 0 });
    assert.deepStrictEqual(state.notified.map((m) => [m.userId, m.title, m.dueDate, m.overdue, m.locale, m.email]), [['u1', 'Course A', '2026-12-20', false, 'nl', 'u1@example.test']]);
    assert.deepStrictEqual(state.mailed, ['u1']);
    assert.deepStrictEqual(state.marked, ['as1:u1']);
});

test('not again within the interval; again after it', async () => {
    const recent = fakes({ members: [member('u1')], marks: [{ assignmentId: 'as1', userId: 'u1', lastSentAt: new Date(NOW - 3 * DAY).toISOString() }] });
    assert.strictEqual((await runAssignmentReminders({ now: NOW, deps: recent.deps })).reminded, 0);
    const old = fakes({ members: [member('u1')], marks: [{ assignmentId: 'as1', userId: 'u1', lastSentAt: new Date(NOW - 8 * DAY).toISOString() }] });
    assert.strictEqual((await runAssignmentReminders({ now: NOW, deps: old.deps })).reminded, 1);
    const custom = fakes({ members: [member('u1')], env: { LEARNING_ASSIGNMENT_REMIND_EVERY_DAYS: '10' }, marks: [{ assignmentId: 'as1', userId: 'u1', lastSentAt: new Date(NOW - 8 * DAY).toISOString() }] });
    assert.strictEqual((await runAssignmentReminders({ now: NOW, deps: custom.deps })).reminded, 0);
});

test('a group assignment reaches only that group; an overdue one says so', async () => {
    const { state, deps } = fakes({
        assignments: [assignment({ audienceType: 'group', groupId: 'g1', dueDate: '2026-12-01' })],
        members: [member('u1', { groups: ['g1'] }), member('u2')],
    });
    await runAssignmentReminders({ now: NOW, deps });
    assert.deepStrictEqual(state.notified.map((m) => [m.userId, m.overdue]), [['u1', true]]);
});

test('the cap per tick holds; 0 means unlimited', async () => {
    const many = Array.from({ length: 5 }, (_, i) => member(`u${i}`));
    const capped = fakes({ members: many, env: { LEARNING_ASSIGNMENT_REMINDERS_PER_TICK: '2' } });
    assert.strictEqual((await runAssignmentReminders({ now: NOW, deps: capped.deps })).reminded, 2);
    const free = fakes({ members: many, env: { LEARNING_ASSIGNMENT_REMINDERS_PER_TICK: '0' } });
    assert.strictEqual((await runAssignmentReminders({ now: NOW, deps: free.deps })).reminded, 5);
    assert.deepStrictEqual(reminderSettings({}), { perTick: 200, everyDays: 7 });
    assert.deepStrictEqual(reminderSettings({ LEARNING_ASSIGNMENT_REMIND_EVERY_DAYS: '0' }).everyDays, 7, 'an interval of 0 falls back to the default');
});

test('a bell that did not land leaves no mark and sends no mail', async () => {
    const { state, deps } = fakes({ notifyFails: new Set(['u1']) });
    const result = await runAssignmentReminders({ now: NOW, deps });
    assert.strictEqual(result.errors, 1);
    assert.deepStrictEqual(state.marked, ['as1:u2']);
    assert.deepStrictEqual(state.mailed, ['u2']);
});

test('the language is read per person, since the org loader\'s member rows do not carry it', async () => {
    const { state, deps } = fakes({ members: [member('u1', { user: {} }), member('u2', { user: {} }), member('u3', { user: {} })] });
    /** @type {Record<string, string | null>} */
    const locales = { u1: 'nl', u2: null };
    const result = await runAssignmentReminders({
        now: NOW,
        deps: { ...deps, localeOf: async (id) => { if (id === 'u3') throw new Error('db down'); return locales[id] ?? null; } },
    });
    assert.strictEqual(result.reminded, 3);
    assert.deepStrictEqual(state.notified.map((m) => [m.userId, m.locale]), [['u1', 'nl'], ['u2', 'en'], ['u3', 'en']]);
});

test('a suspended account is not reminded', async () => {
    const { state, deps } = fakes({ members: [member('u1', { user: { status: 'suspended' } }), member('u2', { user: { status: 'active' } })] });
    const result = await runAssignmentReminders({ now: NOW, deps });
    assert.deepStrictEqual(result, { reminded: 1, skipped: 1, errors: 0 });
    assert.deepStrictEqual(state.notified.map((m) => m.userId), ['u2']);
});

test('a built-in course or path is named by its title in the person\'s language; an organisation\'s own course as stored', async () => {
    const msg = { userId: 'u1', email: null, locale: 'nl', dueDate: null, overdue: false };
    /** @type {(locale: string, key: string, vars?: Record<string, unknown>) => Promise<string>} */
    const translate = async (locale, key, vars) => {
        if (locale === 'nl' && key === 'learn.path.everyday') return 'Dagelijks werk';
        if (key === 'learn_admin.remind.subject') return `Opdracht: ${vars?.title}`;
        return key;
    };
    assert.strictEqual((await reminderText({ ...msg, title: 'Everyday work', titleKey: 'learn.path.everyday' }, translate)).subject, 'Opdracht: Dagelijks werk');
    assert.strictEqual((await reminderText({ ...msg, title: 'Make Bee Flow Yours', titleKey: 'learn.course.power.title' }, translate)).subject, 'Opdracht: Make Bee Flow Yours', 'English when the locale has no title');
    assert.strictEqual((await reminderText({ ...msg, title: 'Our own course', titleKey: null }, translate)).subject, 'Opdracht: Our own course');

    const path = fakes({ assignments: [assignment({ targetType: 'path', targetId: 'everyday' })], members: [member('u1')] });
    await runAssignmentReminders({ now: NOW, deps: { ...path.deps, loadOrgLearning: async () => ({ members: [member('u1')], courses: [{ id: 'course-foundations', title: 'Bee Flow Foundations', lessonIds: ['getting-started'] }], progressByUser: {}, visibleByUser: {} }) } });
    assert.deepStrictEqual(path.state.notified.map((m) => [m.title, m.titleKey]), [['Everyday work', 'learn.path.everyday']]);
    const course = fakes({ members: [member('u1')] });
    await runAssignmentReminders({ now: NOW, deps: course.deps });
    assert.strictEqual(course.state.notified[0].titleKey, 'learn.course.a.title');
});

test('the real deps read each person\'s language through the account store', async () => {
    const { realReminderDeps } = require('./assignmentReminders.mts');
    const userStore = require('../stores/userStore');
    const original = userStore.getUser;
    /** @type {any} */ (userStore).getUser = async (/** @type {string} */ id) => (id === 'u1' ? { id, preferredLocale: 'nl' } : null);
    try {
        assert.strictEqual(await realReminderDeps().localeOf?.('u1'), 'nl');
    } finally {
        /** @type {any} */ (userStore).getUser = original;
    }
});

test('the nudge job runs the reminders and never throws from them', async () => {
    const { deps } = fakes();
    const ok = await runAssignmentRemindersSafely({ now: NOW, deps: /** @type {any} */ (deps) });
    assert.strictEqual(ok?.reminded, 2);
    const broken = { ...deps, store: { listRemindable: async () => { throw new Error('db down'); } } };
    assert.strictEqual(await runAssignmentRemindersSafely({ now: NOW, deps: /** @type {any} */ (broken) }), null);
});

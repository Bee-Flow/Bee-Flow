// @typecheck
/**
 * learning_assignments on a real Postgres (PGlite): scoped on the organisation, capped per organisation, gone with
 * the organisation, and the reminder marks and the reminder window.
 *
 * Run: cd server && node --test stores/learningAssignmentStore.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { makeLearningAssignmentStore } = require('./learningAssignmentStore.mts');
const { LEARNING_ASSIGNMENTS_DDL } = require('./ddl/learning-assignments-2026-12.js');

const { pg, db } = pgliteDb();
const store = makeLearningAssignmentStore(db, { env: { LEARNING_ASSIGNMENTS_MAX_PER_ORG: '3' } });

before(async () => {
    await pg.exec('CREATE TABLE organizations (id TEXT PRIMARY KEY)');
    await pg.exec("INSERT INTO organizations (id) VALUES ('org-a'), ('org-b'), ('org-c')");
    for (const sql of LEARNING_ASSIGNMENTS_DDL) await pg.exec(sql);
});
after(async () => { await pg.close(); });

test('the schema can be created again without changes', async () => {
    for (const sql of LEARNING_ASSIGNMENTS_DDL) await pg.exec(sql);
});

test('an assignment is created with its fields and listed for its own organisation only', async () => {
    const a = await store.create('org-a', { targetType: 'path', targetId: 'everyday', audienceType: 'everyone', groupId: 'ignored', dueDate: '2027-01-31' }, 'admin-a');
    assert.ok(a);
    assert.strictEqual(a.orgId, 'org-a');
    assert.strictEqual(a.targetType, 'path');
    assert.strictEqual(a.groupId, null, 'a group is kept only for a group audience');
    assert.strictEqual(a.dueDate, '2027-01-31');
    assert.strictEqual(a.remind, true);
    assert.strictEqual(a.createdBy, 'admin-a');
    const g = await store.create('org-a', { targetType: 'course', targetId: 'course-x', audienceType: 'group', groupId: 'g1', remind: false }, null);
    assert.strictEqual(g?.groupId, 'g1');
    assert.strictEqual(g?.dueDate, null);
    assert.strictEqual(g?.remind, false);
    assert.deepStrictEqual((await store.listForOrg('org-a')).map((x) => x.id), [a.id, g?.id]);
    assert.deepStrictEqual(await store.listForOrg('org-b'), []);
});

test('another organisation cannot remove an assignment; its own admin can', async () => {
    const [a] = await store.listForOrg('org-a');
    assert.strictEqual(await store.remove('org-b', a.id), false);
    assert.strictEqual((await store.listForOrg('org-a')).length, 2);
    assert.strictEqual(await store.remove('org-a', a.id), true);
    assert.strictEqual(await store.remove('org-a', a.id), false);
});

test('at most the cap per organisation; another organisation has its own count', async () => {
    for (let i = 0; i < 3; i++) assert.ok(await store.create('org-b', { targetType: 'course', targetId: `c${i}`, audienceType: 'everyone' }, null));
    assert.strictEqual(await store.create('org-b', { targetType: 'course', targetId: 'c9', audienceType: 'everyone' }, null), null);
    const unlimited = makeLearningAssignmentStore(db, { env: { LEARNING_ASSIGNMENTS_MAX_PER_ORG: '0' } });
    assert.ok(await unlimited.create('org-b', { targetType: 'course', targetId: 'c9', audienceType: 'everyone' }, null), '0 = unlimited');
});

test('reminder marks are kept per person and assignment and go with the assignment', async () => {
    const a = await store.create('org-c', { targetType: 'course', targetId: 'c1', audienceType: 'everyone' }, null);
    assert.ok(a);
    await store.markReminded(a.id, 'u1', new Date('2026-12-01T08:00:00Z'));
    await store.markReminded(a.id, 'u1', new Date('2026-12-08T08:00:00Z'));
    await store.markReminded(a.id, 'u2', new Date('2026-12-02T08:00:00Z'));
    const marks = await store.reminderMarks([a.id]);
    assert.deepStrictEqual(marks.map((m) => [m.userId, m.lastSentAt]).sort(), [['u1', '2026-12-08T08:00:00.000Z'], ['u2', '2026-12-02T08:00:00.000Z']]);
    assert.deepStrictEqual(await store.reminderMarks([]), []);
    await store.remove('org-c', a.id);
    assert.deepStrictEqual(await store.reminderMarks([a.id]), []);
});

test('the reminder window: until 30 days after the due date, or 60 days after creation without one; never with reminders off', async () => {
    await pg.exec("DELETE FROM learning_assignments WHERE organization_id = 'org-c'");
    const now = new Date('2026-12-10T12:00:00Z');
    const free = makeLearningAssignmentStore(db, { env: { LEARNING_ASSIGNMENTS_MAX_PER_ORG: '0' } });
    const mk = async (over) => free.create('org-c', { targetType: 'course', targetId: 'c1', audienceType: 'everyone', ...over }, null);
    const dueRecent = await mk({ dueDate: '2026-11-15' });
    const dueLongAgo = await mk({ dueDate: '2026-10-01' });
    const off = await mk({ dueDate: '2027-01-01', remind: false });
    const noDueNew = await mk({});
    const noDueOld = await mk({});
    await pg.query("UPDATE learning_assignments SET created_at = '2026-09-01T00:00:00Z' WHERE id = $1", [noDueOld?.id]);
    const ids = (await store.listRemindable(now)).filter((x) => x.orgId === 'org-c').map((x) => x.id).sort();
    assert.deepStrictEqual(ids, [dueRecent?.id, noDueNew?.id].sort());
    assert.ok(dueLongAgo && off);
});

test('an assignment goes with its organisation', async () => {
    await pg.query("DELETE FROM organizations WHERE id = 'org-c'");
    assert.deepStrictEqual(await store.listForOrg('org-c'), []);
});

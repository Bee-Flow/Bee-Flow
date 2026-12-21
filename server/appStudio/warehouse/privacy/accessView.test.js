/**
 * Access and privacy (accessView.mts) on the real Postgres app engine (PGlite), over a model table a
 * refresh filled from a raw table:
 *
 *   the grid    reflects the access a model table has, in the runtime's words, and follows a change made
 *               through the model table's own confirmed save (modelAccess.mts setModelAccess)
 *   view as     the rows a role and a named member read equal what the read runner of every screen gives
 *               them (runRecordList under the same role and viewer), hidden columns included; a role
 *               without a person reads none of a rule on the person signed in, and says so
 *   refusals    a non-member, the owner as "someone else", an unknown role; the audit names the role, never who
 *   limiter     view as has its own (STUDIO_WH_VIEW_AS_RPM), not the one of the reads
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/privacy/accessView.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE, OWNER } = require('../warehouseApp.testkit');
const { runLoadJob } = require('../loadRun.mts');
const { runRefreshJob } = require('../refreshRun.mts');
const { accessGrid, viewAs, realViewAsDeps } = require('./accessView.mts');
const { setModelAccess } = require('../modelAccess.mts');
const dataReadRunner = require('../../dataReadRunner');
const { withViewerAttributes } = require('../../viewerAttributes.mts');
const studioAppDbStore = require('../../../stores/studioAppDbStore');
const studioAppDataStore = require('../../../stores/studioAppDataStore');

const CONTACTS = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    recipe: { steps: [{ from: RAW.id }] },
    fields: [
        { id: 'fld_mm0001', key: 'email', type: 'text', access: { read: ['mine'] } },
        { id: 'fld_mm0002', key: 'amount', type: 'number' },
    ],
    access: {
        default: 'role', roles: { staff: { read: 'all' }, manager: { read: 'all' }, mine: { read: 'all' } },
        rowFilters: { manager: 'record.amount >= 3', mine: 'record.email == viewer.email' },
    },
};
const MODEL = { modelVersion: 2, roles: [{ key: 'staff' }, { key: 'manager' }, { key: 'mine' }, { key: 'viewer' }], tables: [RAW, CONTACTS], connectors: [SOURCE] };
const wh = useWarehouseApp(test, { model: MODEL });
const members = new Map([['u-mine', 'mine'], ['u-manager', 'manager']]);
const users = new Map([['u-mine', { email: 'p2@example.test', groups: [], organizationId: 'org-wh' }], ['u-manager', { email: 'm@example.test', groups: [], organizationId: 'org-wh' }]]);

const restores = [];
const patch = (obj, key, impl) => { const was = obj[key]; obj[key] = impl; restores.push(() => { obj[key] = was; }); };
test.after(() => { for (const r of restores) r(); });

const audits = [];
const deps = () => ({
    ...realViewAsDeps(),
    getModel: async () => MODEL,
    attributes: async (id) => { const u = users.get(id); return u ? { email: u.email, groups: u.groups, orgId: u.organizationId } : null; },
    withAttributes: (viewer, model) => withViewerAttributes(viewer, model, { getUser: async (id) => users.get(id) ?? null }),
    audit: async (event, _target, _user, details) => { audits.push({ event, details }); },
});

test('(setup) a raw table loaded, a model table refreshed from it, the stores on PGlite', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 6)));
    const refreshDeps = {
        getApp: async () => wh.app, getModel: async () => MODEL, transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
    };
    assert.equal((await runRefreshJob({ ...wh.job('9'), kind: 'refresh', tableId: CONTACTS.id }, wh.ctx(), refreshDeps)).status, 'done');
    patch(studioAppDbStore, 'query', (ownerId, appId, sql, params) => wh.transaction({ id: appId, userId: ownerId }, (run) => run(sql, params)));
    patch(studioAppDataStore, 'getMemberRole', async (_appId, userId) => members.get(userId) || null);
});

test('the grid reads every table against every role in the runtime\'s words: all rows, a row rule, none, hidden columns', () => {
    const grid = accessGrid(MODEL);
    assert.deepEqual(grid.roles.map((r) => r.key), ['staff', 'manager', 'mine', 'viewer']);
    const contacts = grid.tables.find((t) => t.tableId === CONTACTS.id);
    assert.equal(contacts.kind, 'model');
    assert.deepEqual(contacts.cells.staff, { reads: 'all', rule: false, ruleText: null, hidden: ['email'] });
    assert.deepEqual(contacts.cells.manager, { reads: 'all', rule: true, ruleText: 'record.amount >= 3', hidden: ['email'] });
    assert.deepEqual(contacts.cells.mine.hidden, [], 'the column it may read');
    assert.equal(contacts.cells.viewer.reads, 'none');
    const raw = grid.tables.find((t) => t.tableId === RAW.id);
    assert.equal(raw.kind, 'raw');
    assert.ok(Object.values(raw.cells).every((c) => c.reads === 'none'), 'loaded data is the owner\'s alone');
});

test('a change saved through the model table\'s own confirmed access path shows in the grid', async () => {
    let saved = null;
    const accessDeps = {
        getModel: async () => MODEL,
        saveModel: async (_app, model) => { saved = model; return { ok: true }; },
        audit: async () => {},
    };
    await setModelAccess(wh.app, CONTACTS.id, { roles: ['staff', 'viewer'], rowFilters: { viewer: 'record.amount < 2' } }, OWNER, accessDeps);
    const grid = accessGrid(saved);
    const contacts = grid.tables.find((t) => t.tableId === CONTACTS.id);
    assert.equal(contacts.cells.viewer.reads, 'all');
    assert.equal(contacts.cells.viewer.ruleText, 'record.amount < 2');
    assert.equal(contacts.cells.manager.reads, 'none', 'a role left out reads nothing any more');
});

const listed = async (role, viewer) => {
    const ctx = { app: wh.app, ownerScope: OWNER, viewerId: viewer.id, model: MODEL, role, viewer };
    return (await dataReadRunner.runRecordList(ctx, CONTACTS, { limit: 500 })).records;
};

test('view as a role: the counts are the rows the read runner gives that role, with its hidden columns', async () => {
    const answer = await viewAs(wh.app, { role: 'manager' }, OWNER, deps());
    const contacts = answer.tables.find((t) => t.tableId === CONTACTS.id);
    const records = await listed('manager', { id: null, role: 'manager', organizationId: null });
    assert.deepEqual([contacts.readable, contacts.rows, contacts.total], [true, records.length, 6]);
    assert.equal(records.length, 3);
    assert.deepEqual(contacts.hidden, ['email']);
    assert.ok(records.every((r) => !('email' in r)));
    const raw = answer.tables.find((t) => t.tableId === RAW.id);
    assert.deepEqual([raw.readable, raw.rows, raw.total], [false, 0, 6]);
});

test('view as a named member: their own role and their own address decide, exactly as their own read', async () => {
    const answer = await viewAs(wh.app, { userId: 'u-mine' }, OWNER, deps());
    assert.deepEqual([answer.role, answer.member], ['mine', true]);
    const contacts = answer.tables.find((t) => t.tableId === CONTACTS.id);
    const viewer = await withViewerAttributes({ id: 'u-mine', role: 'mine', organizationId: 'org-wh' }, MODEL, { getUser: async (id) => users.get(id) });
    const records = await listed('mine', viewer);
    assert.deepEqual([contacts.rows, records.length], [1, 1]);
    assert.equal(contacts.personal, false);
    // The same role without a person: a rule on the person signed in matches nobody, and the answer says so.
    const asRole = (await viewAs(wh.app, { role: 'mine' }, OWNER, deps())).tables.find((t) => t.tableId === CONTACTS.id);
    assert.deepEqual([asRole.rows, asRole.personal], [0, true]);
    const json = JSON.stringify(answer);
    assert.ok(!json.includes('@example.test'), 'counts only: no row value of their view');
});

test('view as refuses a non-member, the owner, an unknown role; the audit names the role, never who', async () => {
    members.set('u-legacy', 'owner');
    await assert.rejects(viewAs(wh.app, { userId: 'u-legacy' }, OWNER, deps()), (e) => e.status === 404 && e.code === 'member_not_found');
    await assert.rejects(viewAs(wh.app, { userId: 'u-stranger' }, OWNER, deps()), (e) => e.status === 404 && e.code === 'member_not_found');
    await assert.rejects(viewAs(wh.app, { userId: OWNER }, OWNER, deps()), (e) => e.status === 400);
    await assert.rejects(viewAs(wh.app, { role: 'owner' }, OWNER, deps()), (e) => e.status === 400 && e.code === 'unknown_role');
    const mine = audits.filter((a) => a.event === 'studio_wh_view_as');
    assert.ok(mine.length >= 2);
    assert.ok(mine.every((a) => !JSON.stringify(a.details).includes('u-mine') && !JSON.stringify(a.details).includes('@')), JSON.stringify(mine));
    assert.deepEqual(Object.keys(mine[0].details).sort(), ['member', 'role', 'tables']);
});

test('view as has its own limiter, stricter than the one of the reads: every call counts each table twice', () => {
    const { studioWarehousePrivacyRouter } = require('../../../routes/studioWarehousePrivacy.mts');
    const limiterOf = (path) => studioWarehousePrivacyRouter.stack.find((l) => l.route?.path === path).route.stack.map((s) => s.handle.limiterName).filter(Boolean);
    assert.deepEqual(limiterOf('/:id/warehouse/privacy/view-as'), ['studio-wh-view-as']);
    assert.deepEqual(limiterOf('/:id/warehouse/privacy'), ['studio-wh-read']);
});

'use strict';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const storage = require('../../../stores/studioAppDbStore');
const { runStep } = require('./read_records_page.mts');
const { canonicalizeAppDefinition } = require('../../canonicalize');
const { emptyDefinition } = require('../../componentSpecs');
const { validateAppDefinition } = require('../../validate');

const app = { id: 'app_1', userId: 'owner', organizationId: 'office' };
const member = { viewerId: 'reader', role: 'member', viewer: { id: 'reader' } };
const table = {
    key: 'checks', id: 'tbl_checks', name: 'Checks',
    access: { default: 'none', roles: { member: { read: 'own', update: 'own' } } },
    fields: [{ key: 'state', id: 'fld_state', type: 'text' }, { key: 'detail', id: 'fld_detail', type: 'text' }],
};
const model = { tables: [table] };
const source = { kind: 'records', tableId: table.id, fields: ['state'], limit: 200, filter: [{ field: 'state', op: 'eq', value: 'ready' }] };
const step = { kind: 'read_records_page', resultVar: 'page', source, cursor: { kind: 'formula', expr: 'vars.after' } };

function sandbox(t, n) {
    const db = new Database(':memory:');
    t.after(() => db.close());
    db.exec('CREATE TABLE checks(id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, created_by TEXT, org_id TEXT, state TEXT, detail TEXT)');
    const add = db.prepare("INSERT INTO checks VALUES (?, '2026-01-01', '2026-01-01', ?, 'office', 'ready', 'omit me')");
    for (let i = n; i > 0; i--) {
        const key = String(i).padStart(4, '0');
        add.run('row_' + key, member.viewerId);
        add.run('row_' + key + 'b', 'colleague');
    }
    const query = t.mock.method(storage, 'query', async (ownerId, appId, sql, params) => {
        assert.equal(ownerId, app.userId);
        assert.equal(appId, app.id);
        return { rows: db.prepare(sql).all(...params) };
    });
    return { db, calls: () => query.mock.callCount() };
}

const read = (after, options = {}) => runStep(app, model, step, { ...member, vars: { after }, ...options });

test('a changing 417-row queue is read in bounded pages under the same row and column rules', async t => {
    const { db, calls } = sandbox(t, 417);
    const done = db.prepare("UPDATE checks SET state = 'done' WHERE id = ?");
    const ids = [];
    let cursor = null;
    for (const size of [200, 200, 17]) {
        const out = await read(cursor);
        assert.equal(out.ok, true, JSON.stringify(out.error));
        const { count, records, nextCursor, hasMore } = out.result;
        assert.equal(count, size);
        assert.equal(records.length, size);
        assert.equal(hasMore, size === 200);
        for (const row of records) {
            assert.deepEqual(Object.keys(row).sort(), ['id', 'state']);
            assert.equal(row.state, 'ready');
            ids.push(row.id);
            done.run(row.id);
        }
        cursor = nextCursor;
    }
    assert.equal(cursor, null);
    assert.deepEqual(ids, Array.from({ length: 417 }, (_, i) => 'row_' + String(i + 1).padStart(4, '0')));
    assert.equal(calls(), 3);
    assert.deepEqual((await read(null)).result, { count: 0, records: [], nextCursor: null, hasMore: false });
});

test('the last full page has no continuation and cursor reuse rechecks access', async t => {
    const { calls } = sandbox(t, 400);
    const first = await read('');
    assert.equal(first.ok, true, first.error);
    const after = first.result.nextCursor;
    assert.ok(after);
    const last = await read(after);
    assert.equal(last.result.count, 200);
    assert.equal(last.result.nextCursor, null);
    for (const cursor of [false, 0, {}, 'bad', after + '!', 'x'.repeat(1025)]) {
        assert.equal((await read(cursor)).code, 'page_cursor');
    }
    assert.equal((await read(after, { viewer: { id: 'other' }, viewerId: 'other' })).code, 'page_cursor');
    assert.equal((await read(after, { role: 'unassigned' })).code, 'page_access');
    assert.equal((await read(null, { role: 'owner' })).code, 'page_access');
    assert.equal((await read(null, { role: 'public' })).code, 'page_access');
    assert.equal((await read(null, { viewer: { id: 'anon:1234' }, viewerId: 'anon:1234' })).code, 'page_access');
    assert.equal((await read(null, { viewer: { id: member.viewerId, role: 'owner' } })).code, 'page_access');
    const ctx = { ...member, vars: { after } };
    assert.equal((await runStep({ ...app, id: 'another' }, model, step, ctx)).code, 'page_cursor');
    assert.equal((await runStep({ ...app, userId: 'another' }, model, step, ctx)).code, 'page_cursor');
    const second = { ...table, id: 'tbl_other', key: 'other' };
    const differentTable = { ...step, source: { ...source, tableId: second.id } };
    assert.equal((await runStep(app, { tables: [second] }, differentTable, ctx)).code, 'page_cursor');
    const changed = { ...step, source: { ...source, filter: [] } };
    assert.equal((await runStep(app, model, changed, ctx)).code, 'page_cursor');
    assert.equal(calls(), 2);
});

test('unsupported sources, unresolved filters and malformed limits never widen the read', async t => {
    const { calls } = sandbox(t, 3);
    for (const cursor of [source, { kind: 'record', tableId: table.id }, { kind: 'formula', expr: '' }, { kind: 'field' }]) {
        assert.equal((await runStep(app, model, { ...step, cursor }, member)).code, 'page_cursor');
    }
    for (const change of [{ kind: 'formula' }, { limit: 0 }, { limit: 201 }, { limit: 1.1 }, { fields: [] }, { sort: [] }, { pick: {} }]) {
        const out = await runStep(app, model, { ...step, source: { ...source, ...change } }, member);
        assert.equal(out.code, 'page_source');
    }
    const filter = [{ field: 'state', op: 'eq', value: { kind: 'formula', expr: 'vars.missing' }, required: true }];
    assert.equal((await runStep(app, model, { ...step, source: { ...source, filter } }, member)).code, 'page_filter');
    assert.equal((await runStep(app, { tables: [] }, step, member)).code, 'page_access');
    assert.equal((await runStep(app, { tables: [{ ...table, layer: 'model' }] }, step, member)).code, 'page_source');
    assert.equal(calls(), 0);
});

test('a restricted column cannot be read or used as a filter, including with a valid cursor', async t => {
    const { calls } = sandbox(t, 201);
    const first = await read(null);
    const secured = { tables: [{ ...table, fields: [table.fields[0], { ...table.fields[1], access: { read: ['admin'] } }] }] };
    const next = await runStep(app, secured, step, { ...member, vars: { after: first.result.nextCursor } });
    assert.equal(next.ok, true, next.error);
    assert.equal(next.result.count, 1);
    assert.equal(next.result.records[0].detail, undefined);
    const probe = { ...step, source: { ...source, filter: [{ field: 'detail', op: 'eq', value: 'omit me' }] } };
    assert.equal((await runStep(app, secured, probe, member)).ok, false);
    assert.equal(calls(), 2);
    const all = { ...source };
    delete all.fields;
    const visible = await runStep(app, secured, { ...step, source: all }, member);
    assert.equal(visible.ok, true, visible.error);
    assert.ok(visible.result.records.every(row => !Object.hasOwn(row, 'detail')));
});

test('a failed SQL read cannot masquerade as an empty final page', async t => {
    t.mock.method(storage, 'query', async () => { throw new Error('confidential SQL detail'); });
    const out = await read(null);
    assert.equal(out.code, 'page_read_failed');
    assert.doesNotMatch(JSON.stringify(out), /confidential/);
});

test('an oversized page reports a failure without leaking partial results', async t => {
    const { db } = sandbox(t, 2);
    db.prepare('UPDATE checks SET detail = ?').run('a'.repeat(530000));
    const out = await runStep(app, model, { ...step, source: { ...source, fields: ['detail'] } }, member);
    assert.equal(out.code, 'page_too_large');
    assert.equal(out.result, undefined);
});

describe('record pages in the background runner', () => {
    const { backgroundRunHarness } = require('../../../testUtils/backgroundRunHarness.testkit');
    const { executeDataStep } = require('../dispatch');
    const { s, startAndSettle } = backgroundRunHarness({ before, after, beforeEach });
    const formula = expr => ({ kind: 'formula', expr });

    test('a while loop can finish the full queue even when each batch changes its own filter', async t => {
        const { db, calls } = sandbox(t, 417);
        const seen = new Set();
        const update = db.prepare("UPDATE checks SET state = 'done' WHERE id = ? AND created_by = ?");
        s.execute = async (target, schema, child, ctx) => {
            if (child.kind === 'read_records_page') return executeDataStep(target, schema, child, ctx);
            assert.equal(child.kind, 'update_record');
            assert.equal(ctx.viewerId, member.viewerId);
            assert.equal(seen.has(ctx.item.id), false);
            seen.add(ctx.item.id);
            assert.equal(update.run(ctx.item.id, ctx.viewerId).changes, 1);
            return { ok: true, result: { id: ctx.item.id } };
        };
        const action = { kind: 'sequence', background: true, steps: [
            { kind: 'set_variable', name: 'more', value: { kind: 'static', value: true } },
            { kind: 'while', expr: 'vars.more', maxIterations: 4, steps: [
                step,
                { kind: 'loop', source: formula('vars.page.records'), itemVar: 'row', steps: [
                    { kind: 'update_record', tableId: table.id, recordId: formula('item.id'), values: { state: { kind: 'static', value: 'done' } } },
                ] },
                { kind: 'set_variable', name: 'after', value: formula('vars.page.nextCursor') },
                { kind: 'set_variable', name: 'more', value: formula('vars.page.hasMore') },
            ] },
        ] };
        const row = await startAndSettle(action, { app, model, viewer: member.viewer, role: member.role });
        assert.equal(row.status, 'success', row.error || row.errorCode);
        assert.equal(seen.size, 417);
        assert.equal(calls(), 3);
    });
});

test('the catalogue marks paged reads as version 10 and refuses custom order', () => {
    const definition = emptyDefinition('Review');
    definition.actions = { act_checks: { kind: 'sequence', steps: [step] } };
    const { def } = canonicalizeAppDefinition(definition);
    assert.equal(def.schemaVersion, 10);
    assert.deepEqual(def.actions.act_checks.steps[0].source, source);
    const invalid = structuredClone(def);
    invalid.actions.act_checks.steps[0].source.sort = [{ field: 'state', dir: 'desc' }];
    assert.ok(validateAppDefinition(invalid, { dataModel: model }).errors.some(e => e.code === 'action.page_source'));
    for (const storage of [{ layer: 'model' }, { layer: 'raw' }, { source: { kind: 'datatable', datatableId: 'dt_x' } }]) {
        for (const ref of [table.key, table.id]) {
            const linked = structuredClone(def);
            linked.actions.act_checks.steps[0].source.tableId = ref;
            const dataModel = { tables: [{ ...table, ...storage }] };
            const problems = validateAppDefinition(linked, { dataModel }).errors;
            assert.ok(problems.some(e => e.code === 'action.page_source'), ref);
        }
    }
    const invalidCursor = structuredClone(def);
    invalidCursor.actions.act_checks.steps[0].cursor = source;
    assert.ok(validateAppDefinition(invalidCursor, { dataModel: model }).errors.some(e => e.code === 'action.page_cursor'));
});

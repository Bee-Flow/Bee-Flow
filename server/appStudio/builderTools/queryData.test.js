/**
 * app_query_data: argument rules, paging, dataset behaviour, error mapping.
 * The DB edges are patched on the real store modules (restored afterwards);
 * the query compiler, access filter and read runner run for real.
 *
 * Run: node --test appStudio/builderTools/queryData.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { canonicalizeDataModel } = require('../dataModel');
const { applyQueryData } = require('./dataTools');
const studioAppStore = require('../../stores/studioAppStore');
const studioAppDbStore = require('../../stores/studioAppDbStore');
const studioAppDataStore = require('../../stores/studioAppDataStore');
const datasetCache = require('../datasetCache');
const dataReadRunner = require('../dataReadRunner');

const USER = 'user-1';
const APP = { id: 'app1', userId: USER };

const model = canonicalizeDataModel({
    tables: [{
        id: 'tbl_task01', key: 'tasks', name: 'Tasks', access: { default: 'owner' },
        fields: [{ id: 'fld_ti01', key: 'title', type: 'text' }, { id: 'fld_st01', key: 'status', type: 'select', options: ['todo', 'done'] }],
    }],
}).model;
const wrap = () => ({ appId: APP.id, userId: USER, dataModel: model, datasetIds: [{ id: 'ds_1' }] });

const row = (n) => ({ id: `rec_${n}`, title: `t${n}`, status: 'todo', created_by: USER, org_id: 'org-x', created_at: `2026-01-0${n}T00:00:00Z` });

/** Patch an object's methods for one test, restoring them afterwards. */
async function withPatches(patches, fn) {
    const saved = patches.map(([obj, key]) => [obj, key, obj[key]]);
    for (const [obj, key, impl] of patches) obj[key] = impl;
    try { return await fn(); } finally { for (const [obj, key, orig] of saved) obj[key] = orig; }
}

function dbReturning(rows, capture) {
    return [
        [studioAppStore, 'getStudioApp', async () => APP],
        [studioAppDbStore, 'query', async (owner, appId, sql, params) => { if (capture) capture.push({ owner, appId, sql, params }); return { rows: rows.map((r) => ({ ...r })) }; }],
    ];
}

test('neither id, or both ids, is a clear error', async () => {
    await withPatches(dbReturning([]), async () => {
        const none = await applyQueryData(wrap(), {});
        assert.match(none.error, /tableId.*datasetId/);
        assert.ok(!/undefined/.test(none.error));
        const both = await applyQueryData(wrap(), { tableId: 'tbl_task01', datasetId: 'ds_1' });
        assert.match(both.error, /not both/);
    });
});

test('limit: invalid values are refused, an over-cap value is clamped and says so', async () => {
    await withPatches(dbReturning([row(1)]), async () => {
        for (const limit of [0, -3, 1.5, 'x']) {
            const r = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit });
            assert.match(r.error, /limit/, `limit ${limit}`);
        }
        const big = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 500 });
        assert.strictEqual(big.limitClamped, true);
        assert.strictEqual(big.limit, 200);
        assert.strictEqual(big.requestedLimit, 500);
        const edge = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 200 });
        assert.ok(!edge.limitClamped, 'exactly the cap is not clamped');
        assert.strictEqual(edge.requestedLimit, undefined);
    });
});

test('sort.dir other than asc/desc is refused; a valid sort reaches the SQL', async () => {
    const calls = [];
    await withPatches(dbReturning([row(1)], calls), async () => {
        const bad = await applyQueryData(wrap(), { tableId: 'tbl_task01', sort: { field: 'title', dir: 'sideways' } });
        assert.match(bad.error, /dir/);
        const ok = await applyQueryData(wrap(), { tableId: 'tbl_task01', sort: { field: 'title', dir: 'asc' } });
        assert.ok(!ok.error, JSON.stringify(ok));
        assert.match(calls.pop().sql, /ORDER BY[^;]*"title" ASC/i);
    });
});

test('a table page reports more + nextCursor, scoped to the owner and app, without internal ids', async () => {
    const calls = [];
    // limit 2 → the compiler asks for 3 rows; a 3rd row means another page
    await withPatches(dbReturning([row(1), row(2), row(3)], calls), async () => {
        const r = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 2 });
        assert.strictEqual(r.rowCount, 2);
        assert.strictEqual(r.more, true);
        assert.ok(typeof r.nextCursor === 'string' && r.nextCursor);
        assert.ok(!('created_by' in r.rows[0]) && !('org_id' in r.rows[0]), JSON.stringify(r.rows[0]));
        assert.strictEqual(calls[0].owner, USER);
        assert.strictEqual(calls[0].appId, APP.id);
        const next = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 2, cursor: r.nextCursor });
        assert.ok(!next.error, JSON.stringify(next));
        assert.ok(calls[1].params.length > calls[0].params.length, 'the cursor reached the query');
    });
});

test('a dataset page: rowCount is the page, totalRows the whole, sort/filter refused, paging works', async () => {
    const all = [1, 2, 3, 4, 5].map((n) => ({ status: `s${n}`, n }));
    const patches = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [studioAppDataStore, 'getDataset', async () => ({ id: 'ds_1', tableId: 'tbl_task01', descriptor: {} })],
        [datasetCache, 'runDataset', async () => ({ rows: all })],
    ];
    await withPatches(patches, async () => {
        const p1 = await applyQueryData(wrap(), { datasetId: 'ds_1', limit: 2 });
        assert.strictEqual(p1.rowCount, 2);
        assert.strictEqual(p1.totalRows, 5);
        assert.strictEqual(p1.more, true);
        const p2 = await applyQueryData(wrap(), { datasetId: 'ds_1', limit: 2, cursor: p1.nextCursor });
        assert.deepStrictEqual(p2.rows.map((r) => r.n), [3, 4]);
        const last = await applyQueryData(wrap(), { datasetId: 'ds_1', limit: 2, cursor: p2.nextCursor });
        assert.deepStrictEqual(last.rows.map((r) => r.n), [5]);
        assert.strictEqual(last.more, undefined);
        const refused = await applyQueryData(wrap(), { datasetId: 'ds_1', sort: { field: 'n', dir: 'asc' } });
        assert.match(refused.error, /filter and sort/);
    });
});

test('a database error is generic to the client; a compile error keeps the filter hint', async () => {
    const failing = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [studioAppDbStore, 'query', async () => { throw new Error('relation "synthetic_secret_rel" does not exist'); }],
    ];
    await withPatches(failing, async () => {
        const r = await applyQueryData(wrap(), { tableId: 'tbl_task01' });
        assert.ok(!JSON.stringify(r).includes('synthetic_secret_rel'), JSON.stringify(r));
        assert.strictEqual(r._fixHint, undefined, 'no filter-ops hint for a non-filter failure');
    });
    await withPatches(dbReturning([]), async () => {
        const r = await applyQueryData(wrap(), { tableId: 'tbl_task01', filter: [{ field: 'ghost', op: 'eq', value: 1 }] });
        assert.match(r.error, /unknown field: ghost/);
        assert.ok(r._fixHint);
    });
});

test('a read that times out answers query_timeout with its fields and a fix, on either engine, and runs once', async () => {
    const { StatementTimeoutError } = require('../../stores/lib/sqliteStatementRunner');
    const { mapPgError } = require('../../stores/lib/pgAppEngineHelpers');
    const errors = [
        new StatementTimeoutError('app statement exceeded the 5000 ms limit and was stopped'),
        mapPgError(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })),
    ];
    for (const err of errors) {
        let calls = 0;
        const failing = [
            [studioAppStore, 'getStudioApp', async () => APP],
            [studioAppDbStore, 'query', async () => { calls += 1; throw err; }],
        ];
        await withPatches(failing, async () => {
            const r = await applyQueryData(wrap(), {
                tableId: 'tbl_task01',
                filter: [{ field: 'title', op: 'contains', value: 'needle-value' }],
                search: { value: 'other-value', fields: ['status'] },
                sort: { field: 'status', dir: 'asc' },
            });
            assert.strictEqual(r.code, 'query_timeout', JSON.stringify(r));
            assert.deepStrictEqual(r.fields, ['title', 'status']);
            assert.match(r._fixHint, /search/);
            assert.ok(!JSON.stringify(r).includes('needle-value'));
            assert.strictEqual(calls, 1);
        });
    }
});

test('rows are an allow-list of the declared fields, and the read runs in the app owner\'s scope', async () => {
    const calls = [];
    const extra = { ...row(1), secret_col: 'x', created_by: 'someone-else' };
    await withPatches(dbReturning([extra], calls), async () => {
        const r = await applyQueryData({ ...wrap(), userId: 'editor-2' }, { tableId: 'tbl_task01' });
        assert.deepStrictEqual(Object.keys(r.rows[0]).sort(), ['created_at', 'id', 'status', 'title']);
        assert.strictEqual(calls[0].owner, USER, 'the app owner, not the editor, scopes the database');
    });
});

test('a linked table goes through the shared runner and keeps linked:true', async () => {
    const linkedModel = { ...model, tables: [{ ...model.tables[0], source: { kind: 'datatable', datatableId: 'dt_synthetic1', mode: 'read' } }] };
    const seen = [];
    const patches = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [dataReadRunner, 'runRecordList', async (ctx, table, o) => { seen.push({ ctx, o }); return { records: [row(1)], nextCursor: 'abc' }; }],
    ];
    await withPatches(patches, async () => {
        const r = await applyQueryData({ ...wrap(), dataModel: linkedModel }, { tableId: 'tbl_task01', limit: 1 });
        assert.strictEqual(r.linked, true);
        assert.strictEqual(r.more, true);
        assert.strictEqual(r.nextCursor, 'abc');
        assert.strictEqual(seen[0].ctx.ownerScope, USER);
        assert.strictEqual(seen[0].o.limit, 1);
    });
});

test('total:true adds totalRows from a count with the read\'s WHERE; without it there is no count and no key', async () => {
    const calls = [];
    const patches = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [studioAppDbStore, 'query', async (owner, appId, sql, params) => {
            calls.push({ sql, params });
            return { rows: sql.includes('COUNT(') ? [{ total: '7' }] : [row(1), row(2), row(3)] };
        }],
    ];
    await withPatches(patches, async () => {
        const plain = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 2 });
        assert.ok(!('totalRows' in plain));
        assert.ok(!calls.some((c) => c.sql.includes('COUNT(')));
        const filter = [{ field: 'status', op: 'eq', value: 'todo' }];
        const counted = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 2, total: true, filter });
        assert.strictEqual(counted.totalRows, 7, 'a Postgres bigint string reads as a number');
        assert.strictEqual(counted.rowCount, 2);
        const count = calls.find((c) => c.sql.includes('COUNT('));
        assert.match(count.sql, /"status" = \?/);
        assert.ok(!/LIMIT/.test(count.sql), 'the count is not paged');
        const bad = await applyQueryData(wrap(), { tableId: 'tbl_task01', total: 'yes' });
        assert.match(bad.error, /total/);
    });
});

test('orderBy sorts on several columns, a filter tree compiles, and the next page follows the orderBy cursor', async () => {
    const calls = [];
    await withPatches(dbReturning([row(1), row(2), row(3)], calls), async () => {
        const out = await applyQueryData(wrap(), {
            tableId: 'tbl_task01', limit: 2,
            orderBy: [{ field: 'status', dir: 'asc' }, { field: 'title', dir: 'desc' }],
            filter: [{ any: [{ all: [{ field: 'status', op: 'eq', value: 'todo' }, { not: { field: 'title', op: 'eq', value: 'x' } }] }] }],
        });
        assert.equal(out.error, undefined);
        assert.match(calls[0].sql, /AND \("status" = \? AND NOT COALESCE\(\("title" = \?\), 0\)\) ORDER BY \("status" IS NULL\), "status" ASC, \("title" IS NULL\), "title" DESC, "id" DESC LIMIT \?$/);
        assert.equal(out.more, true);
        const next = await applyQueryData(wrap(), { tableId: 'tbl_task01', limit: 2, orderBy: [{ field: 'status', dir: 'asc' }, { field: 'title', dir: 'desc' }], cursor: out.nextCursor });
        assert.equal(next.error, undefined);
        assert.match(calls[1].sql, /\("status" = \? AND "title" = \? AND "id" < \?\)\) ORDER BY/);
        assert.deepEqual(calls[1].params.slice(-4, -1), ['todo', 't2', 'rec_2']);
    });
});

test('orderBy next to sort, or on a dataset, is refused with a hint', async () => {
    await withPatches(dbReturning([]), async () => {
        const both = await applyQueryData(wrap(), { tableId: 'tbl_task01', sort: { field: 'title', dir: 'asc' }, orderBy: [{ field: 'status' }] });
        assert.match(both.error, /orderBy must be a list/);
        const ds = await applyQueryData(wrap(), { datasetId: 'ds_1', orderBy: [{ field: 'status' }] });
        assert.match(ds.error, /apply to raw table rows/);
        const many = await applyQueryData(wrap(), { tableId: 'tbl_task01', orderBy: [{ field: 'status' }, { field: 'title' }, { field: 'id' }, { field: 'created_at' }] });
        assert.match(many.error, /orderBy takes at most 3 columns/);
    });
});

test('expand and fields read through a relation: the related row lands on the page, the column list narrows it', async () => {
    const related = canonicalizeDataModel({
        tables: [
            { id: 'tbl_task01', key: 'tasks', name: 'Tasks', access: { default: 'owner' }, fields: [{ id: 'fld_ti01', key: 'title', type: 'text' }, { id: 'fld_pr01', key: 'project', type: 'relation', relation: { table: 'tbl_proj01', displayField: 'name' } }] },
            { id: 'tbl_proj01', key: 'projects', name: 'Projects', access: { default: 'owner' }, fields: [{ id: 'fld_na01', key: 'name', type: 'text' }] },
        ],
    }).model;
    const calls = [];
    const patches = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [studioAppDbStore, 'query', async (owner, appId, sql, params) => {
            calls.push({ sql, params });
            return { rows: sql.startsWith('SELECT "id" AS "id"') ? [{ id: 'rec_p1', name: 'Apollo' }] : [{ id: 'rec_1', title: 't1', project: 'rec_p1', created_at: '2026-01-01T00:00:00Z' }, { id: 'rec_2', title: 't2', project: 'rec_gone', created_at: '2026-01-02T00:00:00Z' }] };
        }],
    ];
    await withPatches(patches, async () => {
        const r = await applyQueryData({ ...wrap(), dataModel: related }, { tableId: 'tbl_task01', expand: [{ field: 'project' }], fields: ['title'], filter: [{ field: 'project.name', op: 'contains', value: 'Apo' }] });
        assert.deepStrictEqual(r.rows, [
            { id: 'rec_1', title: 't1', project_record: { id: 'rec_p1', name: 'Apollo', _label: 'Apollo' } },
            { id: 'rec_2', title: 't2', project_record: null },
        ]);
        assert.match(calls[0].sql, /^SELECT "id", "title", "created_at", "project" FROM "tasks" WHERE .* AND "project" IN \(SELECT "id" FROM "projects" WHERE /);
        assert.deepStrictEqual(calls[1].params.slice(-2), ['rec_p1', 'rec_gone']);
        const bad = await applyQueryData({ ...wrap(), dataModel: related }, { tableId: 'tbl_task01', expand: [{ field: 'title' }] });
        assert.match(bad.error, /expand needs a relation field/);
        assert.match((await applyQueryData({ ...wrap(), dataModel: related }, { tableId: 'tbl_task01', expand: [] })).error, /expand must be a non-empty list/);
        assert.match((await applyQueryData({ ...wrap(), dataModel: related }, { datasetId: 'ds_1', fields: ['title'] })).error, /apply to raw table rows/);
    });
});

test('a builder\'s turn reads a linked table and a dataset as the builder (their own grade), in the owner\'s app', async () => {
    const linkedModel = { ...model, tables: [{ ...model.tables[0], source: { kind: 'datatable', datatableId: 'dt_synthetic1', mode: 'read' } }] };
    const builderWrap = { ...wrap(), dataModel: linkedModel, buildRole: 'builder', actorId: 'user-builder' };
    const seen = [];
    const patches = [
        [studioAppStore, 'getStudioApp', async () => APP],
        [dataReadRunner, 'runRecordList', async (ctx) => { seen.push(ctx); return { records: [row(1)] }; }],
        [studioAppDataStore, 'getDataset', async () => ({ id: 'ds_1', tableId: 'tbl_task01', descriptor: {} })],
        [datasetCache, 'runDataset', async (_app, _model, _ds, viewer) => { seen.push({ viewer }); return { rows: [] }; }],
    ];
    await withPatches(patches, async () => {
        await applyQueryData(builderWrap, { tableId: 'tbl_task01', limit: 1 });
        await applyQueryData(builderWrap, { datasetId: 'ds_1' });
    });
    assert.deepStrictEqual([seen[0].ownerScope, seen[0].viewerId, seen[0].viewer.id], [USER, 'user-builder', 'user-builder']);
    assert.strictEqual(seen[1].viewer.id, 'user-builder');
});

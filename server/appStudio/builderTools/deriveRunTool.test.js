'use strict';

/**
 * app_run_derive: the builder and the Studio MCP look at what a table's derive rules would do to
 * the rows it holds, try rules that are not saved yet, start the run and read its progress. The
 * store and the backfill are the injected seams; the rule check is the real one.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderTools/deriveRunTool.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { applyRunDerive, TOOL_SAMPLE, TOOL_MAX_SAMPLE } = require('./deriveRunTool.mts');
const { HttpError } = require('../../core/http/errors.js');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1' };
const RULE = { id: 'dr_width01', kind: 'regex', from: 'description', target: 'width', patterns: ['(\\d+) ?mm'] };
const PARTS = { id: 'tbl_part01', key: 'parts', name: 'Parts', derive: [RULE], fields: [
    { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
    { id: 'fld_w', key: 'width', name: 'Width', type: 'number' },
] };
const PLAIN = { id: 'tbl_plain1', key: 'plain', name: 'Plain', fields: [{ id: 'fld_t', key: 'title', name: 'Title', type: 'text' }, { id: 'fld_n', key: 'n', name: 'N', type: 'number' }] };

function draft(userId = OWNER) {
    return { appId: app.id, userId, dataModel: { modelVersion: 1, tables: [PARTS, PLAIN], roles: [], connectors: [] }, dataModelVersion: 3 };
}

const DRY = { dryRun: true, rows: 40, wouldChange: 12, sample: [{ id: 'r1', before: { width: null }, after: { width: 600 } }], errors: 1, total: 40 };

function deps(over = {}) {
    const log = { dryRuns: [], starts: [], statuses: [] };
    return {
        log,
        getApp: async (id) => (id === app.id ? app : null),
        canWrite: () => true,
        dryRun: async (ctx, opts) => { log.dryRuns.push({ ctx, opts }); return DRY; },
        start: async (ctx) => { log.starts.push(ctx); return { jobId: 'job-1', status: 'running' }; },
        status: async (ctx) => { log.statuses.push(ctx); return { jobId: 'job-1', status: 'running', rows: 40, done: 10, changed: 4, errors: 0, startedAt: '2026-12-08T10:00:00Z', endedAt: null }; },
        ...over,
    };
}

test('without dryRun it is a dry run of the saved rules: nothing starts, the counts and a small sample come back', async () => {
    const d = deps();
    const r = await applyRunDerive(draft(), { tableId: PARTS.id }, d);
    assert.deepEqual([r.ok, r.dryRun, r.rows, r.wouldChange, r.errors, r.total], [true, true, 40, 12, 1, 40]);
    assert.deepEqual(r.sample, DRY.sample);
    assert.match(r.note, /^Nothing was written\./);
    assert.match(r.note, /dryRun: false/);
    assert.equal(d.log.starts.length, 0);
    assert.deepEqual(d.log.dryRuns[0].opts, { sample: TOOL_SAMPLE });
    assert.deepEqual([d.log.dryRuns[0].ctx.app.id, d.log.dryRuns[0].ctx.table.id, d.log.dryRuns[0].ctx.model.tables.length], ['app-1', PARTS.id, 2]);
});

test('sample is clamped to what a tool answer may carry', async () => {
    const d = deps();
    await applyRunDerive(draft(), { tableId: PARTS.id, sample: 5000 }, d);
    await applyRunDerive(draft(), { tableId: PARTS.id, sample: 0 }, d);
    await applyRunDerive(draft(), { tableId: PARTS.id, sample: 'many' }, d);
    assert.deepEqual(d.log.dryRuns.map((x) => x.opts.sample), [TOOL_MAX_SAMPLE, 0, TOOL_SAMPLE]);
});

test('a dry run that stopped at its limit says how many rows it looked at', async () => {
    const r = await applyRunDerive(draft(), { tableId: PARTS.id }, deps({ dryRun: async () => ({ ...DRY, rows: 40, total: 900 }) }));
    assert.match(r.note, /looked at the first 40 of 900 rows/);
});

test('rules given: they are checked like a save, then tried instead of the saved ones; the table needs none of its own', async () => {
    const d = deps();
    const unsaved = [{ id: 'dr_num00001', kind: 'regex', from: 'title', target: 'n', patterns: ['(\\d+)'] }];
    const r = await applyRunDerive(draft(), { tableId: PLAIN.id, rules: unsaved }, d);
    assert.equal(r.ok, true);
    assert.deepEqual(d.log.dryRuns[0].opts, { sample: TOOL_SAMPLE, rules: unsaved });
    assert.match(r.note, /These rules are not saved/);

    const bad = await applyRunDerive(draft(), { tableId: PLAIN.id, rules: [{ id: 'dr_num00001', kind: 'regex', from: 'title', target: 'nope', patterns: ['('] }] }, d);
    assert.equal(bad.error, 'These rules cannot run.');
    assert.ok(Array.isArray(bad.errors) && bad.errors.length >= 1);
    assert.match(bad._fixHint, /app_inspect_catalog/);
    assert.equal(d.log.dryRuns.length, 1, 'refused rules never reach the rows');
    for (const rules of ['x', {}, []]) {
        assert.match((await applyRunDerive(draft(), { tableId: PLAIN.id, rules }, d)).error, /^rules is a non-empty list of derive rules/);
    }
});

test('rules for a details table go with their destination, checked as a details set', async () => {
    const link = { id: 'fld_plnk01', key: 'plain', name: 'Plain', type: 'relation', unique: true, relation: { table: PLAIN.id, onDelete: 'cascade' } };
    const SPECS = { id: 'tbl_spec01', key: 'specs', name: 'Specs', fields: [link, { id: 'fld_size1', key: 'size', name: 'Size', type: 'number' }] };
    const withDetails = () => ({ ...draft(), dataModel: { ...draft().dataModel, tables: [PARTS, PLAIN, SPECS] } });
    const d = deps();
    const rules = [{ id: 'dr_size0001', kind: 'regex', from: 'title', target: 'size', patterns: ['(\\d+)CM'] }];
    const destination = { kind: 'details', table: SPECS.id, link: link.id };
    const r = await applyRunDerive(withDetails(), { tableId: PLAIN.id, rules, destination }, d);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(d.log.dryRuns[0].opts, { sample: TOOL_SAMPLE, rules, destination });

    const wrongTarget = await applyRunDerive(withDetails(), { tableId: PLAIN.id, rules: [{ ...rules[0], target: 'nope' }], destination }, d);
    assert.equal(wrongTarget.error, 'These rules cannot run.');
    const badShape = await applyRunDerive(withDetails(), { tableId: PLAIN.id, rules, destination: { kind: 'details', table: SPECS.id } }, d);
    assert.match(badShape.error, /^destination is/);
    assert.equal(d.log.dryRuns.length, 1);
});

test('a real run takes the saved rules only, starts the job and answers at once', async () => {
    const d = deps();
    const r = await applyRunDerive(draft(), { tableId: PARTS.id, dryRun: false }, d);
    assert.deepEqual([r.ok, r.jobId, r.status], [true, 'job-1', 'running']);
    assert.match(r.note, /status: true/);
    assert.equal(d.log.starts.length, 1);
    assert.equal(d.log.dryRuns.length, 0);

    const withRules = await applyRunDerive(draft(), { tableId: PARTS.id, dryRun: false, rules: [RULE] }, d);
    assert.match(withRules.error, /^A real run uses the rules saved on the table/);
    assert.match(withRules._fixHint, /app_upsert_table/);
    assert.equal(d.log.starts.length, 1);
});

test('a table without rules is refused with where to put them', async () => {
    const d = deps();
    for (const args of [{ tableId: PLAIN.id }, { tableId: PLAIN.id, dryRun: false }]) {
        const r = await applyRunDerive(draft(), args, d);
        assert.equal(r.error, 'Table "plain" has no derive rules.');
        assert.match(r._fixHint, /app_upsert_table \{ tableId, fields, derive: \[…\] \}/);
    }
    assert.deepEqual([d.log.dryRuns.length, d.log.starts.length], [0, 0]);
});

test('a run that is already going on is a refusal that points at status', async () => {
    const busy = deps({ start: async () => { throw new HttpError(409, 'derive_busy', 'The rules are already running over this table. Wait until that run is done.'); } });
    const r = await applyRunDerive(draft(), { tableId: PARTS.id, dryRun: false }, busy);
    assert.equal(r.error, 'The rules are already running over this table. Wait until that run is done.');
    assert.equal(r.code, 'derive_busy');
    assert.match(r._fixHint, /status: true/);
});

test('a failure that is not meant for a client keeps its text to itself', async () => {
    const broken = deps({ dryRun: async () => { throw new Error('relation "t_secret" does not exist'); } });
    const r = await applyRunDerive(draft(), { tableId: PARTS.id }, broken);
    assert.equal(r.error, 'The rules could not run over this table.');
    assert.doesNotMatch(JSON.stringify(r), /t_secret/);
});

test('status: true reads the newest run and starts nothing', async () => {
    const d = deps();
    const r = await applyRunDerive(draft(), { tableId: PARTS.id, status: true, dryRun: false }, d);
    assert.deepEqual([r.ok, r.job.status, r.job.done, r.job.rows], [true, 'running', 10, 40]);
    assert.deepEqual([d.log.starts.length, d.log.dryRuns.length], [0, 0]);
    const none = await applyRunDerive(draft(), { tableId: PARTS.id, status: true }, deps({ status: async () => null }));
    assert.deepEqual([none.ok, none.job], [true, null]);
    assert.match(none.note, /No run yet/);
});

test('the table must be one of the app; an app that is not saved has none', async () => {
    const d = deps();
    const unknown = await applyRunDerive(draft(), { tableId: 'tbl_nope' }, d);
    assert.equal(unknown.error, 'Unknown tableId "tbl_nope".');
    assert.match(unknown._fixHint, /tbl_part01 \(parts\)/);
    assert.match((await applyRunDerive(draft(), {}, d)).error, /^tableId is required/);
    assert.equal((await applyRunDerive({ userId: OWNER }, { tableId: PARTS.id }, d)).error, 'The app is not saved yet.');
});

test('owner only: another editor is refused before anything is read, and so is someone who lost access', async () => {
    const d = deps();
    for (const args of [{ tableId: PARTS.id }, { tableId: PARTS.id, dryRun: false }, { tableId: PARTS.id, status: true }]) {
        const r = await applyRunDerive(draft('editor-2'), args, d);
        assert.match(r.error, /only the owner can use it\.$/);
    }
    assert.deepEqual([d.log.dryRuns.length, d.log.starts.length, d.log.statuses.length], [0, 0, 0]);
    const lost = await applyRunDerive(draft(), { tableId: PARTS.id }, deps({ canWrite: () => false }));
    assert.equal(lost.error, 'This app could not be read for you any more.');
    const gone = await applyRunDerive(draft(), { tableId: PARTS.id }, deps({ getApp: async () => null }));
    assert.equal(gone.error, 'This app could not be read for you any more.');
});

test('the registry file: a write over MCP, off the small menu, with its verb', () => {
    const tool = require('./tools/app_run_derive.js');
    assert.deepEqual([tool.name, tool.since, tool.mutating, tool.dataModel, tool.core, tool.mcp], ['app_run_derive', 3, true, true, false, true]);
    assert.deepEqual(tool.schema.required, ['tableId']);
    assert.deepEqual(Object.keys(tool.schema.properties).sort(), ['destination', 'dryRun', 'rules', 'sample', 'status', 'tableId']);
    assert.equal(tool.verb.key, 'studio_derive_tool.act_run_derive');
    assert.match(tool.description, /Only the app owner/);
});

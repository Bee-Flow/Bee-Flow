'use strict';

/**
 * The export of a visual (routes/studio/appDataExportView.mts): the file holds what the screen's own
 * read answers, never more; it is refused when the switch is off, for the role public, for a visual
 * its author did not make exportable and over the caps; text that a spreadsheet would run starts with
 * an apostrophe; and every export is one audit line without a value.
 *
 * Run: cd server && NODE_ENV=test STUDIO_APP_ENGINE=sqlite node --require ./testUtils/registerFeatures.js --test routes/studio/appDataExportView.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const context = require('./appDataContext');
const dataReadRunner = require('../../appStudio/dataReadRunner');
const userStore = require('../../stores/userStore');
const { exportView } = require('./appDataExportView.mts');
const { withSwitch, withEnv } = require('../../testUtils/reportSwitch.testkit');

const SOURCE = { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }] };
const DEFINITION = {
    screens: [{
        id: 'scr', sections: [{
            id: 'sec', children: [
                { id: 'grid', type: 'data_grid', props: { exportable: true, source: SOURCE } },
                { id: 'plain', type: 'data_grid', props: { source: SOURCE } },
                { id: 'managers', type: 'data_grid', visibleToRoles: ['manager'], props: { exportable: true, source: SOURCE } },
                { id: 'chart', type: 'chart', props: { exportable: true, source: { ...SOURCE, filters: [{ path: 'status', op: 'eq', value: { kind: 'formula', expr: 'vars.status' } }] } } },
                { id: 'matrix', type: 'pivot', props: { exportable: true, matrixMeasures: ['revenue'], matrixRows: [{ path: 'region' }], matrixColumns: [] } },
            ],
        }],
    }],
};
const APP = { id: 'app-1', name: 'Sales report', userId: 'owner-1', organizationId: 'org-1', publishedDefinition: DEFINITION, definition: DEFINITION };

let role = 'member';
let ran = [];
let answer = { columns: [{ key: 'region', kind: 'by', name: 'Region' }, { key: 'revenue', kind: 'measure', name: 'Revenue', format: { style: 'currency', currency: 'EUR' } }], rows: [{ region: '=HYPERLINK("x")', revenue: -1234.5 }, { region: 'north', revenue: 99 }] };
const audits = [];

context.resolveDataContext = async (_req, _res, opts = {}) => ({ role, app: APP, model: {}, ownerScope: 'o', viewer: {}, viewerId: 'u-1', asApp: opts.asApp });
dataReadRunner.runBatch = async (ctx, reads) => { ran.push({ role: ctx.role, read: reads[0] }); return reads.map((r) => ({ id: r.id, ok: true, data: answer })); };
userStore.logAccessAudit = async (...args) => { audits.push(args); };

const call = async (body, over = {}) => {
    const sent = {};
    const res = { locals: {}, setHeader: (k, v) => { sent[k] = v; }, end: (b) => { sent.body = b; }, status() { return this; }, json() {} };
    await exportView({ body: { read: { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }] }, nodeId: 'grid', format: 'csv', locale: 'nl-NL', ...body }, params: { id: 'app-1' }, session: { user: { id: 'u-1' } }, ...over }, res);
    return sent;
};

test('with the switch off (the state at the release) no file leaves and nothing is read', () => withSwitch(false, async () => {
    ran = [];
    await assert.rejects(call({}), (err) => err.status === 403 && err.code === 'report_delivery_off');
    assert.equal(ran.length, 0);
}));

test('the role public never exports', () => withSwitch(true, async () => {
    role = 'public';
    await assert.rejects(call({}), (err) => err.status === 403 && err.code === 'export_not_public');
    role = 'member';
}));

test('a visual the author did not make exportable, or that the role does not see, offers no export', () => withSwitch(true, async () => {
    role = 'member';
    await assert.rejects(call({ nodeId: 'plain' }), (err) => err.code === 'export_not_offered');
    await assert.rejects(call({ nodeId: 'managers' }), (err) => err.code === 'export_not_offered');
    await assert.rejects(call({ nodeId: 'ghost' }), (err) => err.code === 'export_not_offered');
    role = 'manager';
    assert.ok((await call({ nodeId: 'managers' })).body);
    role = 'member';
}));

test('the file is the screen\'s own read as this person: same runner, their role, numbers in their language', () => withSwitch(true, async () => {
    ran = [];
    role = 'member';
    const file = await call({});
    assert.deepEqual(ran.map((r) => r.role), ['member'], 'read under the role of the person who asks, never the owner');
    assert.equal(ran[0].read.id, 'export');
    const text = file.body.toString('utf8');
    assert.ok(text.startsWith('﻿'), 'UTF-8 with a byte order mark');
    const lines = text.slice(1).split('\r\n');
    assert.equal(lines[0], '"Region";"Revenue"', 'a decimal comma writes a semicolon between fields');
    assert.match(lines[2], /^"north";"€\s?99"$/);
    assert.match(file['Content-Disposition'], /^attachment; filename="Sales-report\.csv"$/);
    assert.equal(file['Cache-Control'], 'no-store');
}));

test('text a spreadsheet would run as a formula is written as text, in both formats', () => withSwitch(true, async () => {
    const csv = (await call({})).body.toString('utf8').split('\r\n');
    assert.equal(csv[1].split(';')[0], '"\'=HYPERLINK(""x"")"');
    const { guardFormula } = require('../../appStudio/reports/exportTable.mts');
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) assert.ok(guardFormula(bad).startsWith("'"), JSON.stringify(bad));
    assert.equal(guardFormula('plain'), 'plain');
    const xlsx = await call({ format: 'xlsx' });
    assert.match(xlsx['Content-Type'], /spreadsheetml/);
    const ExcelJS = require('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.body);
    const sheet = book.worksheets[0];
    assert.equal(sheet.getCell('A2').value, '\'=HYPERLINK("x")');
    assert.equal(sheet.getCell('B2').value, -1234.5, 'a number stays a number');
}));

test('an export over the caps is refused with a sentence, never cut', () => withSwitch(true, async () => {
    await withEnv({ STUDIO_REPORT_EXPORT_MAX_ROWS: '1' }, () => assert.rejects(call({}), (err) => err.status === 413 && /2 rows, more than the 1/.test(err.message) && /STUDIO_REPORT_EXPORT_MAX_ROWS/.test(err.message)));
    await withEnv({ STUDIO_REPORT_EXPORT_MAX_BYTES: '20' }, () => assert.rejects(call({}), (err) => err.status === 413 && /STUDIO_REPORT_EXPORT_MAX_BYTES/.test(err.message)));
}));

test('an export is one audit line: who, which visual, the format and the number of rows, no value', () => withSwitch(true, async () => {
    audits.length = 0;
    await call({});
    assert.equal(audits.length, 1);
    const [action, targetType, targetId, who, , details] = audits[0];
    assert.deepEqual([action, targetType, targetId, who], ['studio_app_report_exported', 'studio_app', 'app-1', 'u-1']);
    assert.deepEqual({ nodeId: details.nodeId, format: details.format, rows: details.rows, kind: details.kind }, { nodeId: 'grid', format: 'csv', rows: 2, kind: 'measures' });
    assert.ok(!JSON.stringify(audits[0]).includes('north'), 'no value of the report');
}));

test('a read of a kind a file cannot hold is refused', () => withSwitch(true, async () => {
    await assert.rejects(call({ read: { kind: 'records', tableId: 't' } }), (err) => err.code === 'export_kind');
}));

test('the read is the visual\'s own: other measures, another split, filters it does not have, or a read of another kind are refused before anything is read', () => withSwitch(true, async () => {
    role = 'member';
    ran = [];
    const refused = (read, nodeId = 'grid') => assert.rejects(call({ nodeId, read }), (err) => err.status === 403 && err.code === 'export_read_not_own');
    await refused({ kind: 'measures', measures: ['revenue', 'margin'], by: [{ path: 'region' }] });
    await refused({ kind: 'measures', measures: ['revenue'], by: [{ path: 'customer' }] });
    await refused({ kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }], filters: [{ path: 'region', op: 'neq', value: 'x' }] });
    await refused({ kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }], limit: 100000 });
    await refused({ kind: 'measureRows', measure: 'revenue' }, 'grid');
    await refused({ kind: 'measureMatrix', measures: ['revenue'], rows: [{ path: 'customer' }], columns: [] }, 'matrix');
    await refused({ kind: 'measureRows', measure: 'margin', by: [{ path: 'region' }], at: { region: 'north' } }, 'chart');
    assert.equal(ran.length, 0, 'nothing was read');
}));

test('the screen\'s filters and the values of the visual\'s formulas come from the screen; what runs is that read', () => withSwitch(true, async () => {
    role = 'member';
    ran = [];
    const context = [{ path: 'region', op: 'eq', value: 'north' }];
    await call({ read: { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }], context } });
    assert.deepEqual(ran[0].read.context, context);
    await call({ nodeId: 'chart', read: { kind: 'measureRows', measure: 'revenue', by: [{ path: 'region' }], at: { region: 'north' }, filters: [{ path: 'status', op: 'eq', value: 'open' }] } });
    assert.equal(ran[1].read.kind, 'measureRows');
    await call({ nodeId: 'chart', read: { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }] } });
    await call({ nodeId: 'matrix', read: { kind: 'measureMatrix', measures: ['revenue'], rows: [{ path: 'region' }], columns: [], context } });
    assert.equal(ran[3].read.totals, true, 'the totals the visual shows');
}));

'use strict';

/**
 * What a mailbox connector brings in, shown before anything is written: the newest messages
 * ("Test it") and the newest matching attached file with the table it proposes. The mailbox,
 * the attachment bytes and the malware scan are the injected seams; the guard ladder, the reader
 * and the type detection are the real ones.
 *
 * Run: cd server && node --test appStudio/mailboxSamples.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('@e965/xlsx');

const { mailSample, fileSample, fitToTable, sampleCaps } = require('./mailboxSamples.mts');
const { fileImportKey } = require('../stores/studioAppData/mailFileImports.mts');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const CONNECTOR = { id: 'conn_aa11bb', kind: 'mailbox', provider: 'outlook', mode: 'shared', address: 'team@acme.nl', folder: 'Beeflow' };

function workbook(sheets) {
    const wb = XLSX.utils.book_new();
    for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

const FILES = {
    'tok-old': Buffer.from('Article;Quantity\nOLD;1\n'),
    'tok-new': Buffer.from('Article;Quantity;Price;Delivery;Customer e-mail\nA-100;12;€ 1.234,56;15-01-2026;ann@acme.nl\nB-200;3;€ 7,50;01-02-2026;bob@acme.nl\n'),
    'tok-title': workbook({ Blad1: [['Orders week 12'], [], ['Article', 'Quantity'], ['A-1', 2], ['A-2', 5]] }),
    'tok-xlsx': workbook({ Orders: [['Article', 'Quantity'], ['X-1', 4]], Returns: [['Article', 'Reason'], ['X-2', 'broken']] }),
    'tok-bad': Buffer.from('Article;Quantity\nA;1\n'),
};

const msg = (id, subject, at, extra = {}) => ({ provider_message_id: id, subject, from_name: 'Ann', from_email: 'ann@acme.nl', received_at: at, has_attachments: true, ...extra });
const att = (messageId, name, token, extra = {}) => ({ provider_message_id: messageId, filename: name, size: 200, mime_type: '', file: { messageId, attachmentId: token }, ...extra });

function deps({ messages, attachments, clean = true, imported = [] } = {}) {
    const log = { runs: [], fetched: [], reads: 0, lookups: [] };
    return {
        log,
        runConnector: async (connector, ctx) => {
            log.runs.push({ connector, ctx });
            return {
                grains: [
                    { rows: messages || [msg('m1', 'Old order', '2026-01-01T10:00:00Z'), msg('m2', 'New order', '2026-01-03T10:00:00Z'), msg('m3', 'Hello', '2026-01-02T10:00:00Z', { has_attachments: false })] },
                    { rows: attachments || [att('m1', 'orders-old.csv', 'tok-old'), att('m2', 'orders.csv', 'tok-new'), att('m2', 'logo.png', 'tok-png', { is_inline: true })] },
                ],
                meta: { mailbox: 'team@acme.nl' },
            };
        },
        resolveMailboxIdentity: async () => ({ provider: 'outlook', tokens: {}, onRefresh: null, mailbox: { address: 'team@acme.nl', mode: 'shared' } }),
        getAttachmentBytes: async ({ attachmentId }) => { log.fetched.push(attachmentId); return { buffer: FILES[attachmentId] }; },
        scanBuffer: async () => ({ clean }),
        // The import log's imported files, as fileImportKey keys (the store's query, in memory).
        importedKeys: async (a, connectorId, messageIds) => {
            log.lookups.push([a.id, connectorId, messageIds]);
            return new Set(imported.filter((k) => messageIds.some((id) => k.startsWith(`${id}\u0000`))));
        },
        env: {},
    };
}

test('Test it: the newest messages as rows, each with its files, read as the owner without bodies', async () => {
    const d = deps();
    const out = await mailSample(app, CONNECTOR, d);
    assert.equal(out.mailbox, 'team@acme.nl');
    assert.deepEqual(out.messages.map((m) => m.subject), ['New order', 'Hello', 'Old order']);
    assert.deepEqual(out.messages[0].attachments, [{ name: 'orders.csv', type: 'csv', size: 200, importable: true }]);
    assert.equal(out.messages[0].fromEmail, 'ann@acme.nl');
    const { connector, ctx } = d.log.runs[0];
    assert.equal(ctx.viewerId, 'owner-1');
    assert.equal(connector.includeBody, false);
    assert.equal(connector.includeAttachmentMeta, true);
    assert.equal(connector.maxPerRun, 10);
});

test('the newest matching file: its mail, the detected header row, the first rows and the proposed table', async () => {
    const d = deps();
    const out = await fileSample(app, CONNECTOR, {}, d);
    assert.deepEqual(d.log.fetched, ['tok-new'], 'only the newest file is downloaded');
    assert.equal(out.file.name, 'orders.csv');
    assert.equal(out.message.subject, 'New order');
    assert.equal(out.headerRow, 1);
    assert.equal(out.detectedHeaderRow, true);
    assert.deepEqual(out.header, ['Article', 'Quantity', 'Price', 'Delivery', 'Customer e-mail']);
    assert.deepEqual(out.rows[0], ['A-100', '12', '€ 1.234,56', '15-01-2026', 'ann@acme.nl']);
    assert.deepEqual(out.columns.map((c) => c.kind), ['text', 'whole', 'amount', 'date', 'email']);
    assert.equal(out.proposal.name, 'Orders');
    assert.deepEqual(out.proposal.columns, { article: 'Article', quantity: 'Quantity', price: 'Price', delivery: 'Delivery', customer_e_mail: 'Customer e-mail' });
    assert.ok(out.kinds.some((k) => k.kind === 'choice'));
});

test('a title line above the table: the header row is found below it', async () => {
    const out = await fileSample(app, CONNECTOR, {}, deps({ attachments: [att('m2', 'week.xlsx', 'tok-title')] }));
    assert.equal(out.headerRow, 3);
    assert.deepEqual(out.header, ['Article', 'Quantity']);
    assert.deepEqual(out.rows, [['A-1', '2'], ['A-2', '5']]);
    assert.equal(out.proposal.name, 'Week', 'a sheet called Blad1 gives way to the file name');
    const fixed = await fileSample(app, CONNECTOR, { headerRow: 3 }, deps({ attachments: [att('m2', 'week.xlsx', 'tok-title')] }));
    assert.equal(fixed.detectedHeaderRow, false);
});

test('a workbook lists its sheets and reads the one asked for', async () => {
    const d = deps({ attachments: [att('m2', 'book.xlsx', 'tok-xlsx')] });
    const first = await fileSample(app, CONNECTOR, {}, d);
    assert.deepEqual(first.sheets, ['Orders', 'Returns']);
    assert.equal(first.sheet, 'Orders');
    const second = await fileSample(app, CONNECTOR, { sheet: 'Returns' }, d);
    assert.deepEqual(second.header, ['Article', 'Reason']);
    assert.equal(second.proposal.name, 'Returns');
});

test('the name filter and file types narrow the choice', async () => {
    const d = deps();
    const out = await fileSample(app, CONNECTOR, { nameContains: 'OLD' }, d);
    assert.equal(out.file.name, 'orders-old.csv');
    const none = await fileSample(app, CONNECTOR, { fileTypes: ['xlsx'] }, d);
    assert.deepEqual(none, { filesFound: 0, file: null });
});

test('the file sample filter sees the attachment name in its mapped field', async () => {
    const settings = { fileNameField: 'source', rowFilter: 'fields.source == "orders.csv"', fields: [{ key: 'source', type: 'text' }] };
    const out = await fileSample(app, CONNECTOR, settings, deps());
    assert.equal(out.filter.kept, 2);
    assert.equal(out.rows.length, 2);
});

test('the sample says whether the import log has the file it shows as imported', async () => {
    const fresh = deps();
    const shown = await fileSample(app, CONNECTOR, {}, fresh);
    assert.equal(shown.alreadyImported, false);
    assert.deepEqual(fresh.log.lookups, [[app.id, CONNECTOR.id, ['m2']]], 'the log of this connector, for the mail of the file shown');
    const imported = await fileSample(app, CONNECTOR, {}, deps({ imported: [fileImportKey('m2', 'orders.csv', 200)] }));
    assert.equal(imported.alreadyImported, true);
    const otherFile = await fileSample(app, CONNECTOR, {}, deps({ imported: [fileImportKey('m2', 'orders.csv', 999)] }));
    assert.equal(otherFile.alreadyImported, false, 'another size is another file');
    const unreadable = await fileSample(app, CONNECTOR, {}, deps({ imported: [fileImportKey('m2', 'orders.csv', 200)], clean: false }));
    assert.deepEqual([unreadable.problem.code, unreadable.alreadyImported], ['malware', true], 'a file that cannot be shown still says it');
    const none = await fileSample(app, CONNECTOR, { fileTypes: ['xlsx'] }, deps());
    assert.equal('alreadyImported' in none, false, 'no file, no flag');
});

test('a log that cannot be read never fails the sample: the flag is left out', async () => {
    const d = deps();
    d.importedKeys = async () => { throw new Error('log away'); };
    const out = await fileSample(app, CONNECTOR, {}, d);
    assert.equal(out.file.name, 'orders.csv');
    assert.equal(out.rows.length > 0, true);
    assert.equal('alreadyImported' in out, false);
});

test('the same guard ladder as on import: a malware hit is never parsed', async () => {
    const d = deps({ clean: false });
    const out = await fileSample(app, CONNECTOR, {}, d);
    assert.equal(out.problem.code, 'malware');
    assert.equal(out.rows, undefined);
});

test('a file that is not what its name says is refused before it is read', async () => {
    const d = deps({ attachments: [att('m2', 'orders.xlsx', 'tok-bad')] });
    const out = await fileSample(app, CONNECTOR, {}, d);
    assert.equal(out.problem.code, 'not_what_it_claims');
});

test('the fit against an existing table: where each column lands and the values that will not fit', async () => {
    const fields = [{ key: 'article', name: 'Article', type: 'text' }, { key: 'qty', name: 'Qty', type: 'number' }, { key: 'when', name: 'When', type: 'date' }];
    const fit = fitToTable(['Article', 'Quantity', 'Delivery', 'Notes'], [['A', '12', 'soon', 'x'], ['B', 'twelve', '01-02-2026', '']], fields, { qty: 'Quantity', when: 'Delivery' });
    assert.deepEqual(fit, [
        { column: 'Article', field: 'article', fieldName: 'Article', misfits: 0 },
        { column: 'Quantity', field: 'qty', fieldName: 'Qty', misfits: 1 },
        { column: 'Delivery', field: 'when', fieldName: 'When', misfits: 1 },
        { column: 'Notes', field: null, fieldName: null, misfits: 0 },
    ]);
});

test('with a row filter the newest file shows the rows it keeps, and the kinds are judged on those rows', async () => {
    FILES['tok-mixed'] = workbook({ Prices: [['Article', 'Price'], ...Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? [`SWITCH ${i}`, i + 1] : [`LAMP ${i}`, 'n/a']))] });
    const d = deps({ attachments: [att('m2', 'prices.xlsx', 'tok-mixed')] });
    const out = await fileSample(app, CONNECTOR, { rowFilter: 'pick(row.Article, ["SWITCH"]) != null' }, d);
    assert.deepEqual(out.rows.map((r) => r[0]), ['SWITCH 0', 'SWITCH 3', 'SWITCH 6', 'SWITCH 9', 'SWITCH 12', 'SWITCH 15', 'SWITCH 18', 'SWITCH 21', 'SWITCH 24', 'SWITCH 27']);
    assert.deepEqual(out.filter, { text: 'pick(row.Article, ["SWITCH"]) != null', read: 30, kept: 10, errors: 0, failures: [] });
    assert.equal(out.rowsRead, 30);
    assert.equal(out.columns[1].kind, 'whole', 'the price column of the kept rows is a number, though most rows of the file hold text');

    const byField = await fileSample(app, CONNECTOR, { rowFilter: 'fields.price > 20', columns: { price: 'Price' }, fields: [{ key: 'price', type: 'number' }] }, d);
    assert.deepEqual([byField.rows.map((r) => r[0]), byField.filter.kept], [['SWITCH 21', 'SWITCH 24', 'SWITCH 27'], 3], 'a filter on fields sees the rows as the table gets them');

    const broken = await fileSample(app, CONNECTOR, { rowFilter: 'pick(row.Article, [' }, d);
    assert.equal(broken.rows.length, 20, 'a filter that cannot run keeps every row');
    assert.match(broken.filter.problem, /cannot be read/);
});

test('the limits are env tunables with generous defaults', () => {
    assert.deepEqual(sampleCaps({}), { messages: 10, sampleRows: 500, previewRows: 20 });
    assert.deepEqual(sampleCaps({ STUDIO_MAIL_SAMPLE_MESSAGES: '3', STUDIO_MAIL_IMPORT_SAMPLE_ROWS: '50', STUDIO_MAIL_IMPORT_PREVIEW_ROWS: '5' }), { messages: 3, sampleRows: 50, previewRows: 5 });
});

test('a key is proposed from a text or whole-number column that is filled and different on every sampled row', () => {
    const { proposedKeyOf } = require('./mailboxSamples.mts');
    const columns = [
        { header: 'Price', key: 'price', kind: 'amount' },
        { header: 'Supplier', key: 'supplier', kind: 'text' },
        { header: 'Order number', key: 'order_number', kind: 'text' },
    ];
    const rows = [[1, 'North', '00000010'], [2, 'North', '00000012'], [3, 'South', '00000022']];
    assert.deepEqual(proposedKeyOf(rows, columns), { proposedKey: { field: 'order_number', column: 'Order number' } });
    assert.deepEqual(proposedKeyOf([[1, 'North', '1'], [2, 'North', '']], columns), {}, 'an empty value is no key, a repeated one neither');
    assert.deepEqual(proposedKeyOf([[1, 'North', 'A']], columns), {}, 'one row proves nothing');
});

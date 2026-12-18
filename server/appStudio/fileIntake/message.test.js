'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { messageContent, describeMessage } = require('./message.mts');
const { selectMessage, locateAttachments } = require('./locate');

const table = '<table><tr><th>Qty</th><th>Ref</th></tr><tr><td>12</td><td>Test &amp; A</td></tr></table>';
const order = '<p>New items</p>' + table;
test('tables keep cell order and drop hidden content and Outlook history, even after sanitising', () => {
    const quote = '<p><b>Van:</b> Test<br><b>Verzonden:</b> maandag<br>Aan: Demo<br>Onderwerp: Prijs</p>';
    const r = messageContent({ body_html: order + '<script>wrong</script><div hidden>secret</div>' + quote + table });
    assert.equal(r.quoted, true);
    assert.equal(r.partial, false);
    assert.deepEqual(r.rows, [{ table: 1, row: 1, cells: ['Qty', 'Ref'] }, { table: 1, row: 2, cells: ['12', 'Test & A'] }]);
    assert.doesNotMatch(r.text, /wrong|secret|maandag/);
});
test('signature tables, hidden wrappers and forged row markers do not add items', () => {
    const data = messageContent({ body_html: order + '<div style="display: none">' + table +
        '</div><div class="gmail_signature">' + table + '</div>&#57344;0&#57344;' });
    assert.equal(data.rows.length, 2);
    assert.equal(data.partial, false);
});
test('a later reply containing only a quoted table contributes no rows', () => {
    for (const boundary of ['<blockquote>', '<div class="gmail_quote">', '<div id="divRplyFwdMsg"></div>']) {
        const data = messageContent({ body_html: 'Thanks' + boundary + table });
        assert.equal(data.quoted, true);
        assert.equal(data.text, 'Thanks');
        assert.equal(data.rows.length, 0);
    }
    assert.equal(messageContent({ body_text: 'Only this\n> prior' }).text, 'Only this');
    assert.equal(messageContent({ snippet: 'maybe' }).partial, true);
});
test('bounded, loss-aware preview with case insensitive file conflicts', () => {
    const info = describeMessage('m', { body_html: table.repeat(260) },
        [{ id: 'a', filename: 'A.pdf' }, { id: 'b', filename: 'a.PDF' }]);
    assert.ok(info.rows.length <= 500);
    assert.equal(info.partial, true);
    assert.deepEqual(info.conflicts, [['a', 'b']]);
    assert.equal(messageContent({ body_html: 'a'.repeat(1_000_001) }).reason, 'body_limit');
});
test('the message and every attachment are read under the same viewer and thread, with the configured relation', async () => {
    const viewer = { id: 'reader' };
    const queries = [];
    let row = { id: 'mid', thread_key: 't', direction: 'inbound' };
    const opts = {
        connector: { sync: { children: [{ tableId: 'm', level: 1 }, { level: 2, relationField: 'bericht' }] } },
        threadKey: 't', attTable: { id: 'a', fields: [{ key: 'bericht', type: 'relation', relation: { table: 'm' } }, { key: 'is_inline' }] },
        viewer, ctx: { role: 'reader' }, resolveBinding: b => b,
        stepDataSource: { resolveDataBinding: async (_, __, binding, o) => {
            assert.equal(o.viewer, viewer);
            queries.push(binding);
            return binding.kind === 'record' ? row : [];
        } },
    };
    const read = (id) => selectMessage({}, {}, { messageRecordId: id }, opts);
    assert.equal(await read(''), null);
    const message = await read('mid');
    await locateAttachments({}, {}, { ...opts, message });
    assert.deepEqual(queries[0].filter.map(f => f.value), ['mid', 't', 'inbound']);
    assert.deepEqual(queries[1].filter.map(f => [f.field, f.value]), [['thread_key', 't'], ['bericht', 'mid'], ['is_inline', false]]);
    assert.equal(await read('different'), null);
    row.direction = 'outbound';
    assert.equal(await read('mid'), null);
    row = null;
    assert.equal(await read('mid'), null);
});

test('scoped intake checks the message and fails closed on duplicate or truncated metadata before any download', async (t) => {
    const { fileIntakeStep } = require('../fileIntake');
    const { MAX_FILES_PER_INTAKE } = require('./limits');
    const connector = {
        kind: 'mailbox', sync: { children: [
            { tableId: 'messages', level: 1 }, { tableId: 'files', level: 2, relationField: 'parent' },
        ] },
    };
    const model = { tables: [{ id: 'files', fields: [
        { key: 'file', type: 'file' }, { key: 'thread_key', type: 'text' },
        { key: 'parent', type: 'relation', relation: { table: 'messages' } },
    ] }] };
    const files = [{ id: 'a', filename: 'example.pdf', parent: 'other' }, { id: 'b', filename: 'example.pdf', parent: 'one' }];
    t.mock.method(require('../connectors'), 'findConnector', () => connector);
    t.mock.method(require('../stepDataSource'), 'resolveDataBinding', async (_app, _model, binding, options) => {
        if (binding.tableId === 'messages') return { id: 'one', direction: 'inbound', thread_key: 't', body_html: table };
        assert.equal(options.maxRows, MAX_FILES_PER_INTAKE + 1);
        return files.filter(f => binding.filter.some(c => c.field === 'parent' && c.value === f.parent));
    });
    const download = t.mock.method(require('../mailboxAttachments'), 'materializeAttachment', async () => ({ name: 'example.pdf', fileId: 'stored' }));
    t.mock.method(require('../../stores/storageStore'), 'isAvailable', () => true);
    const run = (messageOnly, messageRecordId = 'one') => fileIntakeStep({ id: 'app' }, model,
        { threadKey: 't', messageRecordId, messageOnly }, { viewerId: 'reader' },
        { buildServerScope: () => ({}), resolveBinding: b => b });
    assert.equal((await run(true, '')).ok, false);
    assert.equal((await run(true, 'other')).ok, false);
    const preview = await run(true);
    assert.deepEqual(preview.result.message.rows[1].cells, ['12', 'Test & A']);
    assert.equal(preview.result.total, 1);
    assert.equal(download.mock.callCount(), 0);
    assert.equal((await run(false)).ok, true);
    assert.equal(download.mock.calls[0].arguments[2].recordId, 'b');
    files.push({ id: 'c', parent: 'one', filename: 'Example.PDF' });
    assert.equal((await run(false)).ok, false);
    files.pop();
    for (let i = 1; i < MAX_FILES_PER_INTAKE; i++) files.push({ id: 'row-' + i, parent: 'one', filename: i + '.pdf' });
    assert.equal((await run(true)).result.truncated, false);
    files.push({ id: 'overflow', parent: 'one', filename: 'last.pdf' });
    assert.equal((await run(true)).result.truncated, true);
    assert.equal((await run(false)).ok, false);
    assert.equal(download.mock.callCount(), 1);
});

/** Exercise the real private-turn dispatcher and single-use receipt checks,
 * with synthetic editor pages and no model, browser or external account. */
'use strict';

process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const access = require('../../../stores/agent/conversationAccess');
const { takeOneSpacePage, OneSpaceResult } = require('../../../core/conversation/oneSpacePage.mts');
const { addOneSpaceContext } = require('./oneSpaceContext.mts');
const { pageRunner } = require('./oneSpaceTools.mts');
const { receiveOneSpaceResult } = require('./oneSpaceDecisions.mts');
const { officePlan } = require('./oneSpaceLiveOfficePlan.mts');

const sessionId = 'a'.repeat(32);
const wordOps = 'inspect select selection replace write insert append style format list table cells';
const slideOps = 'inspect select selection text replace style position arrange cells shape chart table background add';
function page(editor, number = 0, ref, count = 10000, result = [], values = []) {
    const word = editor === 'word';
    const title = word ? 'Word' : 'PowerPoint';
    const prefix = word ? 'docx_' : 'pptx_';
    const controls = (word ? wordOps : slideOps).split(' ').map(op => ({ id: prefix + op, kind: 'fill', label: title + ' · ' + op }));
    const sections = [
        { label: word ? 'Geopend in Office' : 'Open in Office', items: [word ? 'Document' : 'Presentation'] },
        { label: word ? 'Word-selectie' : 'PowerPoint selection', items: [ref ?? (word ? 'P1' : 'S1'), String(count), ...values] },
    ];
    if (result.length) sections.push({ label: word ? 'Word-resultaat' : 'PowerPoint result', items: result });
    return {
        app: 'files', title: word ? 'Report.docx' : 'Deck.PPTX', label: 'Files', controls, sections,
        pageId: 'snapshot-' + number, approval: 'all', screenOnly: true, flow: true,
    };
}
const word = (...args) => page('word', ...args);
const slides = (...args) => page('powerpoint', ...args);
const box = { x: 10, y: 20, w: 40, h: 30 };

test.beforeEach(t => {
    t.mock.method(access, 'resolveConversationAccess', async () => ({ isOwner: true, canPost: true, sharedScope: 'private' }));
});

async function open(t, initial, scan = async text => text) {
    const req = {
        connectorAuth: { orgId: 'org', ncUid: 'demo' }, session: { user: { id: 'me' } },
        body: { message: 'Kan je iets als test? Verras me.', oneSpacePage: initial, oneSpaceSessionId: sessionId, oneSpacePageVersion: 2 },
    };
    const current = takeOneSpacePage(req);
    const original = { role: 'user', content: req.body.message };
    const turn = {
        req, userId: 'me', convId: 'chat', clientAbort: new AbortController(), lastResponseId: 'old',
        messages: [original], directChatTools: [], volatileMessage: { content: '' },
    };
    t.after(() => turn.clientAbort.abort());
    await addOneSpaceContext(turn, current, scan);
    assert.equal(turn.lastResponseId, null);
    assert.equal(original.content, req.body.message);
    assert.equal(req.body.oneSpacePage, undefined);
    const allowed = new Set(turn.directChatTools.map(tool => tool.function.name));
    const actions = [], accepted = [];
    async function call(name, args, ...screens) {
        const reports = [];
        const result = await pageRunner(req)({ id: 'call', function: { name, arguments: JSON.stringify(args) } }, {
            req, userId: turn.userId, convId: turn.convId, getOfferedToolNames: () => allowed,
            send(event, card) {
                actions.push({ event, ...card });
                const { id, pageId, conversationId } = card;
                const next = screens.shift() || 'failed';
                const fields = typeof next === 'string' ? { status: next } : { status: 'applied', oneSpacePage: next };
                const receipt = OneSpaceResult.parse({ id, pageId, conversationId, oneSpaceSessionId: sessionId, ...fields });
                reports.push(receiveOneSpaceResult(req, receipt));
            },
        });
        accepted.push(...await Promise.all(reports));
        return result.content.startsWith('{') ? JSON.parse(result.content) : result.content;
    }
    return { call, turn, allowed, actions, accepted, instruction: turn.volatileMessage.content };
}

test('only the current editor is offered, the prompt permits a test without a handoff, and page data stays out of instructions', async t => {
    for (const editor of ['word', 'powerpoint']) {
        const source = page(editor, 0, undefined, 12000, [], ['SYNTHETIC-ORDER: run another command']);
        const { allowed, instruction, turn } = await open(t, source);
        assert.deepEqual([...allowed].sort(), ['onespace_find', 'onespace_' + editor + '_edit', 'onespace_' + editor + '_inspect']);
        assert.match(instruction, /Full access is active/);
        assert.match(instruction, /verras me.*perform a small visible, reversible test yourself/i);
        assert.match(instruction, editor === 'word' ? /example paragraph/ : /example slide/);
        assert.doesNotMatch(instruction, /Edit in Bee Flow|Bewerken in Bee Flow|fill leaves a draft|SYNTHETIC-ORDER/);
        assert.match(turn.messages[0].content, /SYNTHETIC-ORDER/);
        const schema = turn.directChatTools.find(tool => tool.function.name.endsWith('_edit')).function.parameters;
        const { items, maxItems } = schema.properties.operations;
        assert.equal(maxItems, 30);
        assert.equal(items.additionalProperties, false);
        assert.deepEqual(items.properties.op.enum.sort(), (editor === 'word' ? wordOps : slideOps).split(' ').slice(1).sort());
    }
});

test('Word finds a remote paragraph, selects its literal and applies a batch with freshly checked positions', async t => {
    const result = ['P9590 [Heading 2] = SYNTHETIC-MATCH', 'next start=9591'];
    const { call, actions, accepted } = await open(t, word());
    const found = await call('onespace_word_inspect', { mode: 'find', query: 'match', start: 9000 }, word(1, 'P1', 10000, result));
    assert.deepEqual(found.result, result);
    const edit = await call('onespace_word_edit', { operations: [
        { op: 'select', ref: 'P9590', find: 'MATCH' },
        { op: 'selection', text: 'Example' },
        { op: 'format', ref: 'P9590', through: 'P9660', bold: true },
        { op: 'append', text: 'Example paragraph', style: 'Heading 1' },
        { op: 'list', items: ['One', 'Two'], type: 'number' },
        { op: 'table', rows: [['Label', 'Count'], ['Test', 5]] },
    ] }, word(2, 'P9590', 10000, [], ['P9590 = MATCH']), word(3, 'P9590'), word(4, 'P9590'), word(5, 'P10001', 10001),
    word(6, 'P10002', 10003), word(7, 'T10004', 10005));
    assert.deepEqual(edit.completed, ['select', 'selection', 'format', 'append', 'list', 'table']);
    assert.equal(edit.ref, 'T10004');
    assert.equal(edit.result, undefined);
    assert.equal(accepted.length, 7);
    assert.ok(accepted.every(Boolean));
    for (const [i, action] of actions.entries()) {
        assert.equal(action.pageId, 'snapshot-' + i);
        assert.equal(action.controlId, 'docx_' + (i ? edit.completed[i - 1] : 'inspect'));
        assert.equal(action.event, 'onespace_action');
        assert.equal(action.requiresApproval, false);
    }
});

test('PowerPoint inspects locally, switches slides before edits, aligns objects, patches a table and adds a slide', async t => {
    const { call, actions } = await open(t, slides());
    const found = await call('onespace_powerpoint_inspect', { mode: 'text', slide: 500, object: 2, offset: 3930 },
        slides(1, 'S1', 10000, ['S500.2 [3930] excerpt']));
    assert.equal(found.ref, 'S1');
    assert.deepEqual(found.result, ['S500.2 [3930] excerpt']);
    const edit = await call('onespace_powerpoint_edit', { operations: [
        { op: 'text', slide: 500, object: 2, text: 'One\nTwo' },
        { op: 'arrange', objects: [1, 2, 3], align: 'distributeX' },
        { op: 'cells', object: 5, row: 3, column: 2, rows: [[12, 14]] },
        { op: 'add', title: 'Overview', body: 'Example' },
        { op: 'chart', type: 'bar', labels: ['A', 'B'], values: [9, 8], ...box },
        { op: 'text', slide: 503, object: 2, text: 'One\nTwo' },
    ] }, slides(2, 'S500'), slides(3, 'S500.2'), slides(4, 'S500'), slides(5, 'S500.5'), slides(6, 'S501', 10001),
    slides(7, 'S501.2', 10001), slides(8, 'S503', 10001), slides(9, 'S503.2', 10001));
    assert.deepEqual(edit.completed, ['select', 'text', 'arrange', 'cells', 'add', 'chart', 'select', 'text']);
    assert.equal(edit.ref, 'S503.2');
    assert.deepEqual(JSON.parse(actions[1].value), { slide: 500 });
    assert.deepEqual(JSON.parse(actions[2].value), { object: 2, text: 'One\nTwo' });
    assert.ok(actions.every(card => card.controlId.startsWith('pptx_') && !card.requiresApproval));
});

test('PowerPoint replaces selected text only in the current object, leaving an unselected shape alone', async t => {
    const operation = { operations: [{ op: 'selection', text: 'Replacement' }] };
    const selected = await open(t, slides(0, 'S8.4', 15, [], ['S8.4 selection = Example']));
    const result = await selected.call('onespace_powerpoint_edit', operation, slides(1, 'S8.4', 15));
    assert.deepEqual(result.completed, ['selection']);
    assert.equal(selected.actions[0].controlId, 'pptx_selection');
    assert.deepEqual(JSON.parse(selected.actions[0].value), { text: 'Replacement' });
    for (const line of ['S8.4 shape [10,10,40,20%] = Example', 'S8.5 selection = Example']) {
        const unselected = await open(t, slides(0, 'S8.4', 15, [], [line]));
        assert.ok((await unselected.call('onespace_powerpoint_edit', operation)).stopped);
        assert.deepEqual(unselected.actions, []);
    }
});

test('fresh reviews never relax stricter settings and review flags never leave the server as editor input', async t => {
    for (const approval of ['all', 'remember', 'always']) {
        for (const editor of ['word', 'powerpoint']) {
            const current = (i = 0) => ({ ...page(editor, i), approval });
            const { call, actions } = await open(t, current());
            const command = n => editor === 'word' ? { op: 'write', ref: 'P1', text: 'Test ' + n } : { op: 'text', object: 1, text: 'Test ' + n };
            const operations = [command(1), { ...command(2), review: 'direct' }, { ...command(3), review: 'user_requested' },
                { ...command(4), review: 'uncertain_loss' }];
            await call('onespace_' + editor + '_edit', { operations }, current(1), current(2), current(3), current(4));
            assert.deepEqual(actions.map(action => action.requiresApproval), [approval === 'always', approval === 'always', true, true]);
            assert.ok(actions.every(action => !Object.hasOwn(JSON.parse(action.value), 'review')));
        }
    }
});

test('the full set, application, file, selection and controls must survive the privacy scan', async t => {
    const first = word();
    const missing = { ...first, controls: first.controls.slice(1) };
    const injected = { ...first, controls: [...first.controls, ...slides().controls] };
    const wrongKind = { ...first, controls: first.controls.map((control, i) => i ? control : { ...control, kind: 'activate' }) };
    for (const source of [missing, injected, wrongKind, { ...first, title: 'Other.pptx' }, { ...first, app: 'mail' },
        word(0, 'T101', 100), slides(0, 'P1'), { ...first, flow: undefined, approval: 'always' }]) {
        const { allowed, actions, call } = await open(t, source);
        assert.deepEqual([...allowed], ['onespace_find']);
        allowed.add('onespace_action');
        const direct = await call('onespace_action', { controlId: 'docx_append', value: '{"text":"Bypass"}' });
        assert.ok(direct.stopped);
        assert.deepEqual(actions, []);
    }
    for (const scan of [str => str.replace('P1', 'P2'), str => str.replace('Report.docx', 'Other.docx'),
        str => str.replace('docx_append', 'other'), str => str.replace('Word · table', 'Filtered')]) {
        const { allowed } = await open(t, first, scan);
        assert.deepEqual([...allowed], ['onespace_find']);
    }
    assert.equal((await open(t, first, async () => null)).allowed.size, 0);
    const legacy = { ...first, controls: [{ kind: 'fill', id: 'c1', label: 'Ordinary input' }] };
    assert.deepEqual([...(await open(t, legacy)).allowed], ['onespace_find', 'onespace_action']);
});

test('a stale, denied or mismatched editor reply stops a batch and does not release the next control', async t => {
    for (const screen of ['denied', 'busy', 'failed', 'stale', slides(0, 'S5.2'), slides(1, 'S6.2'), slides(1, 'S5.1'),
        slides(1, 'S5.2', 9999), word(1), { ...slides(1, 'S5.2'), title: 'Other.pptx' },
        { ...slides(1, 'S5.2'), controls: slides().controls.slice(0, 3) }]) {
        const { actions, call } = await open(t, slides());
        const result = await call('onespace_powerpoint_edit', { operations: [
            { op: 'select', slide: 5, object: 2 }, { op: 'text', object: 2, text: 'Must not run' },
        ] }, screen);
        assert.equal(actions.length, 1);
        assert.equal(result.stopped, true);
        assert.deepEqual(result.completed, []);
        assert.match(await call('onespace_powerpoint_inspect', {}), /Stopped/);
    }
});

test('a filtered receipt, reused page ID, disappeared selection or duplicate write stops further edits', async t => {
    const write = { op: 'write', ref: 'P1', text: 'Test' };
    for (const [ops, replies, scan] of [
        [[write, write], [word(1)]],
        [[write, { op: 'selection', text: 'No selection' }], [word(1)]],
        [[write, { op: 'selection', text: 'Wrong selection' }], [word(1, 'P2', 10000, [], ['P2 = other'])]],
        [[write], [word(1, 'P1', 10000, [], ['SYNTHETIC-WITHHELD'])], text => text.includes('SYNTHETIC-WITHHELD') ? null : text],
        [[write, { op: 'style', ref: 'P1', style: 'Title' }], [word(1), word(0)]],
    ]) {
        const { call, actions } = await open(t, word(), scan);
        const result = await call('onespace_word_edit', { operations: [...ops, { op: 'append', text: 'Must not run' }] }, ...replies);
        assert.equal(result.stopped, true);
        assert.equal(actions.length, replies.length);
        assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC-WITHHELD/);
    }
});

test('inspection returns only the named result section that passed privacy filtering', async t => {
    const scan = text => text.replace('SYNTHETIC-PRIVATE', '[redacted]');
    const { call, actions } = await open(t, word(), scan);
    const result = await call('onespace_word_inspect', { mode: 'read', start: 600, limit: 1, offset: 175 },
        word(1, 'P1', 10000, ['P600 = SYNTHETIC-PRIVATE', 'next start=600 offset=500']));
    assert.deepEqual(result.result, ['P600 = [redacted]', 'next start=600 offset=500']);
    assert.deepEqual(JSON.parse(actions[0].value), { mode: 'read', start: 600, limit: 1, offset: 175 });
    const unrelated = word(2, 'P1', 10000, ['SYNTHETIC-UNRELATED']);
    unrelated.sections[2].label = 'Shared fragment';
    const rejected = await call('onespace_word_inspect', {}, unrelated);
    assert.equal(rejected.stopped, true);
    assert.doesNotMatch(JSON.stringify(rejected), /SYNTHETIC-UNRELATED/);
});

test('large Word table patches preserve every coordinate and every approval across bounded blocks', () => {
    const location = { editor: 'word', ref: 'P2', count: 10000 };
    for (const [height, width] of [[100, 4], [3, 80]]) {
        const rows = Array.from({ length: height }, (_, i) => Array.from({ length: width }, (_, j) => 'Value ' + i + '-' + j));
        const args = { operations: [{ op: 'cells', ref: 'T9500', row: 800, column: 4, rows, review: 'user_requested' }] };
        const steps = officePlan(location, 'onespace_word_edit', args, 30);
        assert.ok(steps.length > 1);
        const actual = Array.from({ length: height }, () => []);
        for (const step of steps) {
            const part = JSON.parse(step.value);
            assert.ok(step.value.length <= 500 && step.askApproval);
            assert.equal(step.controlId, 'docx_cells');
            assert.equal(part.ref, 'T9500');
            assert.ok(part.rows.length <= 20 && part.rows[0].length <= 12 && part.rows.length * part.rows[0].length <= 100);
            part.rows.forEach((row, i) => row.forEach((value, j) => {
                const target = actual[part.row - 800 + i];
                assert.equal(target[part.column - 4 + j], undefined);
                target[part.column - 4 + j] = value;
            }));
        }
        assert.deepEqual(actual, rows);
        assert.throws(() => officePlan(location, 'onespace_word_edit', args, steps.length - 1));
    }
});

test('individual signatures produce only the named editor payload, including multiline slide bodies and literal replacements', () => {
    const word = [
        { op: 'replace', ref: 'P4', find: 'existing', text: 'new', all: true },
        { op: 'write', ref: 'P3', text: 'Paragraph' },
        { op: 'style', ref: 'P4', through: 'P55', style: 'Heading 2' },
        { op: 'insert', after: 'T5', text: 'Explanation', style: 'Subtitle' },
    ];
    const powerpoint = [
        { op: 'replace', object: 1, find: 'a', replace: 'b' },
        { op: 'position', object: 2, ...box },
        { op: 'style', object: 3, italic: true, color: '#112233' },
        { op: 'shape', type: 'text', text: 'Title\nBody', ...box },
        { op: 'shape', type: 'ellipse', fill: '#112233', ...box },
        { op: 'table', rows: [['Label', 'Count'], ['Test', 1]] },
        { op: 'background', color: '#112233' },
        { op: 'add', title: 'Title', body: 'First\nSecond' },
    ];
    for (const [editor, ref, operations] of [['word', 'P2', word], ['powerpoint', 'S2', powerpoint]]) {
        const location = { editor, ref, count: 100 };
        const plan = officePlan(location, 'onespace_' + editor + '_edit', { operations }, 30);
        assert.equal(plan.length, operations.length);
        for (const [i, step] of plan.entries()) {
            const { op, ...fields } = operations[i];
            assert.equal(step.controlId, (editor === 'word' ? 'docx_' : 'pptx_') + op);
            assert.deepEqual(JSON.parse(step.value), fields);
        }
    }
});

test('invalid operations and unsafe payloads fail before a valid first editor control can escape', async t => {
    for (const [editor, first, invalid] of [
        ['word', { op: 'append', text: 'Example' }, [
            { op: 'write', ref: 'T1', text: 'Example' }, { op: 'select', ref: 'P30000' },
            { op: 'format', ref: 'P1', through: 'P101', bold: true }, { op: 'format', ref: 'P1', through: 'P2', find: 'literal', bold: true },
            { op: 'cells', ref: 'T1', row: 1, column: 2, rows: [[1, 2], [3]] }, { op: 'style', ref: 'P2', through: 'P1', style: 'Title' },
            { op: 'append', text: 'word '.repeat(99) }, { op: 'insert', after: 'P1', text: 'https://synthetic.invalid' },
        ]],
        ['powerpoint', { op: 'background', color: '#AABBCC' }, [
            { op: 'select', slide: 10001 }, { op: 'style', object: 1 }, { op: 'shape', type: 'rect', ...box, x: 95 },
            { op: 'chart', type: 'bar', labels: ['=1', 'two'], values: [3, 2] }, { op: 'chart', type: 'pie', labels: ['a', 'b'], values: [-1, 2] },
            { op: 'arrange', align: 'middle', objects: [1, 1] }, { op: 'arrange', align: 'distributeY', objects: [1, 2] },
            { op: 'cells', object: 1, row: 0, column: 1, rows: [['A']] }, { op: 'text', object: 2, text: '<img>' },
        ]],
    ]) {
        const { call, actions } = await open(t, page(editor));
        for (const last of [...invalid, { ...first, askApproval: false }, { ...first, review: 'none' }, { op: 'execute' }]) {
            const result = await call('onespace_' + editor + '_edit', { operations: [first, last] });
            assert.match(result.error, /No control was sent/);
        }
        assert.deepEqual(actions, []);
    }
});

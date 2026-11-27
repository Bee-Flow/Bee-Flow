// @typecheck
/**
 * read_attachment: the model reads an earlier file of THIS conversation back,
 * by position or around a phrase, and only files the asker may read.
 *
 * Run: node --test core/documents/chatFiles.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { collectChatFiles, executeReadAttachment, readAttachmentTool, READ_ATTACHMENT_TOOL_NAME } = require('./chatFiles.mts');
const { markPersistedSidecars } = require('../conversation/historyMerge');

const FULL = `${'x'.repeat(30_000)} key user J. Visser, ref NS-7731-K ${'y'.repeat(39_000)}`;

test('collects the conversation\'s files, honouring only readable keys', () => {
    const stored = [{ role: 'user', attachments: [{ name: 'plan.pdf', type: 'application/pdf', extractedText: 'head', extractionKey: 'users/a/extractions/1.txt' }] }];
    markPersistedSidecars(stored);
    const fromBody = [{ role: 'user', attachments: [
        { name: 'other.pdf', type: 'application/pdf', extractedText: 'snip', extractionKey: 'users/someone-else/extractions/2.txt' },
        { name: 'pic.png', type: 'image/png', url: '/x' },
        { name: 'bare.txt', type: 'text/plain' },
    ] }];
    const files = collectChatFiles([...stored, ...fromBody], 'me');
    assert.deepEqual(files, [
        { name: 'plan.pdf', extractionKey: 'users/a/extractions/1.txt', text: 'head' },
        { name: 'other.pdf', text: 'snip' },
    ]);
    assert.deepEqual(collectChatFiles(fromBody, 'me', { trusted: true })[0].extractionKey, 'users/someone-else/extractions/2.txt',
        'the agent runtime passes its stored rows as trusted');
});

test('reads around a phrase from the full stored text', async () => {
    const files = [{ name: 'plan.pdf', extractionKey: 'k1', text: 'snippet' }];
    const out = await executeReadAttachment({ name: 'PLAN.pdf', query: 'ns-7731-k' }, files, { load: async () => FULL });
    assert.equal(out.matches, 1);
    assert.ok(out.passages[0].text.includes('NS-7731-K'));
    assert.equal(out.totalChars, FULL.length);
});

test('reads by position and says where the next part starts', async () => {
    const files = [{ name: 'plan.pdf', extractionKey: 'k1' }];
    const first = await executeReadAttachment({ name: 'plan.pdf' }, files, { load: async () => FULL });
    assert.equal(first.start, 0);
    assert.equal(first.nextStart, first.end);
    const second = await executeReadAttachment({ name: 'plan.pdf', start: first.nextStart }, files, { load: async () => FULL });
    assert.equal(second.start, first.end);
});

test('without a stored full text it says only the start and end were kept', async () => {
    const files = [{ name: 'plan.pdf', text: 'start\n\n[…middle of plan.pdf left out here]\n\nend' }];
    const out = await executeReadAttachment({ name: 'plan.pdf' }, files);
    assert.match(out.note || '', /Only the start and the end/);
});

test('an unknown name lists the files there are; no files is an error too', async () => {
    const out = await executeReadAttachment({ name: 'nope.pdf' }, [{ name: 'plan.pdf', text: 't' }]);
    assert.deepEqual(out.files, ['plan.pdf']);
    assert.ok((await executeReadAttachment({ name: 'x' }, [])).error);
});

test('the tool offers exactly the conversation\'s file names', () => {
    const def = readAttachmentTool([{ name: 'a.pdf', text: 't' }, { name: 'a.pdf', text: 't2' }, { name: 'b.docx', text: 't' }]);
    assert.equal(def.function.name, READ_ATTACHMENT_TOOL_NAME);
    assert.deepEqual(def.function.parameters.properties.name.enum, ['a.pdf', 'b.docx']);
});

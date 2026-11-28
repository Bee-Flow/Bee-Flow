// @typecheck
/**
 * Files on demand: on a model that takes tools, the turn that brought a file
 * carries its text, and every later turn carries only a stub where it was
 * attached plus one stable "Files in this conversation" list; an earlier
 * read_file result is not replayed. A model without tools keeps the replay.
 *
 * Run: node --test core/agentRuntime/historyHydrator.onDemand.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { hydrateHistoryAttachments } = require('./historyHydrator');
const { markPersistedSidecars } = require('../conversation/historyMerge');
const { collectChatFiles } = require('../documents/chatFiles.mts');
const { filesManifest, collapseEarlierFileReads } = require('../documents/chatFilesPrompt.mts');

const FULL = `[plan.pdf — extracted via pdfjs, 30 pages]\n---\n[Page 1]\nProject plan for the new office. ${'x'.repeat(40_000)} ref NS-7731-K\n---`;
const SIDECAR = { name: 'plan.pdf', type: 'application/pdf', extractedText: `${FULL.slice(0, 6000)}\n\n[…middle of plan.pdf left out here]\n\n${FULL.slice(-1000)}`, extractionKey: 'users/u1/extractions/e1.txt', read: { state: 'read', pages: 30 }, chars: FULL.length };

/** @param {{ content: unknown }} msg */
function textOf(msg) {
    if (typeof msg.content === 'string') return msg.content;
    return /** @type {Array<{ type: string, text?: string }>} */ (msg.content).filter(b => b.type === 'text').map(b => b.text).join('\n');
}

/** A conversation of `turns` user turns; the first brought the file. */
function conversation(turns) {
    const msgs = [{ role: 'user', content: 'What is this?', attachments: [{ ...SIDECAR }] }, { role: 'assistant', content: 'A plan.' }];
    for (let i = 2; i <= turns; i++) msgs.push({ role: 'user', content: `Question ${i}` }, { role: 'assistant', content: `Answer ${i}` });
    markPersistedSidecars(msgs);
    return msgs;
}

test('turn 1 carries the file text: the current turn is left as it is', async () => {
    const current = { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'text', text: FULL }] };
    const messages = [current];
    await hydrateHistoryAttachments(messages, { userId: 'u1', filesOnDemand: true });
    assert.equal(messages[0], current);
    assert.ok(textOf(messages[0]).includes('NS-7731-K'));
});

test('turns 2..n carry only the stub and the same list; nothing is loaded', async () => {
    const manifests = new Set();
    for (let turn = 2; turn <= 10; turn++) {
        const messages = conversation(turn);
        messages.push({ role: 'user', content: `Question ${turn + 1}` });
        const loaded = [];
        await hydrateHistoryAttachments(messages, { userId: 'u2', filesOnDemand: true, loadText: async (k) => { loaded.push(k); return FULL; } });
        const first = textOf(messages[0]);
        assert.ok(!first.includes('NS-7731-K') && !first.includes('Project plan'), `turn ${turn}: no file content in the history`);
        assert.match(first, /\[File attached here: plan\.pdf \(see "Files in this conversation"\)\]/);
        assert.deepEqual(loaded, [], 'the full text is not fetched for the replay');
        manifests.add(filesManifest(collectChatFiles(messages, 'u2'), { vision: true }));
    }
    assert.equal(manifests.size, 1, 'the list is the same text every turn (cache-friendly)');
    const [manifest] = [...manifests];
    assert.match(manifest, /Files in this conversation/);
    assert.match(manifest, /- plan\.pdf \(PDF, 30 pages\): readable with read_file\. Starts: "Project plan for the new office/);
    assert.match(manifest, /Never ask the person to upload these files again/);
});

test('an earlier image is a stub too (view_image brings it back)', async () => {
    const messages = [{ role: 'user', content: 'look', attachments: [{ name: 'photo.png', type: 'image/png', storageKey: 'users/u1/images/p.png' }] }, { role: 'user', content: 'again?' }];
    markPersistedSidecars(messages);
    await hydrateHistoryAttachments(messages, { userId: 'u1', filesOnDemand: true });
    const parts = /** @type {Array<{ type: string }>} */ (/** @type {unknown} */ (messages[0].content));
    assert.ok(!parts.some(p => p.type === 'image_url'));
    assert.match(textOf(messages[0]), /\[Image attached here: photo\.png/);
});

test('a model without tools keeps the replay of the full text', async () => {
    const messages = conversation(3);
    await hydrateHistoryAttachments(messages, { userId: 'u2', filesOnDemand: false, loadText: async () => FULL });
    assert.ok(textOf(messages[0]).includes('NS-7731-K'));
});

test('an earlier read_file result becomes a short note; the stored row is not changed', () => {
    const toolRow = { role: 'tool', tool_call_id: 'c1', content: 'page text '.repeat(2000) };
    const messages = [
        { role: 'user', content: 'Who is the key user?' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ name: 'plan.pdf', pages: '3-5' }) } }] },
        toolRow,
        { role: 'assistant', content: 'J. Visser.' },
        { role: 'user', content: 'And the budget?' },
    ];
    assert.equal(collapseEarlierFileReads(messages, 4), 1);
    assert.equal(messages[2].content, '[Earlier: read pages 3-5 of plan.pdf. The text is not repeated here; call read_file again if you need it.]');
    assert.ok(String(toolRow.content).startsWith('page text'), 'the durable object is untouched');
});

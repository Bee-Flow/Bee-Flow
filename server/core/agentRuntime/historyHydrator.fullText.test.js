// @typecheck
/**
 * For a model without the file tools (and the default of older callers), the
 * history hydrator puts the FULL text of an earlier file back into a later
 * turn (within a budget, newest file first), and tells the truth about what is
 * left out: the read_file tool, never a storage key or an "on demand"
 * promise.
 *
 * Run: node --test core/agentRuntime/historyHydrator.fullText.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { hydrateHistoryAttachments } = require('./historyHydrator');
const { markPersistedSidecars } = require('../conversation/historyMerge');

/** @param {{ content: unknown }} msg */
function textOf(msg) {
    if (typeof msg.content === 'string') return msg.content;
    return /** @type {Array<{ type: string, text?: string }>} */ (msg.content).filter(b => b.type === 'text').map(b => b.text).join('\n');
}

// A 69k-character plan with the page-15 facts around offset 30k, stored the
// way extractedTextStore tiers it: 6k head, marker, 1k tail inline, the full
// text under an extraction key.
const FULL = `${'x'.repeat(30_000)} key user: J. Visser, 2026-03-01, budget 41.500, ref NS-7731-K ${'y'.repeat(39_000)}`;
const SNIPPET = `${FULL.slice(0, 6000)}\n\n[…middle of plan.pdf truncated; full text available on demand storageKey=users/u1/extractions/e1.txt]\n\n${FULL.slice(-1000)}`;

function conversation(extra = {}) {
    return [
        { role: 'user', content: 'What is this document about?', attachments: [{ name: 'plan.pdf', type: 'application/pdf', extractedText: SNIPPET, extractionKey: 'users/u1/extractions/e1.txt', ...extra }] },
        { role: 'assistant', content: 'A project plan.' },
        { role: 'user', content: 'Who is the key user on page 15?' },
    ];
}

test('turn 2 replays the full text of a stored file, so page 15 is there', async () => {
    const messages = conversation();
    markPersistedSidecars(messages);
    const loaded = [];
    await hydrateHistoryAttachments(messages, { userId: 'u2', loadText: async (key) => { loaded.push(key); return FULL; } });
    const text = textOf(messages[0]);
    assert.ok(text.includes('NS-7731-K'), 'the fact at offset ~30k reaches the model');
    assert.deepEqual(loaded, ['users/u1/extractions/e1.txt'], 'a stored sidecar may be read, whoever owns the key prefix');
    assert.ok(!text.includes('storageKey'));
});

test('a key from a request body is read only under the asker\'s own prefix', async () => {
    const foreign = conversation();
    const loaded = [];
    await hydrateHistoryAttachments(foreign, { userId: 'u2', loadText: async (key) => { loaded.push(key); return FULL; } });
    assert.deepEqual(loaded, [], 'another user\'s key is never fetched');
    assert.ok(!textOf(foreign[0]).includes('NS-7731-K'));
    assert.ok(textOf(foreign[0]).includes('was not kept'));

    const own = conversation();
    await hydrateHistoryAttachments(own, { userId: 'u1', loadText: async () => FULL });
    assert.ok(textOf(own[0]).includes('NS-7731-K'));
});

test('over the budget: the newest file gets its full text, the older one a truthful note', async () => {
    const older = { name: 'old.pdf', type: 'application/pdf', extractedText: '[…middle of old.pdf left out here]', extractionKey: 'users/u1/extractions/old.txt' };
    const newer = { name: 'new.pdf', type: 'application/pdf', extractedText: 'start\n\n[…middle of new.pdf left out here]\n\nend', extractionKey: 'users/u1/extractions/new.txt' };
    const messages = [
        { role: 'user', content: 'first', attachments: [older] },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'second', attachments: [newer] },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'now' },
    ];
    const texts = { 'users/u1/extractions/old.txt': 'OLD'.repeat(400), 'users/u1/extractions/new.txt': 'NEW'.repeat(400) };
    await hydrateHistoryAttachments(messages, { userId: 'u1', fileBudget: 1500, loadText: async (k) => texts[/** @type {'users/u1/extractions/old.txt'} */ (k)] });
    assert.ok(textOf(messages[2]).includes('NEWNEWNEW'), 'newest first');
    const oldText = textOf(messages[0]);
    assert.ok(!oldText.includes('OLDOLD'));
    assert.ok(oldText.includes('call read_file with name "old.pdf"'), 'the note names the tool that can read it');
    assert.ok(!oldText.includes('left out here]'), 'the stored marker is replaced');
});

test('a load failure falls back to the kept start and end', async () => {
    const messages = conversation();
    markPersistedSidecars(messages);
    await hydrateHistoryAttachments(messages, { userId: 'u1', loadText: async () => { throw new Error('down'); } });
    const text = textOf(messages[0]);
    assert.ok(text.startsWith('What is this document about?'));
    assert.ok(text.includes(FULL.slice(0, 100)));
    assert.ok(text.includes('read_file'));
});

test('a turn without the file tools does not point at them', async () => {
    const messages = conversation();
    markPersistedSidecars(messages);
    await hydrateHistoryAttachments(messages, { userId: 'u1', filesOnDemand: false, loadText: async () => { throw new Error('down'); } });
    const text = textOf(messages[0]);
    assert.ok(text.includes('is not shown here.]'));
    assert.ok(!text.includes('read_file'), 'a model without tools is not told to call one');
});

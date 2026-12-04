/**
 * memoryBlockScan: a memory block is scanned one note at a time and each
 * answer is remembered, so a chat turn pays only for the notes it has not seen.
 *
 * Run: cd server && node --test core/memory/memoryBlockScan.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { splitMemoryBlock, scanMemoryBlock, _resetMemoryScanCache } = require('./memoryBlockScan.mts');
const { formatMemoriesForPrompt } = require('../../stores/memoryPrompt');
const { buildUserIdentity } = require('./userIdentityContext');

const CATS = ['Person', 'Email'];
const THR = 0.7;
const NAMES = ['Ada Visser', 'Bram Smit', 'Noor'];

/** A detector that finds the NAMES, records what it was asked and names its engine. */
function detector({ engine = 'engine-1', degradeOn = null, absent = false } = {}) {
    const asked = [];
    const detectPii = async (text) => {
        asked.push(text);
        if (absent) return null;
        if (degradeOn && text.includes(degradeOn)) return { hasPii: false, entities: [], degraded: true, degradedReason: 'guard_unreachable: test' };
        const entities = [];
        for (const name of NAMES) {
            const at = text.indexOf(name);
            if (at >= 0) entities.push({ category: 'Person', label: 'Person', text: name, offset: at, length: name.length, confidence: 0.9 });
        }
        return { hasPii: entities.length > 0, entities, engineFingerprint: detectPii.engine };
    };
    detectPii.engine = engine;
    return { asked, detectPii };
}

const memories = (...contents) => contents.map((content) => ({ type: 'fact', content }));
const block = (...contents) => formatMemoriesForPrompt(memories(...contents));

test.beforeEach(() => _resetMemoryScanCache());

test('every piece is a literal slice of the block, and a note loses only its list marker', () => {
    const identity = buildUserIdentity({ displayName: 'Ada Visser', email: 'ada@example.test' });
    const text = '\n\n' + identity.text + formatMemoriesForPrompt([
        { type: 'person', content: 'Bram Smit is the accountant' },
        { type: 'fact', content: 'Noor lives upstairs' },
        { type: 'fact', content: 'Likes tea' },
    ], { searchToolAvailable: true });
    const pieces = splitMemoryBlock(text);
    for (const p of pieces) assert.strictEqual(text.slice(p.offset, p.offset + p.text.length), p.text);
    assert.deepStrictEqual(pieces.filter((p) => p.note).map((p) => p.text), ['Bram Smit is the accountant', 'Noor lives upstairs', 'Likes tea']);
    const rest = pieces.filter((p) => !p.note).map((p) => p.text);
    // In front of the block, its opening up to the first note, a heading
    // between two groups of notes, and the closing lines.
    assert.strictEqual(rest.length, 4);
    assert.ok(rest[0].includes('Ada Visser') && !rest[0].includes('<memories>'));
    assert.ok(rest[1].startsWith('<memories>') && rest[1].endsWith('### People'));
    assert.strictEqual(rest[2], '### Facts');
    assert.ok(rest[3].endsWith('</memories>') && rest[3].includes('memory_search'));
});

test('a text without a memories block stays one piece, list lines and line breaks included', () => {
    const text = 'Client: Ada\nVisser\n- Kerkstraat 12\n- 1234 AB Utrecht\n';
    assert.deepStrictEqual(splitMemoryBlock(text), [{ offset: 0, text: text.trim(), note: false }]);
    assert.deepStrictEqual(splitMemoryBlock(' \n'), []);
});

test('list lines in front of and behind the block are not notes', () => {
    const text = '- before the block\n' + block('Likes tea') + '- behind the block\n';
    const pieces = splitMemoryBlock(text);
    assert.deepStrictEqual(pieces.filter((p) => p.note).map((p) => p.text), ['Likes tea']);
    assert.strictEqual(pieces[0].text, '- before the block');
    assert.strictEqual(pieces.at(-1).text, '- behind the block');
});

test('the answer carries the block\'s own offsets and the found value', async () => {
    const { detectPii } = detector();
    const text = block('Bram Smit is the accountant', 'Call Noor on Friday');
    const r = await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(r.hasPii, true);
    assert.strictEqual(r.degraded, false);
    assert.deepStrictEqual(r.entities.map((e) => e.text), ['Bram Smit', 'Noor']);
    for (const e of r.entities) assert.strictEqual(text.slice(e.offset, e.offset + e.length), e.text);
});

test('the same block again asks nothing and answers the same', async () => {
    const { asked, detectPii } = detector();
    const text = block('Bram Smit is the accountant', 'Likes tea');
    const first = await scanMemoryBlock(text, CATS, THR, detectPii);
    const askedFirst = asked.length;
    assert.ok(askedFirst >= 3);
    const again = await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(asked.length, askedFirst);
    assert.deepStrictEqual(again.entities, first.entities);
});

test('another selection of notes asks only for the note that is new, wherever it stands', async () => {
    const { asked, detectPii } = detector();
    await scanMemoryBlock(block('Bram Smit is the accountant', 'Likes tea'), CATS, THR, detectPii);
    asked.length = 0;
    const text = block('Call Noor on Friday', 'Likes tea', 'Bram Smit is the accountant');
    const r = await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.deepStrictEqual(asked, ['Call Noor on Friday']);
    assert.deepStrictEqual(r.entities.map((e) => e.text), ['Noor', 'Bram Smit']);
    for (const e of r.entities) assert.strictEqual(text.slice(e.offset, e.offset + e.length), e.text);
});

test('a note that stands in the block twice is asked once and found twice', async () => {
    const { asked, detectPii } = detector();
    const r = await scanMemoryBlock(block('Call Noor', 'Call Noor'), CATS, THR, detectPii);
    assert.strictEqual(asked.filter((t) => t === 'Call Noor').length, 1);
    assert.strictEqual(r.entities.length, 2);
    assert.notStrictEqual(r.entities[0].offset, r.entities[1].offset);
});

test('another category list or threshold is another answer', async () => {
    const { asked, detectPii } = detector();
    const text = block('Call Noor');
    await scanMemoryBlock(text, CATS, THR, detectPii);
    const n = asked.length;
    await scanMemoryBlock(text, ['Person'], THR, detectPii);
    assert.strictEqual(asked.length, 2 * n);
    await scanMemoryBlock(text, CATS, 0.5, detectPii);
    assert.strictEqual(asked.length, 3 * n);
});

test('a piece the detector could not scan: degraded, the rest is still found, and it is asked again', async () => {
    const failing = detector({ degradeOn: 'tea' });
    const text = block('Bram Smit is the accountant', 'Likes tea');
    const r = await scanMemoryBlock(text, CATS, THR, failing.detectPii);
    assert.strictEqual(r.degraded, true);
    assert.match(r.degradedReason, /guard_unreachable/);
    assert.deepStrictEqual(r.entities.map((e) => e.text), ['Bram Smit']);

    const healthy = detector();
    const again = await scanMemoryBlock(text, CATS, THR, healthy.detectPii);
    assert.deepStrictEqual(healthy.asked, ['Likes tea']);
    assert.strictEqual(again.degraded, false);
});

test('no detector installed: null, as for a whole text', async () => {
    const { asked, detectPii } = detector({ absent: true });
    assert.strictEqual(await scanMemoryBlock(block('Call Noor', 'Likes tea', 'Likes coffee'), CATS, THR, detectPii), null);
    assert.ok(asked.length <= 2, 'the scan ends at the first piece that says so');
});

test('an answer that does not name its engine is not remembered', async () => {
    const { asked, detectPii } = detector({ engine: null });
    const text = block('Call Noor');
    await scanMemoryBlock(text, CATS, THR, detectPii);
    const n = asked.length;
    await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(asked.length, 2 * n);
});

test('once another engine answers, what the previous one said is asked again', async () => {
    const { asked, detectPii } = detector();
    const text = block('Call Noor', 'Likes tea');
    await scanMemoryBlock(text, CATS, THR, detectPii);
    const n = asked.length;

    detectPii.engine = 'engine-2';
    asked.length = 0;
    await scanMemoryBlock(block('Call Noor', 'Likes tea', 'Likes coffee'), CATS, THR, detectPii);
    assert.deepStrictEqual(asked, ['Likes coffee'], 'nothing told us yet that the engine changed');

    asked.length = 0;
    await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(asked.length, n, 'every piece of the old engine is asked again');

    asked.length = 0;
    await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.deepStrictEqual(asked, []);
});

test('an answer is kept for eight hours by default', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 5, 9) });
    const { asked, detectPii } = detector();
    const text = block('Call Noor');
    await scanMemoryBlock(text, CATS, THR, detectPii);
    const n = asked.length;
    t.mock.timers.tick(7 * 60 * 60 * 1000);
    await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(asked.length, n);
    t.mock.timers.tick(61 * 60 * 1000);
    await scanMemoryBlock(text, CATS, THR, detectPii);
    assert.strictEqual(asked.length, 2 * n);
});

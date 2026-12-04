// @typecheck
/**
 * The selection block leads the person's own message (./selectionFirst.mts). Replay: a deck turn ended with a
 * question about the logo on slide 1; the next turn selected the title of slide 1 with "maak dit korter". The block
 * sat in the per-turn system block, which a hosted adapter lifts into the system prompt, and the model answered the
 * earlier question. Now the last user message starts with the block, and nothing else in the request changes.
 *
 * Run: cd server && node --test usecases/ai/directChat/selectionFirst.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { putSelectionFirst, PERSON_HEADING } = require('./selectionFirst.mts');
const ClaudeProvider = require('../../../core/providers/claude');

const BLOCK = '\n\n## Selected in the file panel\n"This", "it" and a wish naming no place mean these items.\nSelection (Deck.pptx v3 = latest; shapes):\ns1/2 title "Geschiedenis van AI"';

function turn() {
    return [
        { role: 'system', content: 'stable prompt' },
        { role: 'system', content: 'per-turn block' },
        { role: 'user', content: 'zet dit logo als achtergrond op alle dia\'s' },
        { role: 'assistant', content: 'Zal ik er een wit vlak achter zetten?' },
        { role: 'user', content: 'maak dit korter' },
    ];
}

test('replay: the selection is the first thing of the person\'s message, not a line of the system prompt', () => {
    const messages = turn();
    assert.equal(putSelectionFirst(messages, BLOCK), true);
    const last = /** @type {string} */ (messages[4].content);
    assert.ok(last.startsWith('## Selected in the file panel\n'), last);
    assert.ok(last.endsWith(`s1/2 title "Geschiedenis van AI"\nReply in Dutch, the language of the person's message below; this block is in English only for you.\n\n${PERSON_HEADING}\nmaak dit korter`), last);
    assert.deepEqual(messages.slice(0, 4), turn().slice(0, 4), 'the prompt and the earlier exchange stay as they were');
    const system = new ClaudeProvider().extractSystem(messages);
    assert.ok(!JSON.stringify(system).includes('Selected in the file panel'), 'the system prompt the model reads holds no selection');
});

test('a message with attachments gets the block as its first part; no block, no user message: nothing changes', () => {
    const parts = [{ type: 'text', text: 'maak dit korter' }, { type: 'image', source: {} }];
    const withParts = [{ role: 'user', content: [...parts] }];
    assert.equal(putSelectionFirst(withParts, BLOCK), true);
    const content = /** @type {any[]} */ (withParts[0].content);
    assert.equal(content.length, 3);
    assert.ok(content[0].text.startsWith('## Selected in the file panel'));
    assert.deepEqual(content.slice(1), parts);
    const plain = turn();
    assert.equal(putSelectionFirst(plain, null), false);
    assert.equal(putSelectionFirst(plain, '  '), false);
    assert.deepEqual(plain, turn());
    assert.equal(putSelectionFirst([{ role: 'system', content: 'x' }], BLOCK), false);
});

test('replay: a Dutch request under the English selection block is answered in Dutch (the block says whose language counts)', () => {
    // A pptx edit with one bullet selected was answered in English: the user message the model read was mostly the block.
    const messages = turn();
    putSelectionFirst(messages, BLOCK);
    const last = /** @type {string} */ (messages[4].content);
    assert.ok(last.includes('Reply in Dutch, the language of the person\'s message below; this block is in English only for you.'), last);
    const english = [{ role: 'user', content: 'make this shorter please, and keep the tone' }];
    putSelectionFirst(english, BLOCK);
    assert.ok(/** @type {string} */ (english[0].content).includes('Reply in the language of the person\'s message below; this block is in English only for you.'));
    const parts = [{ role: 'user', content: [{ type: 'text', text: 'maak dit korter en zet het in de titel' }] }];
    putSelectionFirst(parts, BLOCK);
    assert.ok(/** @type {any[]} */ (parts[0].content)[0].text.includes('Reply in Dutch'), 'the language is read from the text parts too');
});

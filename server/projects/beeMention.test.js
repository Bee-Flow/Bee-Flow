/**
 * Mentioning Bee in a team chat or a comment thread: `@Bee` is the name the
 * screens teach, `@ai` and `@assistant` keep working (old habits and stored
 * messages), and an e-mail address or a longer word never counts.
 *
 * Run: cd server && node --test projects/beeMention.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { mentionsBee, BEE_MENTION_NAMES } = require('./beeMention.mts');

test('@Bee, @ai and @assistant are mentions, in any case and next to punctuation', () => {
    for (const yes of ['@Bee help', '@bee what now?', 'what now, @BEE?', '(@Bee) check', '@bee: summarise',
        '@ai help', 'what now, @AI?', '@assistant: summarise', '(@ai) check', 'hey @Assistant!', 'line one\n@Bee']) {
        assert.equal(mentionsBee(yes), true, yes);
    }
});

test('an address, a longer word, a hyphenated name or a double @ is not a mention', () => {
    for (const no of ['mail me@bee.example', 'mail me@ai.example', '@beekeeper here', '@aim high', '@ai-team standup',
        '@bee-team', 'email@assistant.io', 'bee please', 'ai please', '@@bee', '@@ai', '', '@', 'a @ b']) {
        assert.equal(mentionsBee(no), false, no);
    }
});

test('anything that is not text is no mention', () => {
    assert.equal(mentionsBee(null), false);
    assert.equal(mentionsBee(undefined), false);
    assert.equal(mentionsBee(42), false);
});

test('Bee is the first name; the old names stay accepted', () => {
    assert.deepEqual([...BEE_MENTION_NAMES], ['bee', 'ai', 'assistant']);
});

'use strict';
/**
 * The topic code_components tells the builder how to talk while it writes code: in the user's
 * language, one whole sentence per message (two messages never run together), and nothing about
 * a red build it fixes on the way.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderPrompt/codeTopic.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderCodeTopic } = require('./codeTopic.mts');

test('the builder narrates in the user\'s language, sentence by sentence, without its own intermediate red builds', () => {
    const topic = renderCodeTopic();
    const telling = topic.slice(topic.indexOf('TELLING THE USER:'));
    assert.ok(telling.length > 'TELLING THE USER:'.length, 'the topic has a part on what the builder tells the user');
    assert.match(telling, /edits change the draft only/);
    assert.match(telling, /Never say it is live or published/);
    assert.match(telling, /in the user's language/);
    assert.match(telling, /ends with a full stop and starts on a new line/);
    assert.match(telling, /red build you fix yourself on the way is not news: never mention it/);
    assert.match(telling, /no tool names, file paths, TypeScript codes or build ids/);
});

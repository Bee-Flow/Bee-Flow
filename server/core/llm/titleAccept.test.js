/**
 * What a title model wrote is a title only when it names the topic: a sentence that answers the conversation or
 * talks about the title task, a language tag in brackets and anything longer than 60 characters are not, and the
 * call sends the first exchange as quoted text.
 *
 * Run: cd server && node --test core/llm/titleAccept.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rejectedTitle, titleRequest, MAX_TITLE_CHARS } = require('./titleAccept.mts');
const llmClient = require('./llmClient');

test('short topic titles are accepted', () => {
    for (const title of ['Hulp bij btw-aangifte', 'Offerte opmaak', 'Kwartaaloverzicht Q3', 'Wat kan dit?', 'Voltaris B.V. offerte', 'React Bug Fix']) {
        assert.equal(rejectedTitle(title), false, title);
    }
});

test('an answer to the conversation, a sentence about the task and a language tag are rejected', () => {
    const rejected = [
        'Goedemorgen. Ik kan de title generator-taak hier alleen uitvoeren, dus ik kan de',
        'Wat kan dit (Dutch)',
        'Offerte opmaak [NL]',
        'I cannot name this chat',
        'Ik maak een titel',
        'Here is a title for the chat.',
        'Title: Offerte opmaak',
        'Brief netjes opmaken.',
        'x'.repeat(MAX_TITLE_CHARS + 1),
        '',
    ];
    for (const title of rejected) assert.equal(rejectedTitle(title), true, title);
});

test('the sanitiser turns a rejected title into "New Chat", so the chat keeps its first words', () => {
    assert.equal(llmClient._sanitiseTitle('Goedemorgen. Ik kan de title generator-taak hier alleen uitvoeren, dus ik kan de…'), 'New Chat');
    assert.equal(llmClient._sanitiseTitle('Wat kan dit (Dutch)'), 'New Chat');
    assert.equal(llmClient._sanitiseTitle('Offerte opmaak'), 'Offerte opmaak');
});

test('the title call sends its own instruction and the conversation as quoted text', () => {
    const msgs = llmClient._buildTitleMessages('User: Goedemorgen\nAssistant: Goedemorgen! Waarmee kan ik helpen?', undefined, 1600);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, 'system');
    const asked = String(msgs[1].content);
    assert.ok(asked.startsWith('Name the conversation quoted below.'), asked);
    assert.ok(asked.includes('<conversation>\nUser: Goedemorgen\nAssistant: Goedemorgen! Waarmee kan ik helpen?\n</conversation>'), asked);
    assert.equal(titleRequest('a'), msgs[1].content.split('<conversation>')[0] + '<conversation>\na\n</conversation>');
});

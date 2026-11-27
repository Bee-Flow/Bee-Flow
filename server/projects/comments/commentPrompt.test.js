/**
 * The prompt of the AI in a comment thread (./commentPrompt.js) calls it by
 * the name the screens use: "Bee", and still says it is an AI assistant.
 *
 * Run: cd server && node --test projects/comments/commentPrompt.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { ASSISTANT_NAME, buildThreadText, buildCommentSystemPrompt } = require('./commentPrompt');

test('the model is Bee, the AI assistant in the thread', () => {
    const system = buildCommentSystemPrompt({ project: { name: 'Move' } });
    assert.match(system, /^You are Bee, the AI assistant in a comment thread on a page, notebook or document/);
});

test('its own earlier answers are under [Bee] in the thread', () => {
    assert.equal(ASSISTANT_NAME, 'Bee');
    const thread = buildThreadText([
        { author: 'Ann', text: 'Is this right?' },
        { author: ASSISTANT_NAME, text: 'Yes.' },
        { author: 'Ann', text: 'Thanks, and the date?' },
    ], 'Ann');
    assert.match(thread, /your own earlier answers appear as \[Bee\]\./);
    assert.match(thread, /\[Bee\]: Yes\./);
});

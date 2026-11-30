/**
 * The prompt of the project-chat assistant (./chatPromptParts.js) calls it by
 * the name the screens use: "Bee". An agent on the chat keeps its own name.
 *
 * Run: cd server && node --test projects/chatPromptParts.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { ASSISTANT_NAME, buildTranscript, buildSystemPrompt } = require('./chatPromptParts');
const { BEE_MENTION_NAMES } = require('./beeMention.mts');

const PROJECT = { name: 'Move' };
const LINES = [{ author: 'Ann', text: 'When do we move?' }];

test('the name in the prompt is the name people mention', () => {
    assert.equal(ASSISTANT_NAME, 'Bee');
    assert.equal(BEE_MENTION_NAMES[0], ASSISTANT_NAME.toLowerCase(), '@Bee is the first name the mention accepts');
});

test('without an agent the model is Bee, an AI assistant, and its earlier answers are under [Bee]', () => {
    const system = buildSystemPrompt({ project: PROJECT, persona: null, knowledge: '', tokenAddendum: '' });
    assert.match(system, /^You are Bee, the AI assistant taking part in a team chat\./);
    const transcript = buildTranscript(LINES, { askerName: 'Ann', persona: null });
    assert.match(transcript, /your own earlier answers appear as \[Bee\]\./);
});

test('an agent on the chat keeps its own name, and is still said to be an AI assistant', () => {
    const persona = { name: 'Planner', systemPrompt: 'Plan things.' };
    const system = buildSystemPrompt({ project: PROJECT, persona, knowledge: '', tokenAddendum: '' });
    assert.match(system, /^You are "Planner", taking part in a team chat as its AI assistant\./);
    assert.doesNotMatch(system, /Bee/);
    const transcript = buildTranscript(LINES, { askerName: 'Ann', persona });
    assert.match(transcript, /your own earlier answers appear as \[Planner\]\./);
});

test('an automatic answer is Bee too', () => {
    const system = buildSystemPrompt({ project: PROJECT, persona: null, knowledge: '', tokenAddendum: '', auto: { reasonText: 'a question went unanswered' } });
    assert.match(system, /^You are Bee, the AI assistant taking part in a team chat\./);
    assert.match(system, /Nobody asked you/);
});

// @typecheck
/**
 * Chat titles follow the language of the person chatting: the language rule is
 * in every title prompt, an admin-edited one included.
 *
 * Run: node --test core/llm/llmClient.titleLanguage.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const llmClient = require('./llmClient');

test('the default and an admin-edited title prompt both ask for the user\'s language', () => {
    for (const systemPrompt of [undefined, 'You name chats. Maximum 3 words.']) {
        const msgs = llmClient._buildTitleMessages('Hoi, hoe gaat het?', systemPrompt);
        assert.ok(msgs, 'messages built');
        assert.match(String(msgs[0].content), /same language as the user's messages/);
    }
});

test('a title is written with the capitals of its language: sentence case outside English', () => {
    for (const systemPrompt of [undefined, 'You name chats. Maximum 3 words.']) {
        const msgs = llmClient._buildTitleMessages('Maak de titelslide pakkender', systemPrompt);
        assert.match(String(msgs?.[0].content), /sentence case/);
        assert.match(String(msgs?.[0].content), /Titelslide aanpassen/);
    }
});

'use strict';
/**
 * The title of a chat as a person reads it outside the chat list: a chat nobody named is "new chat" in their
 * language (core/conversation/shownChatTitle.mts), never the store's English placeholder.
 *
 * Run: cd server && node --test core/conversation/shownChatTitle.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { shownChatTitle } = require('./shownChatTitle.mts');

test('the placeholder in the person\'s language; a real title as it is', async () => {
    const nl = await import('../../i18n/defaults/nl/chat_titles.json', { with: { type: 'json' } });
    const getStrings = async () => nl.default.translations;
    assert.equal(await shownChatTitle('New Chat', 'nl', { getStrings }), 'Chat zonder titel');
    assert.equal(await shownChatTitle('', 'nl', { getStrings }), 'Chat zonder titel');
    assert.equal(await shownChatTitle('New Chat', 'en', { getStrings: async () => ({}) }), 'Untitled chat');
    assert.equal(await shownChatTitle('Brief netter', 'nl', { getStrings }), 'Brief netter');
});

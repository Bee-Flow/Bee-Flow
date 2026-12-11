// @typecheck
'use strict';

/**
 * The tool hint lines of the three office builders (./toolHintFamilies.js) say
 * what the system prompt, the tool descriptions and builderGuard say: in a chat
 * the file shows as a card (no link to write), and a file the person attached
 * is changed with office_edit, never rebuilt with the builder.
 *
 * Run: cd server && node --test core/integrations/toolHintFamilies.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { familyLines } = require('./toolHintFamilies');

/** @param {string} name */
const lineFor = (name) => {
    const lines = familyLines([{ function: { name } }]);
    assert.equal(lines.length, 1, `one hint line for ${name}`);
    return lines[0];
};

for (const name of ['create_presentation', 'create_word_document', 'create_spreadsheet']) {
    test(`${name}: the card carries the file, so the hint asks for no link in the reply`, () => {
        const line = lineFor(name);
        assert.doesNotMatch(line, /download link you must put in your reply/);
        assert.match(line, /card with Open and Download, so write no link there/);
    });

    test(`${name}: a file the person attached is changed with office_edit, never rebuilt`, () => {
        const line = lineFor(name);
        assert.doesNotMatch(line, /hand back an uploaded/);
        assert.match(line, /attached is changed with office_edit, never rebuilt/);
    });
}

/** @param {string[]} names */
const mailLine = (names) => {
    const lines = familyLines(names.map((name) => ({ function: { name } })));
    assert.equal(lines.length, 1, `one hint line for ${names.join(', ')}`);
    return lines[0];
};

test('Outlook set to "drafts": the line names drafts and does not call the mailbox read-only or promise sending', () => {
    const line = mailLine(['outlook_search', 'outlook_read', 'outlook_list_recent', 'outlook_create_draft']);
    assert.doesNotMatch(line, /read-only/);
    assert.match(line, /draft/);
    assert.doesNotMatch(line, /compose|sent directly/);
});

test('Outlook with reply-in-thread but no compose: the reply is named, sending new mail is not', () => {
    const line = mailLine(['outlook_search', 'outlook_read', 'outlook_create_draft', 'outlook_reply_in_thread']);
    assert.doesNotMatch(line, /read-only/);
    assert.match(line, /reply in/);
    assert.doesNotMatch(line, /compose/);
});

test('Outlook with only reading tools is read-only; with compose it can send', () => {
    assert.match(mailLine(['outlook_search', 'outlook_read']), /read-only/);
    const full = mailLine(['outlook_search', 'outlook_read', 'outlook_compose', 'outlook_create_draft', 'outlook_reply_in_thread']);
    assert.match(full, /compose/);
    assert.match(full, /sent directly/);
});

test('Gmail set to "drafts": the line does not promise compose or send', () => {
    const line = mailLine(['gmail_search', 'gmail_read', 'gmail_create_draft']);
    assert.doesNotMatch(line, /compose|sent directly/);
    assert.match(line, /draft/);
    assert.match(mailLine(['gmail_search', 'gmail_read']), /read-only/);
    assert.match(mailLine(['gmail_search', 'gmail_compose', 'gmail_create_draft']), /compose.*sent directly/);
});

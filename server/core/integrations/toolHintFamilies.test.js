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

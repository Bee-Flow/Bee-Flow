'use strict';
/**
 * The refusal of a document tool for a document outside the chat's scope names the files the chat holds
 * (documentScopeRefusal.mts), so the model reads them with the file tools instead of asking the person again.
 *
 * Run: cd server && node --test integrations/documentScopeRefusal.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { notSharedFor } = require('./documentScopeRefusal.mts');
const { NOT_SHARED } = require('../core/documents/aiDocumentScope');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');

test('a chat without files gets the plain refusal', () => {
    assert.equal(notSharedFor({}, 'u1'), NOT_SHARED);
    assert.equal(notSharedFor({ chatFiles: [], officeFiles: createOfficeTurnFiles() }, 'u1'), NOT_SHARED);
});

test('the earlier files and this turn\'s uploads are named once each; pictures are not', () => {
    const chatFiles = collectChatFiles([
        { role: 'user', content: 'a', attachments: [
            { name: 'Bankafschriften.xlsx', extractedText: '[Spreadsheet: Bankafschriften.xlsx]\n---\nx\n---' },
            { name: 'foto.png', type: 'image/png', storageKey: 'users/u1/uploads/foto.png' },
        ] },
        { role: 'user', content: 'b', attachments: [{ name: 'Bankafschriften.xlsx', extractedText: '[Spreadsheet: Bankafschriften.xlsx]\n---\ny\n---' }] },
    ], 'u1');
    const officeFiles = createOfficeTurnFiles(() => [{ name: 'Mutaties.xlsx', extractedText: '[Spreadsheet: Mutaties.xlsx]\n---\nz\n---' }]);
    const out = notSharedFor({ chatFiles, officeFiles }, 'u1');
    assert.match(out, /has not been shared with this chat/);
    assert.match(out, /\("Bankafschriften\.xlsx", "Mutaties\.xlsx"\)/);
    assert.doesNotMatch(out, /foto\.png/);
});

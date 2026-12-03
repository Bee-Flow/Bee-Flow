/**
 * What a stored file downloads as (routes/storageProxy.js): the person's file name, not the stamp the
 * storage key carries; a ?name= the card asks for wins (a version of a file is saved as
 * "Brief (versie 2).docx"). Images and PDFs stay inline.
 *
 * Run: cd server && node --test routes/storageProxy.downloadName.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-session-secret-0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');
const { useLocalStorage } = require('../testUtils/localStorage');
const router = require('./storageProxy');

const storage = useLocalStorage();
const DOCX = 'users/me/documents/1796247207565_7e2d97_Brief-netjes.docx';
const PPTX = 'users/me/uploads/upload_1796247171294_1430ff16_Geschiedenis-van-AI.pptx';
const PNG = 'users/me/images/photo.png';

let server;
let port;

test.before(async () => {
    await storage.ready();
    await storage.put(DOCX, 'a', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    await storage.put(PPTX, 'b', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    await storage.put(PNG, 'c', 'image/png');
    const app = express();
    app.use((req, _res, next) => { req.session = { user: { id: 'me' } }; next(); });
    app.use('/api/storage', router);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    storage.close();
});

/** @param {string} path */
function disposition(path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.headers['content-disposition']));
        }).on('error', reject);
    });
}

const url = (key, query = '') => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}${query}`;

test('a download carries the name without the storage stamp', async () => {
    assert.match(String(await disposition(url(DOCX))), /^attachment; filename="Brief-netjes\.docx"; filename\*=UTF-8''Brief-netjes\.docx$/);
    assert.match(String(await disposition(url(PPTX))), /filename="Geschiedenis-van-AI\.pptx"/);
});

test('the name the card asks for is the one saved', async () => {
    const header = String(await disposition(url(DOCX, `?name=${encodeURIComponent('Brief-netjes (versie 2).docx')}`)));
    assert.match(header, /filename="Brief-netjes \(versie 2\)\.docx"/);
    assert.ok(header.endsWith(`filename*=UTF-8''${encodeURIComponent('Brief-netjes (versie 2).docx')}`));
});

test('a picture still opens inline', async () => {
    assert.strictEqual(await disposition(url(PNG, '?name=x.png')), 'inline');
});

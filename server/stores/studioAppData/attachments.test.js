'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pg, close, init } = require('../../testUtils/pgliteDataModelSaver').pgliteDataModelSaver();
const store = require('./attachments');
const app = 'app-docs';
const owner = 'builder';

before(async () => {
    await init();
    await pg.query('INSERT INTO studio_apps (id, user_id, name) VALUES ($1, $2, $3)', [app, owner, 'Files']);
});
after(close);

const fresh = (author) => store.addAttachment(app, owner, { scanned: true, ...author });
const read = (file, id) => store.getAttachment(file.id, app, owner, undefined, id);
const discard = (file, actor) => store.discardPendingUpload(file.id, app, owner, file.uploadRevision, actor);

test('the uploader proof stays in the ledger and a public visitor never owns a signed-in upload', async () => {
    const file = await fresh({ uploadedByUser: 'writer' });
    const mine = await read(file, 'writer');
    assert.equal(mine.isOwnUpload, true);
    assert.equal((await read(file, 'another')).isOwnUpload, false);
    assert.equal((await store.getAttachment(file.id, app, owner, 'writer')).isVisitorUpload, false);
    assert.equal(Object.keys(mine).some(key => key.startsWith('uploadedBy')), false);
    assert.equal(await discard(mine, { visitorId: 'writer' }), false);
    assert.equal(await discard(mine, { userId: 'another' }), false);
    assert.equal(await discard(mine, { userId: 'writer' }), true);
    assert.equal(await store.reserveUploads([file.id], app, owner), false);
});

test('transaction uploads retain their checksum but have a private object per ledger row', async () => {
    const { buildStudioAppAttachmentKey: key } = require('../storageStore');
    const sha = 'a'.repeat(64);
    const shared = await fresh({ uploadedByUser: owner, sha256: sha });
    const upload = () => fresh({ uploadedByUser: owner, sha256: sha, isolatedObject: true });
    const a = await upload();
    const b = await upload();
    const name = file => key(owner, app, file.sha256, file.id);
    assert.equal(a.sha256, sha);
    assert.equal(name(shared), key(owner, app, sha));
    assert.equal(name(a), name(await read(a, owner)));
    const prefix = `studio-apps/${owner}/${app}/attachments/`;
    assert.ok(name(a).startsWith(prefix));
    assert.equal(name(a).slice(prefix.length), a.id);
    assert.match(a.id, /^txf_/);
    assert.equal(new Set([name(shared), name(a), name(b)]).size, 3);
    assert.equal(await store.countAttachmentsBySha(app, owner, sha), 1);
    assert.equal(await store.countAttachmentsBySha(app, owner, sha, a.id), 1);
    assert.equal(await store.countAttachmentsBySha(app, 'other', sha, a.id), 0);
    assert.equal(await discard(await read(a, owner), { userId: owner }), true);
    assert.equal(await store.countAttachmentsBySha(app, owner, sha, a.id), 0);
    assert.equal(await store.countAttachmentsBySha(app, owner, sha, b.id), 1);
    assert.equal(await store.countAttachmentsBySha(app, owner, sha), 1);
});

test('both overlapping and completed associations invalidate a discard checked before the association', async () => {
    const actor = { visitorId: 'anon:form' };
    const file = await fresh({ uploadedByVisitor: actor.visitorId });
    const reread = () => store.getAttachment(file.id, app, owner, actor.visitorId);
    const before = await reread();
    assert.equal(before.isVisitorUpload, true);
    assert.equal(await store.reserveUploads([file.id], app, owner), true);
    const during = await reread();
    assert.equal(await discard(during, actor), false);
    assert.equal(await store.reserveUploads([file.id], app, owner), true);
    await store.releaseUploads([file.id], app, owner);
    assert.equal(await discard(await reread(), actor), false, 'a second writer is still saving');
    await store.releaseUploads([file.id], app, owner);
    assert.equal(await discard(before, actor), false, 'a link changed after the read');
    assert.equal(await discard(during, actor), false, 'a link completed after the read');
    assert.equal(await discard(await reread(), actor), true, 'a new check can discard the unused file after a rollback');
});

test('an all-or-nothing reservation never touches an upload belonging to a different app or a partial set', async () => {
    const mine = await fresh({ uploadedByUser: owner });
    const original = await read(mine, owner);
    assert.equal(await store.reserveUploads([mine.id], app, 'other'), false);
    assert.equal(await store.reserveUploads([mine.id], 'elsewhere', owner), false);
    assert.equal(await store.reserveUploads([mine.id, 'missing'], app, owner), false);
    assert.equal(await discard(original, { userId: owner }), true);
});

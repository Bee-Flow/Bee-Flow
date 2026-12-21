'use strict';

/** The actual core ledger on PGlite and independent app rows on SQLite. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { pg, close, init } = require('../testUtils/pgliteDataModelSaver').pgliteDataModelSaver();
const { useSqliteAppStores } = require('../testUtils/sqliteAppStores.testkit');
const { MODEL, tableOf, seedWorld, sqliteEngineOn } = require('../testUtils/columnRightsWorlds.testkit');
const rows = useSqliteAppStores(test);
const store = require('../stores/studioAppData/attachments');
const { withRecordUploads } = require('./recordUploads.mts');
const { discardUpload } = require('./attachmentAccess');
const { actionFile } = require('./actionFileAccess.mts');
const app = { id: 'app-pending', userId: 'owner-1' };
const writer = { id: 'staff-1', role: 'staffer' };
const actor = { userId: writer.id };
const table = tableOf('staff');
const write = (viewer, values, callback) => withRecordUploads(app, { viewer, model: MODEL }, [{ table, values }], callback);
const pending = (id = writer.id) => store.addAttachment(app.id, app.userId, { scanned: true, uploadedByUser: id });
const read = file => store.getAttachment(file.id, app.id, app.userId, undefined, writer.id);
const discard = upload => discardUpload(app, upload, actor, MODEL);

test.before(async () => {
    await init();
    await pg.query('INSERT INTO studio_apps (id, user_id, name) VALUES ($1, $2, $3)', [app.id, app.userId, 'Pending']);
    await seedWorld(sqliteEngineOn(rows), 'A');
});
test.after(async () => { rows.close(); await close(); });

test('an overlapping discard waits out the write and the saved record protects its file', async () => {
    const file = await pending();
    const before = await read(file);
    const photo = [{ fileId: file.id, kind: 'studio_attachment' }];
    const changes = await write(writer, { photo }, async () => {
        assert.equal(await discard(before), false);
        assert.equal(await discard(await read(file)), false);
        return rows.prepare('UPDATE "staff" SET photo = ? WHERE id = ?').run(JSON.stringify(photo), 's1').changes;
    });
    assert.equal(changes, 1);
    assert.equal(await discard(await read(file)), false);
    assert.equal((await actionFile(app, file.id, { viewer: writer }, MODEL)).id, file.id);
    // When the association moves to a protected field, the uploader can no
    // longer rely on a prior upload to read it or attach it to a visible row.
    rows.prepare('UPDATE "staff" SET contract = photo, photo = NULL WHERE id = ?').run('s1');
    assert.equal(await actionFile(app, file.id, { viewer: writer }, MODEL), null);
    await assert.rejects(() => write(writer, { photo }, assert.fail), { code: 'attachment_unavailable' });
    assert.equal(await discard(await read(file)), false);
});

test('a failed write releases its reservation but invalidates earlier delete decisions', async () => {
    const file = await pending();
    const before = await read(file);
    await assert.rejects(() => write(writer, { photo: [{ fileId: file.id }] }, async () => {
        throw new Error('transaction rolled back');
    }), /rolled back/);
    assert.equal(await discard(before), false);
    assert.equal(await discard(await read(file)), true);
});

test('new and legacy references all require permission, even in a batch', async () => {
    const own = await pending();
    const other = await pending('staff-2');
    const changes = [{ table, rows: [
        { photo: [{ fileId: own.id }] },
        { photo: JSON.stringify([{ attachmentId: other.id }]) },
    ] }];
    await assert.rejects(() => withRecordUploads(app, { viewer: writer, model: MODEL }, changes, assert.fail), { code: 'attachment_unavailable' });
    assert.equal(await discard(await read(own)), true);
    assert.equal(await discard(await read(other)), false);
});

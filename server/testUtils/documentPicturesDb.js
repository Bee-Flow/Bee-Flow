// @typecheck strict
'use strict';

/**
 * The document store on a real Postgres (PGlite behind db.js) for the tests of a designed document's pictures:
 * the users table with the given people, the store's own schema, and a photo-like and a logo-like picture.
 *
 *   const db = useDocumentPicturesDb([['ann', 'org1'], ['olga', 'org2']], { photo: [1200, 800], logo: [900, 300] });
 *   test.after(db.close);
 *   before(async () => { const { photo, logo } = await db.ready(); ... });   // db.pg, db.store
 *
 * The set-up runs once, from its own `before` or from the first `ready()`: the file's top-level `before` hooks do not
 * wait for each other.
 */

const { before } = require('node:test');
const { usePglitePool } = require('./pglitePool');
const { photoPng, logoPng } = require('./pictureFixtures');

/**
 * @param {Array<[string, string]>} users  id and organisation of each person
 * @param {{ photo: [number, number], logo: [number, number] }} sizes
 */
function useDocumentPicturesDb(users, sizes) {
    const { pg, close } = usePglitePool();
    // Required after the pool: db.js is the PGlite pool from here on.
    const store = require('../stores/documentStore');
    /** @type {Promise<{ photo: Buffer, logo: Buffer }> | null} */
    let setUp = null;
    const ready = () => {
        setUp = setUp || (async () => {
            await pg.exec('CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT)');
            for (const [id, org] of users) await pg.query('INSERT INTO users VALUES ($1, $2)', [id, org]);
            await store.initDB();
            return { photo: await photoPng(...sizes.photo), logo: await logoPng(...sizes.logo) };
        })();
        return setUp;
    };
    before(ready);
    return { pg, close, store, ready };
}

module.exports = { useDocumentPicturesDb };

// @typecheck strict
/**
 * One set-up for the tests of files in the Documents library (stores/document/libraryFiles.mts): the document store
 * on PGlite with two people of one organisation and one of another, a project, an object store in memory, and the
 * encryption policy and keys as fixtures (stores/lib/documentCrypto.js keySources). The policy tier is changed with
 * `setTier`; `asPerson` runs code as a signed-in person whose zero-knowledge key is loaded.
 *
 *   const kit = useLibraryFileKit();     // at the top of a test file: registers before/after
 *   const doc = await kit.store.libraryFiles.addFile({ userId: 'ann', title: 'Offer.docx', versions: [kit.version(bytes)], origin: { kind: 'upload' } });
 */

'use strict';

const { before, after, afterEach } = require('node:test');
const crypto = require('node:crypto');
const { usePglitePool } = require('./pglitePool');
const { makeSwaps } = require('./swaps');

/** An object store in memory, in the shape stores/storageStore.js has. */
function memoryStorage() {
    /** @type {Map<string, Buffer>} */
    const objects = new Map();
    return {
        objects,
        isAvailable: () => true,
        uploadFile: async (/** @type {string} */ key, /** @type {Buffer} */ buffer) => { objects.set(key, Buffer.from(buffer)); },
        streamFile: async (/** @type {string} */ key) => {
            const bytes = objects.get(key);
            if (!bytes) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
            return { stream: (async function* () { yield bytes; })(), contentLength: bytes.length };
        },
        deleteFile: async (/** @type {string} */ key) => { objects.delete(key); },
        deletePrefix: async (/** @type {string} */ prefix) => { for (const key of [...objects.keys()]) if (key.startsWith(prefix)) objects.delete(key); },
        buildProxyUrl: (/** @type {string} */ key) => `/api/storage/file/${key}`,
        buildKey: (/** @type {string} */ userId, /** @type {string} */ category, /** @type {string} */ name) => `users/${userId}/${category}/${name}`,
    };
}

function useLibraryFileKit() {
    const { pg, close } = usePglitePool();
    const store = require('../stores/documentStore');
    const contentCrypto = require('../stores/lib/documentCrypto');
    const objects = require('../stores/document/libraryFileObjects.mts');
    const projectRole = require('../stores/lib/projectRole');
    const { swap, restore } = makeSwaps();
    const keys = { user: crypto.randomBytes(32), org: crypto.randomBytes(32), session: crypto.randomBytes(32) };
    const storage = memoryStorage();
    const state = { tier: 'none', roles: /** @type {Record<string, string>} */ ({ 'p1:ann': 'owner', 'p1:ben': 'editor', 'p1:cas': 'viewer' }) };

    before(async () => {
        await pg.exec(`
            CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, "organizationId" TEXT, username TEXT, "displayName" TEXT);
            CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, "organizationId" TEXT, name TEXT);
            CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '');
            INSERT INTO users (id, "organizationId") VALUES ('ann','org1'), ('ben','org1'), ('cas','org1'), ('eve','org2') ON CONFLICT DO NOTHING;
            INSERT INTO projects VALUES ('p1','ann','org1') ON CONFLICT DO NOTHING;
        `);
        await store.initDB();
        swap(contentCrypto.keySources, 'policy', async () => ({ enabled: state.tier !== 'none', tier: state.tier }));
        swap(contentCrypto.keySources, 'userKey', async () => keys.user);
        swap(contentCrypto.keySources, 'orgKey', async () => keys.org);
        swap(objects.objectSeams, 'storage', () => storage);
        swap(projectRole.lookup, 'roleOf', async (/** @type {string} */ userId, /** @type {string} */ projectId) => state.roles[`${projectId}:${userId}`] || null);
    });
    afterEach(() => { state.tier = 'none'; });
    after(async () => { restore(); await close(); });

    return {
        pg, store, storage, keys, state,
        get files() { return store.libraryFiles; },
        setTier: (/** @type {string} */ tier) => { state.tier = tier; },
        /** Run `fn` as `userId`, signed in, with the zero-knowledge key loaded. */
        asPerson: (/** @type {string} */ userId, /** @type {() => Promise<any>} */ fn) => contentCrypto.sessions.run(/** @type {import('express').Request} */ (/** @type {unknown} */ ({ session: { user: { id: userId }, encryptionKey: keys.session.toString('base64') } })), fn),
        /** A version to add: the bytes and their format. */
        version: (/** @type {Buffer} */ bytes, format = 'docx', meta = { by: 'upload' }) => ({ bytes, format, meta }),
        sha: (/** @type {Buffer} */ bytes) => crypto.createHash('sha256').update(bytes).digest('hex'),
        /** A file of `ann` with one version. */
        addFile: (/** @type {Record<string, unknown>} */ over = {}) => store.libraryFiles.addFile({
            userId: 'ann', title: 'Jaarrekening 2025 klant.docx', versions: [{ bytes: Buffer.from('PK word bytes v1'), format: 'docx', meta: { by: 'upload' } }],
            origin: { kind: 'upload' }, ...over,
        }),
        rows: async (/** @type {string} */ documentId) => ({
            document: (await pg.query('SELECT * FROM studio_documents WHERE id = $1', [documentId])).rows[0],
            file: (await pg.query('SELECT * FROM studio_document_files WHERE document_id = $1', [documentId])).rows[0],
            versions: (await pg.query('SELECT * FROM studio_document_file_versions WHERE document_id = $1 ORDER BY version', [documentId])).rows,
        }),
    };
}

module.exports = { useLibraryFileKit, memoryStorage };

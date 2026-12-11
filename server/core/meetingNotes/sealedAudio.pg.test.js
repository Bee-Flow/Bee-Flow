// @typecheck
/**
 * Meeting recordings are stored sealed under the organisation's key (./sealedAudio.mts, ./savedAudioStore.js), on a
 * real Postgres (PGlite) with the real scope keys and local object storage: neither the saved copy nor the durable
 * copy holds the recording in clear, the engine gets it in clear only in a scratch file its cleanup deletes, a player
 * range opens, a recording from before still plays, and the boot conversion seals it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/meetingNotes/sealedAudio.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'sealed-audio-test-master-key-0123456789abcdef';
delete process.env.RUSTFS_ENDPOINT;
process.env.STORAGE_LOCAL_ROOT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'sealed-audio-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../../stores/userStore');
const storage = require('../../stores/storageStore');
const transcriptionStore = require('../../stores/transcriptionStore');
const saved = require('./savedAudioStore');
const sealedAudio = require('./sealedAudio.mts');

const SECRET = Buffer.from('OggS the quarterly numbers of acme, said aloud. ');
// Three and a bit chunks of 1 MiB, so chunk boundaries and the final chunk are both exercised.
const RECORDING = Buffer.concat(Array.from({ length: Math.ceil((3 * 1024 * 1024 + 777) / SECRET.length) }, () => SECRET)).subarray(0, 3 * 1024 * 1024 + 777);
/** @type {string[]} */
const made = [];

/** @param {import('node:stream').Readable} s */
const readAll = async (s) => { const parts = []; for await (const c of s) parts.push(c); return Buffer.concat(parts); };
const scratch = () => {
    const file = path.join(os.tmpdir(), `rec-${Date.now()}-${Math.random()}.webm`);
    fs.writeFileSync(file, RECORDING);
    return file;
};
const holdsSecret = (/** @type {Buffer} */ b) => b.includes(SECRET.subarray(5, 30));
/** The bytes of a recording on disk (a data file, not source). @param {string} p */
function bytesOf(p) { return fs.readFileSync(p); }

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-m', name: 'org-m' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'mia', username: 'mia', email: 'mia@audio.test', passwordHash: 'x', role: 'user', organizationId: 'org-m', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-m'`);
    await require('../../stores/scopeKeyStore.mts').initDB();
    await storage.init();
}, { timeout: 120_000 });
after(async () => {
    for (const f of made) await fs.promises.unlink(f).catch(() => {});
    await close();
});

test('a recording is sealed on disk and in object storage, and the engine gets it back in a scratch file', async () => {
    const { audioPath, audioStorageKey } = await saved.persistRecordingCopy(scratch(), 'mia', 'org-m');
    made.push(audioPath);
    assert.ok(audioPath && audioStorageKey);
    const local = bytesOf(audioPath);
    assert.strictEqual(local.subarray(0, 4).toString('ascii'), 'BFC1');
    assert.ok(!holdsSecret(local));
    const object = await readAll((await storage.streamStoredFile(/** @type {string} */ (audioStorageKey))).stream);
    assert.strictEqual(object.subarray(0, 4).toString('ascii'), 'BFC1');
    assert.ok(!holdsSecret(object));

    const opened = await saved.resolveSavedAudio({ audioPath, audioStorageKey: audioStorageKey ?? undefined, organizationId: 'org-m', ownerId: 'mia' });
    assert.ok(opened.path && opened.path !== audioPath);
    assert.deepStrictEqual(bytesOf(opened.path), RECORDING);
    opened.cleanup?.();
    assert.strictEqual(fs.existsSync(opened.path), false, 'the copy in clear is gone once the run is done');

    // This pod lost its copy: the durable one comes back into the slot, still sealed.
    fs.unlinkSync(audioPath);
    const restored = await saved.resolveSavedAudio({ audioPath, audioStorageKey: audioStorageKey ?? undefined, organizationId: 'org-m', ownerId: 'mia' });
    assert.strictEqual(restored.fromStorage, true);
    assert.ok(!holdsSecret(bytesOf(audioPath)));
    assert.deepStrictEqual(bytesOf(/** @type {string} */ (restored.path)), RECORDING);
    restored.cleanup?.();
});

test('a player range of a sealed recording opens to exactly those bytes', async () => {
    const { audioPath, audioStorageKey } = await saved.persistRecordingCopy(scratch(), 'mia', 'org-m');
    made.push(audioPath);
    const local = await sealedAudio.viewStoredAudio(await sealedAudio.localStoredAudio(audioPath), path.basename(audioPath));
    assert.strictEqual(local.total, RECORDING.length);
    const start = 1024 * 1024 - 10;
    const part = await local.open({ start, end: start + 99 });
    assert.deepStrictEqual(await readAll(part.stream), RECORDING.subarray(start, start + 100));
    assert.strictEqual(part.length, 100);

    const key = /** @type {string} */ (audioStorageKey);
    const head = await storage.headFile(key);
    const remote = await sealedAudio.viewStoredAudio({
        storedLength: Number(head.contentLength),
        read: async (s, e) => (await storage.streamFile(key, s === undefined ? {} : { range: { start: s, end: /** @type {number} */ (e) } })).stream,
    }, path.basename(key));
    assert.strictEqual(remote.total, RECORDING.length);
    const tail = await remote.open({ start: RECORDING.length - 5, end: RECORDING.length - 1 });
    assert.deepStrictEqual(await readAll(tail.stream), RECORDING.subarray(RECORDING.length - 5));
});

test('a recording stored in clear before still plays, and the boot conversion seals both copies', async () => {
    const base = `${Date.now()}-legacy-mia.webm`;
    const audioPath = path.join(saved.SAVED_RECORDINGS_DIR, base);
    made.push(audioPath);
    fs.mkdirSync(saved.SAVED_RECORDINGS_DIR, { recursive: true });
    fs.writeFileSync(audioPath, RECORDING);
    const audioStorageKey = saved.savedAudioKey(base);
    await storage.uploadFile(audioStorageKey, RECORDING, 'audio/webm');
    const note = await transcriptionStore.createTranscription({ userId: 'mia', organizationId: 'org-m', title: 'legacy', fileName: 'legacy.webm', audioPath, audioStorageKey });

    const view = await sealedAudio.viewStoredAudio(await sealedAudio.localStoredAudio(audioPath), base);
    assert.strictEqual(view.sealed, false);
    assert.deepStrictEqual(await readAll((await view.open({ start: 0, end: 9 })).stream), RECORDING.subarray(0, 10));

    const { up } = require('../../migrations/meeting-audio-seal-2026-12');
    const out = await up();
    assert.strictEqual(out.failed, 0);
    assert.ok(out.converted >= 1);
    assert.strictEqual(out.remaining, 0);
    assert.ok(!holdsSecret(bytesOf(audioPath)));
    const object = await readAll((await storage.streamStoredFile(audioStorageKey)).stream);
    assert.ok(!holdsSecret(object));
    const marked = (await pg.query('SELECT audio_sealed FROM transcriptions WHERE id = $1', [note.id])).rows[0];
    assert.strictEqual(marked.audio_sealed, true);
    const opened = await saved.resolveSavedAudio({ audioPath, audioStorageKey, organizationId: 'org-m', ownerId: 'mia' });
    assert.deepStrictEqual(bytesOf(/** @type {string} */ (opened.path)), RECORDING);
    opened.cleanup?.();
    // A second run finds nothing left.
    assert.strictEqual((await up()).converted, 0);
});

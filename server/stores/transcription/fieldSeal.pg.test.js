'use strict';

/**
 * The title, tags, action items, decisions and questions of a meeting note are sealed under the organisation's key
 * where it encrypts transcripts, on a real Postgres (PGlite behind db.js):
 *
 *   - a new note stores the five columns as envelopes, with clear action counters the lists read;
 *   - the detail, the list and the tag lookup open them, and a merge of the action items still works (it runs in
 *     Node on the row it locks: ./conditionalWrites.js);
 *   - a note written before (all five in clear, no counters) is sealed and counted by the boot conversion
 *     (./fieldSealConversion.mts), and a rerun changes nothing;
 *   - an organisation that does not encrypt keeps them in clear and only gets its counters.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/transcription/fieldSeal.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { makeSwaps } = require('../../testUtils/swaps');

const { pg, close } = usePglitePool();
const store = require('../transcriptionStore');
const transcriptCrypto = require('../transcriptCrypto');
const { convertTranscriptFields, remainingTranscriptFields } = require('./fieldSealConversion.mts');

const swaps = makeSwaps();
const ON = { key: crypto.randomBytes(32), encrypt: true, tier: 'managed' };
const SEALED = ['title', 'tags', 'action_items', 'decisions', 'questions'];

/** @param {unknown} v */
const isEnvelopeText = (v) => typeof v === 'string' && v.includes('"_bfenc"');
/** @param {string} id */
const raw = async (id) => (await pg.query(
    `SELECT title, tags::text AS tags, action_items::text AS action_items, decisions::text AS decisions,
            questions::text AS questions, action_items_total, action_items_open
       FROM transcriptions WHERE id = $1`, [id])).rows[0];

before(async () => {
    await pg.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '')`);
    swaps.swap(transcriptCrypto, 'resolveTranscriptCrypto',
        async (/** @type {string | null} */ org) => (org === 'enc' ? ON : transcriptCrypto.PLAINTEXT_CONTEXT));
    await store.initDB();
});

after(async () => {
    swaps.restore();
    await close();
});

test('a new note stores the five columns sealed, with clear counters, and every reader opens them', async () => {
    const { id } = await store.createTranscription({
        userId: 'alice', organizationId: 'enc', title: 'Contract Jansen', tags: ['legal'],
        actionItems: [{ id: 'a1', text: 'Send the offer', done: false }, { id: 'a2', text: 'Call Anna', done: true }],
        decisions: [{ id: 'd1', text: 'Anna signs' }], questions: [{ id: 'q1', text: 'Which date?' }],
    });
    const row = await raw(id);
    for (const col of SEALED) assert.ok(isEnvelopeText(row[col]), `${col} is sealed`);
    assert.ok(!JSON.stringify(row).includes('Jansen') && !JSON.stringify(row).includes('Anna'), 'nothing in clear');
    assert.strictEqual(row.action_items_total, 2);
    assert.strictEqual(row.action_items_open, 1);

    const note = await store.getTranscription(id, 'alice');
    assert.strictEqual(note.title, 'Contract Jansen');
    assert.deepStrictEqual(note.tags, ['legal']);
    assert.deepStrictEqual(note.actionItems.map((/** @type {any} */ a) => a.id), ['a1', 'a2']);
    assert.deepStrictEqual(note.decisions.map((/** @type {any} */ d) => d.text), ['Anna signs']);

    const listed = (await store.getTranscriptions('alice')).find((/** @type {any} */ t) => t.id === id);
    assert.strictEqual(listed.title, 'Contract Jansen');
    assert.deepStrictEqual(listed.tags, ['legal']);

    const tagged = await store.listByTag('legal', 'alice');
    assert.deepStrictEqual(tagged.map((/** @type {any} */ t) => t.id), [id]);
    assert.deepStrictEqual(await store.listByTag('other', 'alice'), []);
});

test('an action-item write merges on the opened row and stays sealed', async () => {
    const { id } = await store.createTranscription({
        userId: 'alice', organizationId: 'enc', title: 'Merge', actionItems: [{ id: 'a1', text: 'Old', done: false }],
    });
    const landed = await store.updateTranscription(id, 'alice', {
        actionItems: [{ id: 'a1', text: 'Old', done: true }, { id: 'a3', text: 'New', done: false }],
    });
    assert.strictEqual(landed.ok, true);
    assert.deepStrictEqual(landed.actionItems.map((/** @type {any} */ a) => a.id), ['a1', 'a3']);
    const row = await raw(id);
    assert.ok(isEnvelopeText(row.action_items));
    assert.strictEqual(row.action_items_total, 2);
    assert.strictEqual(row.action_items_open, 1);
    assert.strictEqual(await store.updateTranscription(id, 'alice', { titleIfUnchanged: { title: 'AI title', expected: 'Merge' } }), true);
    assert.strictEqual((await store.getTranscription(id, 'alice')).title, 'AI title', 'the placeholder compare reads the opened title');
    assert.ok(isEnvelopeText((await raw(id)).title));
});

test('the boot conversion seals notes written before and counts every note; a rerun changes nothing', async () => {
    const clearItems = JSON.stringify([{ id: 'x', text: 'Old task', done: false }]);
    for (const [id, org] of [['old-enc', 'enc'], ['old-plain', 'plain']]) {
        await pg.query(
            `INSERT INTO transcriptions (id, user_id, organization_id, title, tags, action_items, decisions, questions)
             VALUES ($1, 'alice', $2, 'Old meeting', '["hr"]', $3, '[]', '[]')`, [id, org, clearItems]);
    }
    assert.ok(await remainingTranscriptFields() >= 2);

    const out = await convertTranscriptFields();
    assert.strictEqual(out.failed, 0);
    assert.ok(out.converted >= 2);
    assert.strictEqual(out.remaining, 0);

    const sealed = await raw('old-enc');
    for (const col of SEALED) assert.ok(isEnvelopeText(sealed[col]), `${col} of an encrypting org is sealed`);
    assert.strictEqual(sealed.action_items_total, 1);
    assert.strictEqual(sealed.action_items_open, 1);
    const note = await store.getTranscription('old-enc', 'alice');
    assert.strictEqual(note.title, 'Old meeting');
    assert.deepStrictEqual(note.tags, ['hr']);

    const plain = await raw('old-plain');
    assert.strictEqual(plain.title, 'Old meeting', 'an org that does not encrypt keeps its columns in clear');
    assert.strictEqual(plain.action_items_total, 1, 'but gets its counters');

    const again = await convertTranscriptFields();
    assert.deepStrictEqual(again, { converted: 0, waiting: 0, failed: 0, remaining: 0 });
});

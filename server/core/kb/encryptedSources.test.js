const test = require('node:test');
const assert = require('node:assert');
const { encryptedSourcesSetting, skipsEncryptedSource, saveEncryptedSourcesSetting, CONFIG_KEY_PREFIX } = require('./encryptedSources.mts');

/** @param {string} tier @param {unknown} [stored] */
function deps(tier, stored) {
    const rows = new Map(stored === undefined ? [] : [[`${CONFIG_KEY_PREFIX}org1`, stored]]);
    return {
        getConfig: async (/** @type {string} */ k) => rows.get(k) ?? null,
        setConfig: async (/** @type {string} */ k, /** @type {unknown} */ v) => { rows.set(k, v); },
        tierOf: async () => tier,
        rows,
    };
}

test('default: off on Managed, on on zero-knowledge', async () => {
    assert.deepStrictEqual(await encryptedSourcesSetting('org1', deps('managed')), { skip: false, isDefault: true });
    assert.deepStrictEqual(await encryptedSourcesSetting('org1', deps('none')), { skip: false, isDefault: true });
    assert.deepStrictEqual(await encryptedSourcesSetting('org1', deps('zk')), { skip: true, isDefault: true });
});

test('a stored choice wins over the default', async () => {
    assert.deepStrictEqual(await encryptedSourcesSetting('org1', deps('zk', { enabled: false })), { skip: false, isDefault: false });
    assert.deepStrictEqual(await encryptedSourcesSetting('org1', deps('managed', { enabled: true })), { skip: true, isDefault: false });
});

test('only a source from an encrypted surface is skipped', async () => {
    const d = deps('zk');
    assert.strictEqual(await skipsEncryptedSource('org1', 'meeting_tag', d), true);
    assert.strictEqual(await skipsEncryptedSource('org1', 'webpage', d), false);
    assert.strictEqual(await skipsEncryptedSource(null, 'meeting_tag', d), false);
});

test('saving stores the choice and who made it', async () => {
    const d = deps('managed');
    await saveEncryptedSourcesSetting('org1', true, 'u1', d);
    assert.strictEqual(await skipsEncryptedSource('org1', 'meeting_tag', d), true);
    assert.strictEqual(d.rows.get(`${CONFIG_KEY_PREFIX}org1`).updatedBy, 'u1');
});

/**
 * The server's default look, as Admin → Appearance → Look writes it (stores/brandingStore.js).
 *
 *   - The default's colour theme (`palette`) is stored and reaches a member who chose nothing, a member who
 *     chose only Light / Dark / System, and the sign-in page; a member's own colour theme wins.
 *   - PUT /api/branding/admin MERGES: one setting sent (a preset, a palette, the allowUserOverride switch)
 *     leaves every other stored value as it was, an older look included.
 *   - The clean default the Look page writes to replace an older look (agent-hub
 *     components/appearance/studio/look/olderLook.ts `standardLook`) puts every custom value back to DEFAULTS
 *     and leaves allowUserOverride as it was.
 *
 * Run: cd server && node --test stores/brandingStore.serverDefault.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');

// The config rows live in a Map: the store's one dependency, replaced on the configStore singleton it calls through.
const rows = new Map();
const configStore = require('./configStore');
const real = { getConfig: configStore.getConfig, setConfig: configStore.setConfig, deleteConfig: configStore.deleteConfig };
configStore.getConfig = async (key) => (rows.has(key) ? structuredClone(rows.get(key)) : null);
configStore.setConfig = async (key, value) => { rows.set(key, structuredClone(value)); };
configStore.deleteConfig = async (key) => { rows.delete(key); };
const store = require('./brandingStore');
test.after(() => { Object.assign(configStore, real); });
test.beforeEach(() => rows.clear());

/** An older look as the old Look editor stored it. */
const OLDER_LOOK = Object.freeze({
    preset: 'glass', accent: '#3b82f6', radiusScale: 1.3, font: 'geist', wallpaperOverlay: 0.4,
    glassIntensity: 2, wallpaperPreset: 'sand', glassTint: 'warm', glassLens: 'off', glassAnimation: 'lively',
    glassGrain: 'frosted', glassBorder: 'iridescent',
    glassTierSubtle: { blur: 10, saturate: 170, brightness: 1.05 }, glassTierDefault: null, glassTierOpaque: null,
    allowUserOverride: false,
});

test("the default's colour theme is stored and reaches whoever did not choose their own", async () => {
    await store.setOrgDefault({ preset: 'dark', palette: 'honey' });
    assert.strictEqual(rows.get('branding.default').palette, 'honey');

    assert.strictEqual((await store.getEffective('u1')).palette, 'honey', 'a member who chose nothing');
    assert.strictEqual((await store.getEffective(null)).palette, 'honey', 'no session');
    assert.strictEqual((await store.getPublic()).palette, 'honey', 'the sign-in page');

    await store.setUserOverride('u1', { preset: 'light' });
    let effective = await store.getEffective('u1');
    assert.strictEqual(effective.preset, 'light');
    assert.strictEqual(effective.palette, 'honey', 'a member who chose only a mode keeps the default colour theme');

    await store.setUserOverride('u1', { palette: 'sage' });
    effective = await store.getEffective('u1');
    assert.strictEqual(effective.palette, 'sage', "a member's own colour theme wins");
});

test('one setting sent leaves every other stored value as it was', async () => {
    rows.set('branding.default', { ...OLDER_LOOK, palette: 'plum' });
    await store.setOrgDefault({ allowUserOverride: true });
    assert.deepStrictEqual(rows.get('branding.default'), { ...store.DEFAULTS, ...OLDER_LOOK, palette: 'plum', allowUserOverride: true });

    await store.setOrgDefault({ palette: 'fjord' });
    assert.deepStrictEqual(rows.get('branding.default'), { ...store.DEFAULTS, ...OLDER_LOOK, palette: 'fjord', allowUserOverride: true });

    rows.set('branding.default', { preset: 'light', accent: '#3b82f6', allowUserOverride: false });
    await store.setOrgDefault({ preset: 'system' });
    assert.deepStrictEqual(rows.get('branding.default'), { ...store.DEFAULTS, preset: 'system', accent: '#3b82f6', allowUserOverride: false });
});

test('the clean default replaces an older look and keeps allowUserOverride', async () => {
    rows.set('branding.default', { ...OLDER_LOOK, palette: 'plum' });
    // olderLook.standardLook('dark', 'plum') in agent-hub: every custom value at its default, no allowUserOverride.
    const clean = {
        preset: 'dark', palette: 'plum', accent: '#9ca3af', radiusScale: 1, font: 'inter', wallpaperOverlay: 0.1,
        glassIntensity: 1, wallpaperPreset: 'mono', glassTint: 'neutral', glassLens: 'on', glassAnimation: 'off',
        glassGrain: 'subtle', glassBorder: 'subtle', glassTierSubtle: null, glassTierDefault: null, glassTierOpaque: null,
    };
    await store.setOrgDefault(clean);
    assert.deepStrictEqual(await store.getOrgDefault(), { ...store.DEFAULTS, preset: 'dark', palette: 'plum', allowUserOverride: false });
});

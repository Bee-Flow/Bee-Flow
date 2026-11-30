/**
 * A member's own theme is Light, Dark or System, with a High contrast switch
 * (stores/brandingStore.js).
 *
 *   - A member still on a personal theme that is no longer offered (paper,
 *     sepia, glass, glass dark, obsidian, the old high contrast) is moved to
 *     the nearest of Light and Dark the first time the theme is read, once:
 *     the move is saved, and the theme says where it came from so the app can
 *     tell the member. Seeing the notice clears that.
 *   - An older client that still sends a removed theme gets the same mapping,
 *     without a notice: the member chose it just now.
 *   - The organisation's own theme is not touched: branding stays.
 *
 * Run: cd server && node --test stores/brandingStore.personalTheme.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');

// The config rows live in a Map: the store's one dependency, replaced on the
// configStore singleton it calls through (no module mocking).
const rows = new Map();
const configStore = require('./configStore');
const real = { getConfig: configStore.getConfig, setConfig: configStore.setConfig, deleteConfig: configStore.deleteConfig };
configStore.getConfig = async (key) => (rows.has(key) ? structuredClone(rows.get(key)) : null);
configStore.setConfig = async (key, value) => { rows.set(key, structuredClone(value)); };
configStore.deleteConfig = async (key) => { rows.delete(key); };
const store = require('./brandingStore');
test.after(() => { Object.assign(configStore, real); });
test.beforeEach(() => rows.clear());

test('a member on a removed light theme is moved to Light once, and the theme says from what', async () => {
    rows.set('branding.user.u1', { preset: 'sepia', wallpaperPreset: 'sand' });

    const effective = await store.getEffective('u1');
    assert.strictEqual(effective.preset, 'light');
    assert.strictEqual(effective.highContrast, false);
    assert.strictEqual(effective.themeMovedFrom, 'sepia');
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'light', wallpaperPreset: 'sand', movedFrom: 'sepia' }, 'the move is saved');

    // Reading again does not move anything again.
    const again = await store.getEffective('u1');
    assert.strictEqual(again.preset, 'light');
    assert.strictEqual(again.themeMovedFrom, 'sepia');
});

test('the dark ones go to Dark, and the old high contrast theme becomes Dark with the switch on', async () => {
    for (const [from, to] of [['glass-dark', 'dark'], ['obsidian', 'dark'], ['glass', 'light'], ['paper', 'light']]) {
        rows.set('branding.user.u1', { preset: from });
        const effective = await store.getEffective('u1');
        assert.strictEqual(effective.preset, to, from);
        assert.strictEqual(effective.highContrast, false, from);
    }
    rows.set('branding.user.u1', { preset: 'high-contrast' });
    const effective = await store.getEffective('u1');
    assert.strictEqual(effective.preset, 'dark');
    assert.strictEqual(effective.highContrast, true);
    assert.strictEqual(effective.themeMovedFrom, 'high-contrast');
});

test('seeing the notice clears it, and keeps the theme', async () => {
    rows.set('branding.user.u1', { preset: 'paper' });
    await store.getEffective('u1');
    await store.setUserOverride('u1', { themeNoticeSeen: true });
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'light' });
    const effective = await store.getEffective('u1');
    assert.strictEqual(effective.themeMovedFrom, null);
});

test('Light, Dark and System and the switch are what a member saves', async () => {
    await store.setUserOverride('u1', { preset: 'system' });
    await store.setUserOverride('u1', { highContrast: true });
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'system', highContrast: true });
    const effective = await store.getEffective('u1');
    assert.strictEqual(effective.preset, 'system');
    assert.strictEqual(effective.highContrast, true);
    assert.strictEqual(effective.themeMovedFrom, null);
});

test('an older client that sends a removed theme gets the nearest one, without a notice', async () => {
    await store.setUserOverride('u1', { preset: 'obsidian' });
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'dark' });
    await store.setUserOverride('u1', { preset: 'high-contrast' });
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'dark', highContrast: true });
});

test('choosing a theme answers the notice', async () => {
    rows.set('branding.user.u1', { preset: 'glass' });
    await store.getEffective('u1');
    await store.setUserOverride('u1', { preset: 'dark' });
    assert.deepStrictEqual(rows.get('branding.user.u1'), { preset: 'dark' });
});

test("the organisation's own theme stays what the administrator chose", async () => {
    rows.set('branding.default', { preset: 'paper', accent: '#c2410c' });
    const effective = await store.getEffective('u2');
    assert.strictEqual(effective.preset, 'paper');
    assert.strictEqual(effective.accent, '#c2410c');
    assert.strictEqual(effective.themeMovedFrom, null);
    assert.deepStrictEqual(rows.get('branding.default'), { preset: 'paper', accent: '#c2410c' });
});

test('a member picks a colour theme over Light or Dark; it keeps their mode, and an unknown one is not saved', async () => {
    await store.setUserOverride('u1', { preset: 'dark' });
    await store.setUserOverride('u1', { palette: 'fjord' });
    let effective = await store.getEffective('u1');
    assert.strictEqual(effective.preset, 'dark', 'choosing a colour theme leaves the mode');
    assert.strictEqual(effective.palette, 'fjord');

    await store.setUserOverride('u1', { palette: 'neon' });
    effective = await store.getEffective('u1');
    assert.strictEqual(effective.palette, 'fjord', 'an unknown colour theme changes nothing');

    rows.delete('branding.user.u1');
    assert.strictEqual((await store.getEffective('u1')).palette, 'honey', 'without a choice: Honey, the look Bee Flow comes in');
});

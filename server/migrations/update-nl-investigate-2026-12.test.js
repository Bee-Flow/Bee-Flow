/**
 * The Investigate tier's Dutch (Dec 2026). Pins: every reworded key exists in English, the new Dutch differs
 * from the old and matches the seeded Dutch for new installs, an old shipped text is replaced, a missing key
 * is filled, a workspace's own wording survives, a second run changes nothing, and boot runs it after the
 * catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-investigate-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-investigate-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');
const { loadNamespaceFiles } = require('../i18n/defaults/nl');
const uiComplete = require('./add-nl-ui-complete-2026-10-translations');

test('every reworded key exists in English and differs from its old Dutch', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(key in GUI_DEFAULTS, key);
        for (const old of was) assert.notStrictEqual(old, now, key);
        assert.doesNotMatch(now, /swarm/i, key);
    }
});

test('new installs seed the same Dutch as the rewording', () => {
    const seeded = { ...uiComplete.NL_TRANSLATIONS, ...loadNamespaceFiles().translations };
    for (const [key, { now }] of Object.entries(NL_REWORDED)) assert.strictEqual(seeded[key], now, key);
});

test('an old shipped text is replaced, a missing key is filled, an own wording stays', () => {
    const merged = applyNl({
        'tier.swarm': 'Swarm',
        'chat_state.tier_desc_swarm': 'Onze eigen uitleg',
    }).merged;
    assert.strictEqual(merged['tier.swarm'], 'Uitzoeken');
    assert.strictEqual(merged['chat_state.tier_desc_swarm'], 'Onze eigen uitleg');
    assert.strictEqual(merged['settings.beta_upgrade_blurb'], NL_REWORDED['settings.beta_upgrade_blurb'].now);
});

test('a second run changes nothing', () => {
    const once = applyNl({}).merged;
    const again = applyNl({ ...once });
    assert.strictEqual(again.reworded, 0);
    assert.deepStrictEqual(again.merged, once);
});

test('boot runs it after the catalogues whose Dutch it rewords', () => {
    const ladder = require('../boot/bootMigrations').NL_TRANSLATIONS;
    const me = ladder.indexOf('update-nl-investigate-2026-12');
    assert.ok(me > ladder.indexOf('update-nl-member-words-2026-12'));
    assert.ok(me > ladder.indexOf('add-nl-ui-complete-2026-10-translations'));
});

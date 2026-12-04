/**
 * One voice, one word per concept (Dec 2026). Pins: every reworded key exists in English, the new Dutch differs from
 * the old, keeps the placeholders and no longer holds the retired words, an old shipped text is replaced, a
 * workspace's own wording survives, a second run changes nothing, and boot runs it.
 *
 * Run: node --test migrations/update-nl-member-words-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-member-words-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();

test('every reworded key exists in English and keeps its placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(key in GUI_DEFAULTS, key);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
        for (const old of was) assert.notStrictEqual(old, now, key);
    }
});

test('the retired words are gone from the new Dutch', () => {
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        assert.doesNotMatch(now, /naslag|referentiebestand|notitieblok|\bnotebooks?\b|Belasting|Feiten onthouden/i, key);
    }
});

test('an old shipped text is replaced, a missing key is filled, an own wording stays', () => {
    const merged = applyNl({
        'project_tasks.load_label': 'Belasting',
        'project_work.library.reference_title': 'Onze eigen map',
    }).merged;
    assert.strictEqual(merged['project_tasks.load_label'], 'Werkdruk');
    assert.strictEqual(merged['project_work.library.reference_title'], 'Onze eigen map');
    assert.strictEqual(merged['chat.msg.auto_picked'], 'Automatisch → {tier}');
});

test('a second run changes nothing', () => {
    const once = applyNl({}).merged;
    const again = applyNl({ ...once });
    assert.strictEqual(again.reworded, 0);
    assert.deepStrictEqual(again.merged, once);
});

test('boot runs it after the catalogue whose Dutch it rewords', () => {
    const ladder = require('../boot/bootMigrations').NL_TRANSLATIONS;
    assert.ok(ladder.indexOf('update-nl-member-words-2026-12') > ladder.indexOf('update-nl-learn-documents-projects-2026-12'));
});

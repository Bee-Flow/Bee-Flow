/**
 * One Dutch word for meetings. Pins: every key exists in English, the new
 * Dutch keeps the placeholders and is not the English, it says "vergadering"
 * and no longer "meeting", a workspace's own wording survives, a second run
 * changes nothing, and boot runs it.
 *
 * Run: node --test migrations/update-nl-meetings-glossary-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-meetings-glossary-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');
const { NL_TRANSLATIONS: BOOT_LIST } = require('../boot/bootMigrations');

const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();

test('every key exists in English, keeps its placeholders and drops the English word', () => {
    for (const [k, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(k in GUI_DEFAULTS, k);
        assert.ok(!was.includes(now), `${k}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[k], `${k}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[k]), k);
        assert.doesNotMatch(now, /\bmeetings?\b/i, k);
    }
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const keys = Object.keys(NL_REWORDED);
    const old = Object.fromEntries(keys.map((k) => [k, NL_REWORDED[k].was[0]]));
    const first = applyNl({ ...old, 'meetings.title': 'Onze overleggen', unrelated: 'blijft' });
    assert.strictEqual(first.merged['meetings.title'], 'Onze overleggen', 'an organisation\'s own wording stays');
    assert.strictEqual(first.merged['meetings.empty_title'], 'Nog geen vergaderingen');
    assert.strictEqual(first.merged.unrelated, 'blijft');
    assert.strictEqual(applyNl({}).merged['project_tasks.meeting'], 'Vergadering', 'a missing key gets the new text');
    assert.strictEqual(applyNl({ ...first.merged }).reworded, 0);
});

test('boot runs it', () => {
    assert.ok(BOOT_LIST.includes('update-nl-meetings-glossary-2026-11'));
});

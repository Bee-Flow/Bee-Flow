/**
 * The Dutch description of Admin → Appearance → Look. Pins: the key exists in English and no longer promises
 * colours, fonts, a logo or a name; `was` is the Dutch the namespace file shipped; the new Dutch differs from the
 * old and from the English; the namespace file carries the same new Dutch; a workspace's own wording survives; a
 * second run changes nothing; and boot runs it after the newest rewording before it, before the namespace files.
 *
 * Run: node --test migrations/update-nl-look-tab-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, applyNl } = require('./update-nl-look-tab-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-look-tab-2026-12';
const KEY = 'admin_nav.look_desc';
const SHIPPED = 'Kleuren, lettertypes, logo en naam van deze server.';

test('the key exists in English, and the English no longer names what the Look tab lost', () => {
    assert.deepStrictEqual(Object.keys(NL_REWORDED), [KEY]);
    assert.ok(KEY in GUI_DEFAULTS);
    assert.doesNotMatch(GUI_DEFAULTS[KEY], /colour|font|logo|name/i);
});

test('`was` is the shipped Dutch; the new Dutch differs from it and from the English', () => {
    const { was, now } = NL_REWORDED[KEY];
    assert.deepStrictEqual(was, [SHIPPED]);
    assert.ok(now.trim() && !was.includes(now));
    assert.notStrictEqual(now, GUI_DEFAULTS[KEY]);
    assert.doesNotMatch(now, /Kleuren|lettertype|logo/);
});

test('the namespace file carries the same Dutch, so a fresh install and an upgraded one read the same', () => {
    const file = path.join(__dirname, '..', 'i18n', 'defaults', 'nl', 'admin_nav.json');
    const nl = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(nl.translations[KEY], NL_REWORDED[KEY].now);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const fromOld = applyNl({ [KEY]: SHIPPED, unrelated: 'blijft' });
    assert.strictEqual(fromOld.merged[KEY], NL_REWORDED[KEY].now);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, 1);
    assert.strictEqual(applyNl({}).merged[KEY], NL_REWORDED[KEY].now);
    assert.strictEqual(applyNl({ [KEY]: 'Eigen tekst' }).merged[KEY], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...applyNl({}).merged }).reworded, 0);
});

test('boot runs it after the newest rewording before it, and before the routine rename and the namespace files', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    assert.ok(ladder.indexOf('update-nl-learn-admin-places-2026-12') < me);
    assert.ok(me < ladder.indexOf('rename-routine-i18n-2026-10'));
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

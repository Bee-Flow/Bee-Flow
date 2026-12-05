/**
 * The Dutch line above an organisation's plan on Admin → Access. Pins: the key exists in English and names the
 * tab as it is called now; `was` is the Dutch the namespace file shipped; the new Dutch names the Dutch tab; the
 * namespace file carries the same new Dutch, and the tab's own Dutch label is the name the sentence uses; a
 * workspace's own wording survives; a second run changes nothing; and boot runs it after the rewording before it.
 *
 * Run: node --test migrations/update-nl-access-tab-name-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-access-tab-name-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-access-tab-name-2026-12';
const KEY = 'admin_platform.ceiling_plan_readonly_intro';
const TAB = 'admin_access.tab_grants';
const SHIPPED = 'Het abonnement van {org} is het plafond van wat deze organisatie kan gebruiken. Abonnementen worden toegewezen en gewijzigd onder Abonnementen; wat het abonnement bevat, verdeel je onder Toekenningen over leden en groepen.';
const nlFile = (/** @type {string} */ ns) => require(`../i18n/defaults/nl/${ns}.json`).translations;

test('the key exists in English, and the English names the tab by its label', () => {
    assert.deepStrictEqual(Object.keys(NL_REWORDED), [KEY]);
    assert.ok(GUI_DEFAULTS[KEY].includes(`under ${GUI_DEFAULTS[TAB]}.`));
    assert.ok(!GUI_DEFAULTS[KEY].includes('Grants'));
});

test('`was` is the shipped Dutch; the new Dutch names the Dutch tab', () => {
    const { was, now } = NL_REWORDED[KEY];
    assert.deepStrictEqual(was, [SHIPPED]);
    assert.ok(now.trim() && !was.includes(now));
    assert.ok(now.includes(`onder ${nlFile('admin_access')[TAB]} over`));
    assert.ok(!now.includes('Toekenningen'));
    assert.ok(now.includes('{org}'));
});

test('the namespace file carries the same Dutch, so a fresh install and an upgraded one read the same', () => {
    assert.strictEqual(nlFile('admin_platform')[KEY], NL_REWORDED[KEY].now);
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

test('boot runs it after the rewording before it, and before the member words round and the namespace files', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    assert.ok(ladder.indexOf('update-nl-agents-in-studio-2026-12') < me);
    assert.ok(me < ladder.indexOf('update-nl-member-words-2026-12'));
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

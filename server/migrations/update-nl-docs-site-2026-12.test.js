/**
 * The Dutch fallback line of the Nextcloud setup error screen. Pins: the key exists in English and both
 * languages name the same page; `was` is the Dutch that shipped; nothing names docs.beeflow.ai any more; a
 * workspace's own wording survives; a second run changes nothing; and boot runs it after the rewording before it.
 *
 * Run: node --test migrations/update-nl-docs-site-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-docs-site-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-docs-site-2026-12';
const KEY = 'app.bootstrap_no_remediation';
const PAGE = 'github.com/Bee-Flow/Bee-Flow/blob/main/docs/docs/connector/troubleshooting.md';

test('the English and the new Dutch name the same page, and neither names the retired site', () => {
    assert.deepStrictEqual(Object.keys(NL_REWORDED), [KEY]);
    const { now } = NL_REWORDED[KEY];
    assert.ok(GUI_DEFAULTS[KEY].includes(PAGE));
    assert.ok(now.includes(PAGE));
    assert.ok(!GUI_DEFAULTS[KEY].includes('docs.beeflow.ai') && !now.includes('docs.beeflow.ai'));
});

test('`was` is the Dutch that shipped', () => {
    const shipped = require('./data/ui-complete-2026-10-nl.json').translations[KEY];
    assert.deepStrictEqual(NL_REWORDED[KEY].was, [shipped]);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const fromOld = applyNl({ [KEY]: NL_REWORDED[KEY].was[0], unrelated: 'blijft' });
    assert.strictEqual(fromOld.merged[KEY], NL_REWORDED[KEY].now);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, 1);
    assert.strictEqual(applyNl({}).merged[KEY], NL_REWORDED[KEY].now);
    assert.strictEqual(applyNl({ [KEY]: 'Eigen tekst' }).merged[KEY], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...applyNl({}).merged }).reworded, 0);
});

test('boot runs it after the catalogue that shipped the Dutch and the rewording before it', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    assert.ok(ladder.indexOf('add-nl-ui-complete-2026-10-translations') < me);
    assert.ok(ladder.indexOf('update-nl-access-tab-name-2026-12') < me);
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

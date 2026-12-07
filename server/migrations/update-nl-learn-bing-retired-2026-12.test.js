/**
 * The AI configuration lesson after the Bing search provider was removed. Pins: no lesson (English, the Dutch this
 * migration writes, the generated catalogue fact) names Bing any more; `was` is the Dutch that shipped for each key;
 * the new Dutch differs from the old and keeps the placeholders; a workspace's own wording survives; a second run
 * changes nothing; and boot runs it after the catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-learn-bing-retired-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-learn-bing-retired-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-learn-bing-retired-2026-12';
const ENGINES = 'learn.admin-ai-configuration.engines.body';
const FAILS = 'learn.admin-ai-configuration.fails.body';
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();

test('no lesson names the removed Bing provider: the English, the new Dutch and the catalogue facts', () => {
    for (const [key, text] of Object.entries(GUI_DEFAULTS)) {
        if (key.startsWith('learn.')) assert.ok(!/\bBing\b/.test(text), key);
    }
    for (const [key, { now }] of Object.entries(NL_REWORDED)) assert.ok(!/\bBing\b/.test(now), key);
    assert.ok(!/\bBing\b/.test(JSON.stringify(require('../learning/catalog.generated'))), 'catalog.generated.js');
});

test('the lesson lists the dropdown as the admin panel has it', () => {
    assert.match(GUI_DEFAULTS[ENGINES], /\*\*Self-hosted \(Agent Search \+ Serper\)\*\*, \*\*Cloud-only \(Serper \+ provider APIs\)\*\* and \*\*Disabled\*\*/);
    assert.match(NL_REWORDED[ENGINES].now, /\*\*Zelfgehost \(Agent Search \+ Serper\)\*\*, \*\*Alleen cloud \(Serper \+ provider-API's\)\*\* en \*\*Uitgeschakeld\*\*/);
    assert.ok(GUI_DEFAULTS[FAILS].includes('(an Agent Search URL or a Serper key)'));
    assert.ok(NL_REWORDED[FAILS].now.includes('(een Agent Search-URL of een Serper-sleutel)'));
});

test('`was` is the Dutch that shipped for each key', () => {
    const content = require('./data/learn-content-2026-10-nl.json').translations;
    const places = require('./data/learn-admin-places-2026-12-nl.json').reworded[ENGINES];
    assert.deepStrictEqual(Object.keys(NL_REWORDED).sort(), [ENGINES, FAILS].sort());
    assert.deepStrictEqual(NL_REWORDED[ENGINES].was, [places.nl, ...places.was]);
    assert.ok(NL_REWORDED[ENGINES].was.includes(content[ENGINES]));
    assert.deepStrictEqual(NL_REWORDED[FAILS].was, [content[FAILS]]);
});

test('the new Dutch differs from the old and from the English, and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), key);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], key);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const keys = Object.keys(NL_REWORDED);
    const fromOld = applyNl({ ...Object.fromEntries(keys.map((k) => [k, NL_REWORDED[k].was[0]])), unrelated: 'blijft' });
    for (const k of keys) assert.strictEqual(fromOld.merged[k], NL_REWORDED[k].now, k);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, keys.length);
    assert.strictEqual(applyNl({}).reworded, keys.length);
    assert.strictEqual(applyNl({ [ENGINES]: 'Eigen tekst' }).merged[ENGINES], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...fromOld.merged }).reworded, 0);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the namespace files', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of ['add-nl-learn-content-2026-10-translations', 'update-nl-admin-dashboard-2026-11', 'update-nl-learn-admin-places-2026-12', 'update-nl-docs-site-2026-12']) {
        assert.ok(ladder.indexOf(name) >= 0 && ladder.indexOf(name) < me, name);
    }
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

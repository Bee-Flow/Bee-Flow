/**
 * The Dutch of the three Webpages lessons after webpages moved to the Toolbox. Pins: the pinned hash matches the data
 * file (so a data change re-runs the migration), every key exists in English, `was` is Dutch some catalogue of the boot
 * ladder shipped, the new Dutch keeps the placeholders and is neither the old Dutch nor the English, the new Dutch
 * names the Toolbox and not the old Studio screens, a workspace's own wording survives, a second run changes nothing,
 * and boot runs it after the catalogue it rewords.
 *
 * Run: node --test migrations/update-nl-learn-toolbox-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-learn-toolbox-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-learn-toolbox-2026-11';
const SHIPPER = 'add-nl-learn-content-2026-10-translations';

const learnData = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-content-2026-10-nl.json'), 'utf8'));
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/learn-toolbox-2026-11-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every reworded key is a Webpages lesson text that exists in English', () => {
    assert.ok(Object.keys(NL_REWORDED).length >= 40);
    for (const key of Object.keys(NL_REWORDED)) {
        assert.ok(key in GUI_DEFAULTS, key);
        assert.ok(/^learn\.(webpages-|check\.webpage-)/.test(key), key);
    }
});

test('`was` is the Dutch the lesson catalogue shipped for that key', () => {
    const { translations } = learnData();
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        assert.ok(was.length > 0, key);
        for (const w of was) assert.strictEqual(w, translations[key], `${key}: "${w.slice(0, 60)}…" never shipped`);
    }
});

test('the new Dutch differs from the old and from the English, and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('the new Dutch names the Apps screens, not the old Studio ones', () => {
    const gone = [/Studio → Webpagina/, /Alle opties/, /doelgroepcapsule/i, /Opnieuw publiceren/, /tabblad Code\b/];
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        for (const rx of gone) assert.ok(!rx.test(now), `${key}: still says ${rx}`);
    }
    const where = NL_REWORDED['learn.webpages-build-and-bind.where.body'].now;
    assert.match(where, /Apps/);
    assert.doesNotMatch(where, /Toolbox/);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const keys = Object.keys(NL_REWORDED);
    const old = Object.fromEntries(keys.map((k) => [k, NL_REWORDED[k].was[0]]));
    const fromOld = applyNl({ ...old, unrelated: 'blijft' });
    for (const k of keys) assert.strictEqual(fromOld.merged[k], NL_REWORDED[k].now, k);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, keys.length);
    assert.strictEqual(applyNl({}).reworded, keys.length);
    assert.strictEqual(applyNl({ [keys[0]]: 'Eigen tekst' }).merged[keys[0]], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...fromOld.merged }).reworded, 0);
});

test('boot runs it after the catalogue whose Dutch it rewords, and before the routine rename', () => {
    const order = ladder();
    const me = order.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    assert.ok(order.indexOf(SHIPPER) >= 0 && order.indexOf(SHIPPER) < me, SHIPPER);
    assert.ok(me < order.indexOf('rename-routine-i18n-2026-10'));
});

/**
 * The Dutch of the texts that sent an administrator to the organisation's Agents page in the admin dashboard. Pins:
 * the pinned hash matches the data file (so a data change re-runs the migration), every key exists in English, `was`
 * is Dutch some catalogue of the boot ladder shipped, the new Dutch keeps the placeholders and is neither the old
 * Dutch nor the English, no text sends anyone to an Agents page in Beheer any more (English, and the Dutch this
 * migration writes), the place is named as Studio's menu names it, a workspace's own wording survives, a second run
 * changes nothing, and boot runs it after the catalogues it rewords.
 *
 * Run: node --test migrations/update-nl-agents-in-studio-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-agents-in-studio-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-agents-in-studio-2026-12';
/** The catalogues whose Dutch an install may hold for these keys, in boot order. */
const SHIPPERS = ['add-nl-compliance-center-translations', 'update-nl-compliance-detect-2026-10', 'update-nl-admin-dashboard-2026-11', 'update-nl-admin-places-2026-12', 'update-nl-learn-admin-places-2026-12'];

/** The organisation's Agents page in the admin dashboard, by any of its names. */
const OLD_PLACE_EN = /Admin(?: dashboard)? → (?:AI & agents → )?Agents\b/;
const OLD_PLACE_NL = /Beheer(?:dashboard)? → (?:AI en agents → )?Agents\b/;

const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/agents-in-studio-2026-12-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every reworded key exists in English and names the place as Studio\'s menu does', () => {
    const studioPlace = `Studio → ${GUI_DEFAULTS['studio.tab.agents']}`;
    assert.ok(Object.keys(NL_REWORDED).length > 0);
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        assert.ok(key in GUI_DEFAULTS, key);
        assert.ok(GUI_DEFAULTS[key].includes(studioPlace), `${key}: English does not name ${studioPlace}`);
        // studio.tab.agents is the same word in Dutch (sameAsEnglish in the UI catalogue).
        assert.ok(now.includes(studioPlace), `${key}: Dutch does not name ${studioPlace}`);
    }
});

test('`was` is Dutch a catalogue of the boot ladder shipped for that key', () => {
    /** @type {Record<string, Set<string>>} */
    const shipped = {};
    const add = (/** @type {string} */ key, /** @type {unknown} */ value) => { if (typeof value === 'string') (shipped[key] ||= new Set()).add(value); };
    for (const name of ladder()) {
        if (name === ME) continue;
        const mod = require(`./${name}`);
        for (const key of Object.keys(NL_REWORDED)) {
            if (mod.NL_TRANSLATIONS) add(key, mod.NL_TRANSLATIONS[key]);
            const r = mod.NL_REWORDED && mod.NL_REWORDED[key];
            if (r) { add(key, r.now); for (const w of r.was) add(key, w); }
        }
    }
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        assert.ok(was.length > 0, key);
        for (const w of was) assert.ok(shipped[key] && shipped[key].has(w), `${key}: "${w.slice(0, 60)}…" never shipped`);
    }
});

test('the new Dutch differs from the old and from the English, and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('no text sends anyone to an Agents page in the admin dashboard: the English, and the Dutch this migration writes', () => {
    for (const [key, text] of Object.entries(GUI_DEFAULTS)) assert.doesNotMatch(text, OLD_PLACE_EN, key);
    for (const [key, { now }] of Object.entries(NL_REWORDED)) assert.doesNotMatch(now, OLD_PLACE_NL, key);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const keys = Object.keys(NL_REWORDED);
    for (const k of keys) {
        for (const was of NL_REWORDED[k].was) assert.strictEqual(applyNl({ [k]: was }).merged[k], NL_REWORDED[k].now, k);
    }
    const old = Object.fromEntries(keys.map((k) => [k, NL_REWORDED[k].was[0]]));
    const fromOld = applyNl({ ...old, unrelated: 'blijft' });
    for (const k of keys) assert.strictEqual(fromOld.merged[k], NL_REWORDED[k].now, k);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, keys.length);
    assert.strictEqual(applyNl({}).reworded, keys.length);
    assert.strictEqual(applyNl({ [keys[0]]: 'Eigen tekst' }).merged[keys[0]], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...fromOld.merged }).reworded, 0);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the routine rename and the namespace files', () => {
    const order = ladder();
    const me = order.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of SHIPPERS) assert.ok(order.indexOf(name) >= 0 && order.indexOf(name) < me, name);
    assert.ok(me < order.indexOf('rename-routine-i18n-2026-10'));
    assert.ok(me < order.indexOf('add-nl-namespace-files'));
});

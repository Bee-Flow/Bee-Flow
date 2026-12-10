/**
 * The Dutch of the Learning Center lessons after the shell redesign. Pins: the pinned hash matches the data file (so a
 * data change re-runs the migration), every key exists in English, `was` is Dutch some catalogue of the boot ladder
 * shipped, the new Dutch keeps the placeholders and is neither the old Dutch nor the English, the Cowork catalogue's
 * keys stay its own, the new Dutch uses the redesigned names, every key of the rewritten Settings lesson has Dutch, a
 * workspace's own wording survives, a second run changes nothing, and boot runs it after the catalogues it rewords.
 *
 * Run: node --test migrations/update-nl-learn-shell-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-learn-shell-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');
/** Keys a later round retired, or whose English placeholders changed since: update-nl-learn-refresh-2026-12 owns their Dutch now. */
const { supersedes } = require('./update-nl-learn-refresh-2026-12');

const ME = 'update-nl-learn-shell-2026-11';
/** The catalogues whose Dutch an install may hold for these keys, in boot order. */
const SHIPPERS = ['add-nl-learn-content-2026-10-translations', 'update-nl-settings-nav-2026-10', 'update-nl-admin-dashboard-2026-11', 'update-nl-glossary-2026-11'];

const learnData = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-content-2026-10-nl.json'), 'utf8'));
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;
/** Keys whose Dutch is the English word itself, because the Dutch screen uses that word too ("Account", "Help"). */
const SAME_AS_ENGLISH = new Set(['learn.settings-preferences.which-row.pair.p2.right', 'learn.settings-preferences.which-row.pair.p6.right']);

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/learn-shell-2026-11-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every reworded key is a lesson text that exists in English', () => {
    assert.ok(Object.keys(NL_REWORDED).length > 100);
    for (const key of Object.keys(NL_REWORDED)) {
        if (supersedes(key)) continue;
        assert.ok(key in GUI_DEFAULTS, key);
        assert.ok(key.startsWith('learn.'), key);
    }
});

test('`was` is Dutch a catalogue of the boot ladder shipped for that key', () => {
    /** @type {Record<string, Set<string>>} */
    const shipped = {};
    const add = (/** @type {string} */ key, /** @type {unknown} */ value) => { if (typeof value === 'string') (shipped[key] ||= new Set()).add(value); };
    for (const [key, value] of Object.entries(learnData().translations)) add(key, value);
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
        if (supersedes(key)) continue;
        assert.ok(was.length > 0, key);
        for (const w of was) assert.ok(shipped[key] && shipped[key].has(w), `${key}: "${w.slice(0, 60)}…" never shipped`);
    }
});

test('the new Dutch differs from the old and from the English, and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        if (supersedes(key)) continue;
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        if (!SAME_AS_ENGLISH.has(key)) assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('the new Dutch names the redesigned screens, not the old ones', () => {
    const gone = [/Eenvoudige modus/, /Simple Mode/, /Instellingen [→›] (Beveiliging|Geheugen|Voorkeuren)/, /Vergadernotities openen/, /@AI\b/, /Instructies voor de AI/];
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        for (const rx of gone) assert.ok(!rx.test(now), `${key}: still says ${rx}`);
    }
});

test('the Cowork catalogue keeps its own keys', () => {
    const cowork = require('./update-nl-learn-cowork-2026-11');
    for (const key of Object.keys(NL_REWORDED)) assert.ok(!Object.hasOwn(cowork.NL_REWORDED, key), `${key}: reworded by the Cowork catalogue`);
});

test('every key of the rewritten Settings lesson has Dutch on a fresh install', () => {
    const { translations, sameAsEnglish } = learnData();
    for (const key of Object.keys(GUI_DEFAULTS)) {
        if (!key.startsWith('learn.settings-preferences.')) continue;
        assert.ok(key in translations || key in NL_REWORDED || sameAsEnglish.includes(key), `${key}: no Dutch`);
    }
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

test('boot runs it after the catalogues whose Dutch it rewords, and before the routine rename', () => {
    const order = ladder();
    const me = order.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of SHIPPERS) assert.ok(order.indexOf(name) >= 0 && order.indexOf(name) < me, name);
    assert.ok(me < order.indexOf('rename-routine-i18n-2026-10'));
});

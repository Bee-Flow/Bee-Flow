/**
 * The access-control lesson after People got its Roles tab. Pins: no lesson text (English, the Dutch this migration
 * writes) calls the roles tab a read-only catalogue or "Organisation roles" any more; `was` is Dutch a catalogue of the
 * boot ladder shipped for each key; the new Dutch differs from the old and from the English and keeps the
 * placeholders; a workspace's own wording survives; a second run changes nothing; and boot runs it after the
 * catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-learn-access-roles-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, applyNl } = require('./update-nl-learn-access-roles-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-learn-access-roles-2026-12';
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;

test('the lesson no longer teaches the roles tab as a read-only catalogue', () => {
    for (const [key, text] of Object.entries(GUI_DEFAULTS)) {
        if (!key.startsWith('learn.admin-access-control.')) continue;
        assert.ok(!text.includes('Organisation roles') && !text.includes('read-only catalogue'), key);
    }
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        assert.ok(!now.includes('Organisatierollen') && !now.includes('catalogus'), key);
    }
    assert.ok(NL_REWORDED['learn.admin-access-control.two-axes.body'].now.includes('**Hoofdrol** en **Extra rollen**'));
});

test('every key is a lesson text that exists in English', () => {
    for (const key of Object.keys(NL_REWORDED)) {
        assert.ok(key.startsWith('learn.'), key);
        assert.ok(key in GUI_DEFAULTS, key);
    }
});

test('`was` is Dutch a catalogue of the boot ladder shipped for that key', () => {
    /** @type {Record<string, Set<string>>} */
    const shipped = {};
    const add = (/** @type {string} */ key, /** @type {unknown} */ value) => { if (typeof value === 'string') (shipped[key] ||= new Set()).add(value); };
    for (const [key, value] of Object.entries(require('./data/learn-content-2026-10-nl.json').translations)) add(key, value);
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
        for (const w of was) assert.ok(shipped[key] && shipped[key].has(w), `${key}: a was entry no catalogue shipped`);
    }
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
    assert.strictEqual(applyNl({ [keys[0]]: 'Eigen tekst' }).merged[keys[0]], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...fromOld.merged }).reworded, 0);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the namespace files', () => {
    const l = ladder();
    const me = l.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of ['add-nl-learn-content-2026-10-translations', 'update-nl-learn-admin-places-2026-12', 'update-nl-member-words-2026-12', 'update-nl-investigate-2026-12']) {
        assert.ok(l.indexOf(name) >= 0 && l.indexOf(name) < me, name);
    }
    assert.ok(me < l.indexOf('add-nl-namespace-files'));
});

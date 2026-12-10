/**
 * The Dutch of the Learning Center lessons on Documents and Projects. Pins: the pinned hash matches the data
 * file (so a data change re-runs the migration), every key exists in English, `was` is Dutch some catalogue of the boot
 * ladder shipped, the new Dutch keeps the placeholders and is neither the old Dutch nor the English, the new Dutch names
 * the screens as they are now, a workspace's own wording survives, a second run changes nothing, and boot runs it after
 * the catalogues it rewords.
 *
 * Run: node --test migrations/update-nl-learn-documents-projects-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-learn-documents-projects-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');
/** Keys a later round retired, or whose English placeholders changed since: update-nl-learn-refresh-2026-12 owns their Dutch now. */
const { supersedes } = require('./update-nl-learn-refresh-2026-12');

const ME = 'update-nl-learn-documents-projects-2026-12';
/** The learn catalogues whose Dutch an install may hold for these keys, in boot order. */
const SHIPPERS = ['add-nl-learn-content-2026-10-translations', 'update-nl-glossary-2026-11', 'update-nl-learn-shell-2026-11', 'update-nl-learn-gui-2026-12', 'update-nl-learn-image-switch-2026-12'];

const learnData = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-content-2026-10-nl.json'), 'utf8'));
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;
/** @returns {Record<string, string>} the Dutch add-nl-learn-content seeded before its placeholders followed the English */
const seededBefore = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-documents-projects-2026-12-nl.json'), 'utf8')).seededBefore;

test('a key whose placeholders changed is seeded with the new Dutch, and its old seed is still replaced', () => {
    const before = seededBefore();
    assert.ok(Object.keys(before).length > 0);
    const seeded = learnData().translations;
    for (const [key, old] of Object.entries(before)) {
        if (supersedes(key)) continue;
        assert.ok(NL_REWORDED[key], `${key}: not reworded`);
        assert.strictEqual(seeded[key], NL_REWORDED[key].now, `${key}: add-nl-learn-content seeds other Dutch`);
        assert.ok(NL_REWORDED[key].was.includes(old), `${key}: the old seed is not in was`);
        assert.notDeepStrictEqual(placeholders(old), placeholders(GUI_DEFAULTS[key]), `${key}: placeholders never changed`);
    }
});

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/learn-documents-projects-2026-12-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every reworded key is a lesson text that exists in English', () => {
    assert.ok(Object.keys(NL_REWORDED).length > 100);
    for (const lesson of ['projects-shared-workspace', 'templates-document-assembly', 'research-notebooks']) {
        assert.ok(Object.keys(NL_REWORDED).some((key) => key.startsWith(`learn.${lesson}.`)), lesson);
    }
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
    for (const [key, value] of Object.entries(seededBefore())) add(key, value);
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
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('the new Dutch names the screens as they are now', () => {
    const gone = [/Opdrachtpalet/, /Opdrachtenpalet/, /AI-chat tonen/, /\bAI-chat\b(?! en)/, /Invullen met AI/, /Document genereren/, /Word-sjablonen uploaden/, /Nieuw notitieboek/, /pagina Notitieboeken/, /\bKennis\*\*/, /onder Kennis/, /tabblad Kennis/, /zes tabbladen/i, /onder Leden/, /Delen met project/, /Delen stoppen/, /Lezer vooraf geselecteerd/, /Exporteren\*\*/, /Notitieboek verwijderen\?/, /Nuttige feiten uit chats onthouden/, /Overslaan AI-detectie/, /Meeting Notes Context/, /Vergadernotities als context/];
    for (const [key, { now }] of Object.entries(NL_REWORDED)) {
        for (const rx of gone) assert.ok(!rx.test(now), `${key}: still says ${rx}`);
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

test('boot runs it after the learn catalogues whose Dutch it rewords, and before the routine rename', () => {
    const order = ladder();
    const me = order.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of SHIPPERS) assert.ok(order.indexOf(name) >= 0 && order.indexOf(name) < me, name);
    assert.ok(me < order.indexOf('rename-routine-i18n-2026-10'));
});

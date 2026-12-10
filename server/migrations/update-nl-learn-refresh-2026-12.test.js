/**
 * The Dutch of the Learning Center refresh. Pins: the pinned hash matches the data file (so a data change re-runs the
 * migration), every new lesson and scenario key has Dutch, every key exists in English, `was` is Dutch some catalogue of
 * the boot ladder shipped, the new Dutch keeps the placeholders and is neither the old Dutch nor the English, the new
 * Dutch names the screens as they are now, a workspace's own wording survives, a second run changes nothing, and boot
 * runs it after the catalogues it rewords.
 *
 * Run: node --test migrations/update-nl-learn-refresh-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_TRANSLATIONS, NL_REWORDED, RETIRED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-learn-refresh-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-learn-refresh-2026-12';
/** The learn catalogues whose Dutch an install may hold for these keys, in boot order. */
const SHIPPERS = ['add-nl-learn-content-2026-10-translations', 'update-nl-glossary-2026-11', 'update-nl-learn-shell-2026-11', 'update-nl-learn-gui-2026-12', 'update-nl-learn-documents-projects-2026-12', 'update-nl-learn-admin-places-2026-12', 'update-nl-learn-bing-retired-2026-12'];
/** The lessons that are new this round: every key they have needs Dutch here. */
const NEW_LESSONS = ['chat-cards-and-forms', 'chat-web-search-sources', 'chat-incognito', 'connected-folders', 'apps-mailbox-import', 'support-inbox', 'mobile-app', 'desktop-app'];

const data = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-refresh-2026-12-nl.json'), 'utf8'));
const learnData = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-content-2026-10-nl.json'), 'utf8'));
const placeholders = (/** @type {string} */ s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const ladder = () => require('../boot/bootMigrations').NL_TRANSLATIONS;

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/learn-refresh-2026-12-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every key of the new lessons and every scenario key has Dutch', () => {
    const owned = (/** @type {string} */ key) => NEW_LESSONS.some((lesson) => key.startsWith(`learn.${lesson}.`)) || key.startsWith('learn.scenario.');
    const wanted = Object.keys(GUI_DEFAULTS).filter(owned);
    assert.ok(wanted.length > 500);
    for (const key of wanted) assert.ok(key in NL_TRANSLATIONS, `${key}: no Dutch`);
});

test('every added key is a learn text that exists in English and keeps its placeholders', () => {
    for (const [key, nl] of Object.entries(NL_TRANSLATIONS)) {
        assert.ok(key.startsWith('learn.') && key in GUI_DEFAULTS, key);
        assert.ok(nl.trim(), `${key}: empty`);
        assert.notStrictEqual(nl, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(nl), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('no other Dutch catalogue seeds or rewords the added keys', () => {
    const clashes = [];
    for (const name of ladder()) {
        if (name === ME) continue;
        const mod = require(`./${name}`);
        for (const table of [mod.NL_TRANSLATIONS, mod.NL_REWORDED]) {
            if (!table) continue;
            for (const key of Object.keys(table)) if (key in NL_TRANSLATIONS) clashes.push(`${name}: ${key}`);
        }
    }
    assert.deepStrictEqual(clashes, [], 'one key, one owner: boot order would decide the wording');
});

test('every reworded key is a lesson text that exists in English', () => {
    assert.ok(Object.keys(NL_REWORDED).length > 300);
    for (const key of Object.keys(NL_REWORDED)) {
        assert.ok(key.startsWith('learn.') && key in GUI_DEFAULTS, key);
        assert.ok(!(key in NL_TRANSLATIONS), `${key}: both added and reworded`);
    }
});

test('`was` is Dutch a catalogue of the boot ladder shipped for that key', () => {
    /** @type {Record<string, Set<string>>} */
    const shipped = {};
    const add = (/** @type {string} */ key, /** @type {unknown} */ value) => { if (typeof value === 'string') (shipped[key] ||= new Set()).add(value); };
    for (const [key, value] of Object.entries(data().seededBefore)) add(key, value);
    const documentsProjects = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'learn-documents-projects-2026-12-nl.json'), 'utf8'));
    for (const [key, value] of Object.entries(documentsProjects.seededBefore || {})) add(key, value);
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

test('a key whose placeholders changed is seeded with the new Dutch, and its old seed is still replaced', () => {
    const before = data().seededBefore;
    assert.ok(Object.keys(before).length > 0);
    const seeded = learnData().translations;
    for (const [key, old] of Object.entries(before)) {
        assert.ok(NL_REWORDED[key], `${key}: not reworded`);
        assert.strictEqual(seeded[key], NL_REWORDED[key].now, `${key}: add-nl-learn-content seeds other Dutch`);
        assert.ok(NL_REWORDED[key].was.includes(old), `${key}: the old seed is not in was`);
    }
});

test('the new Dutch differs from the old and from the English, and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
});

test('the new Dutch names the screens as they are now', () => {
    const gone = [/Destructieve synchronisatie/, /Verleend aan alle leden/, /Toegekend aan alle leden/, /capability \*\*app_studio\*\*/, /`app_studio`/, /\bBeheer → (AI-configuratie|Platformdiensten|Guardrailbibliotheek|Aanmelden en SSO|Licentie en functies)/, /tabblad Samenvatting/, /Tabblad Bewaartermijn/, /met New Chat/, /vijf segmenten/];
    const texts = [...Object.entries(NL_TRANSLATIONS), ...Object.entries(NL_REWORDED).map(([key, { now }]) => [key, now])];
    for (const [key, text] of texts) {
        for (const rx of gone) assert.ok(!rx.test(text), `${key}: still says ${rx}`);
    }
});

test('retired keys are gone from the English and from the learn catalogue that seeds fresh installs', () => {
    assert.ok(RETIRED.size > 0);
    const seeded = learnData().translations;
    for (const key of RETIRED) {
        assert.ok(!(key in GUI_DEFAULTS), `${key}: still in English`);
        assert.ok(!(key in seeded), `${key}: still seeded`);
    }
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const keys = Object.keys(NL_REWORDED);
    const old = Object.fromEntries(keys.map((k) => [k, NL_REWORDED[k].was[0]]));
    const fromOld = applyNl({ ...old, unrelated: 'blijft' });
    for (const k of keys) assert.strictEqual(fromOld.merged[k], NL_REWORDED[k].now, k);
    for (const k of Object.keys(NL_TRANSLATIONS)) assert.strictEqual(fromOld.merged[k], NL_TRANSLATIONS[k], k);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(fromOld.reworded, keys.length);
    assert.strictEqual(fromOld.added, Object.keys(NL_TRANSLATIONS).length);
    assert.strictEqual(applyNl({}).reworded, keys.length);
    assert.strictEqual(applyNl({ [keys[0]]: 'Eigen tekst' }).merged[keys[0]], 'Eigen tekst');
    const [firstAdded] = Object.keys(NL_TRANSLATIONS);
    assert.strictEqual(applyNl({ [firstAdded]: 'Eigen tekst' }).merged[firstAdded], 'Eigen tekst');
    const again = applyNl({ ...fromOld.merged });
    assert.strictEqual(again.reworded, 0);
    assert.strictEqual(again.added, 0);
});

test('boot runs it after the learn catalogues whose Dutch it rewords, and before the routine rename', () => {
    const order = ladder();
    const me = order.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const name of SHIPPERS) assert.ok(order.indexOf(name) >= 0 && order.indexOf(name) < me, name);
    assert.ok(me < order.indexOf('rename-routine-i18n-2026-10'));
});

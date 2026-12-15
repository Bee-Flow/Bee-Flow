/**
 * The Dutch for the automation builder of design handoff 5. Two silent
 * failure modes are pinned here: a Dutch key that matches no English key is
 * stored and never read, and an English key without Dutch leaves one English
 * sentence in an otherwise Dutch screen. Neither shows an error anywhere.
 *
 * Run: node --test migrations/add-nl-builder-handoff5-translations.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_TRANSLATIONS, SAME_AS_ENGLISH, applyNl } = require('./add-nl-builder-handoff5-translations');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

// Namespaces that exist only because of handoff 5, so every English key
// under them must have Dutch here (or be declared identical).
// `automations.repeating.` moved to add-nl-repeating-work-translations when the
// "Find repeating work" page was rebuilt (2026-10); its test owns it now.
const OWNED_PREFIXES = [
    'automations.agent_step.', 'automations.aiact.', 'automations.golive.', 'automations.header.',
    'automations.holidays.', 'automations.library.', 'automations.notify.', 'automations.people.',
    'automations.ready.', 'automations.role.', 'automations.schedule.', 'automations.settings.',
    'automations.sharing.', 'automations.status.', 'automations.step_error.', 'automations.templates.',
    'automations.versions.', 'runs.day.', 'runs.duration.', 'runs.how.', 'runs.io.', 'runs.log.', 'runs.noun.',
    'runs.reason.', 'runs.sentence.', 'runs.tab.', 'runs.timeline.', 'runs.waited.',
];

// Keys added later under these prefixes whose Dutch ships in another
// catalogue: one key, one owner.
const namespaces = require('./add-nl-namespace-files');
const OWNED_ELSEWHERE = new Set([
    ...Object.keys(require('./add-nl-builder-mapping-translations').NL_TRANSLATIONS),
    ...Object.keys(namespaces.NL_TRANSLATIONS),
    ...namespaces.SAME_AS_ENGLISH,
]);

test('every English key in the handoff 5 namespaces has Dutch (or is declared identical)', () => {
    const same = new Set(SAME_AS_ENGLISH);
    const untranslated = Object.keys(GUI_DEFAULTS)
        .filter((k) => OWNED_PREFIXES.some((p) => k.startsWith(p)) && !OWNED_ELSEWHERE.has(k) && !(k in NL_TRANSLATIONS) && !same.has(k));
    assert.deepStrictEqual(untranslated, []);
});

test('no dashes as punctuation in the new text, in either language', () => {
    for (const [k, v] of Object.entries(NL_TRANSLATIONS)) {
        assert.ok(!/[–—]/.test(v), `${k} (nl) uses a dash`);
        assert.ok(!/[–—]/.test(GUI_DEFAULTS[k]), `${k} (en) uses a dash`);
    }
});

test('the artboard words are the ones used', () => {
    assert.strictEqual(NL_TRANSLATIONS['automations.header.status_never_live'], 'Concept · nog nooit live');
    assert.strictEqual(NL_TRANSLATIONS['automations.header.make_live'], 'v{version} live zetten');
    assert.strictEqual(NL_TRANSLATIONS['automations.settings.sharing'], 'Wie mag wat');
    assert.strictEqual(NL_TRANSLATIONS['runs.tab.run_again'], 'Nog eens met deze invoer');
    assert.strictEqual(NL_TRANSLATIONS['automations.versions.milestonesOnly'], 'Alleen mijlpalen');
});

test('a blob without the keys gets all of them, a workspace\'s own wording is kept', () => {
    const { merged, added } = applyNl({});
    assert.strictEqual(added, Object.keys(NL_TRANSLATIONS).length);
    assert.deepStrictEqual(merged, NL_TRANSLATIONS);

    const own = applyNl({ 'automations.header.activate': 'Aanzetten' });
    assert.strictEqual(own.merged['automations.header.activate'], 'Aanzetten');
    assert.strictEqual(own.added, Object.keys(NL_TRANSLATIONS).length - 1);
});

test('a second run changes nothing', () => {
    const first = applyNl({});
    const second = applyNl({ ...first.merged });
    assert.strictEqual(second.added, 0);
    assert.deepStrictEqual(second.merged, first.merged);
});

test('the pinned data hash matches the data file, so a data change re-runs the migration', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const { DATA_SHA256 } = require('./add-nl-builder-handoff5-translations');
    const actual = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(__dirname, 'data', 'builder-handoff5-nl.json')))
        .digest('hex');
    assert.strictEqual(DATA_SHA256, actual,
        'data/builder-handoff5-nl.json changed: set DATA_SHA256 in add-nl-builder-handoff5-translations.js to ' + actual
        + ' so installs that already ran this migration run it again');
});

test('a reworded key replaces the Dutch that shipped before, and only that Dutch', () => {
    const { NL_REWORDED } = require('./add-nl-builder-handoff5-translations');
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        assert.ok(NL_TRANSLATIONS[key], `${key} has current Dutch`);
        assert.notStrictEqual(NL_TRANSLATIONS[key], was, `${key}: the data file holds the new wording`);
        const shipped = applyNl({ [key]: was });
        assert.strictEqual(shipped.merged[key], NL_TRANSLATIONS[key], key);
        const own = applyNl({ [key]: 'Eigen tekst van de werkruimte' });
        assert.strictEqual(own.merged[key], 'Eigen tekst van de werkruimte', key);
    }
    const all = Object.fromEntries(Object.entries(NL_REWORDED).map(([k, v]) => [k, v.was]));
    assert.strictEqual(applyNl({ ...all }).reworded, Object.keys(NL_REWORDED).length);
    assert.strictEqual(applyNl(applyNl({ ...all }).merged).reworded, 0, 'a second run rewords nothing');
});

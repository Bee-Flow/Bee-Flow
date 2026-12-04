/**
 * The Dutch of the glossary round. Pins: the pinned hash matches the data file (so a data change re-runs the
 * migration), every key exists in English, the new Dutch keeps the placeholders, says Bee / Vergaderingen /
 * opdracht / Bewerker / Lezer / je where the old Dutch did not, a workspace's own wording survives, a missing key
 * gets the new text, a second run changes nothing, and boot runs it after the catalogues it rewords.
 *
 * Run: node --test migrations/update-nl-glossary-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_REWORDED, DATA_SHA256, dataHash, applyNl } = require('./update-nl-glossary-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');
const { NL_TRANSLATIONS: BOOT_LIST } = require('../boot/bootMigrations');

const ME = 'update-nl-glossary-2026-11';
const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const entries = Object.entries(NL_REWORDED);

/**
 * English keys retired AFTER this migration shipped (the editor Ask Bee panels, 2026-12). The migration has run on
 * every existing install, so its Dutch rows for these keys stay (stored and never read); editing the applied data
 * would only make fresh installs differ from old ones.
 */
const RETIRED_SINCE = new Set([
    'documents.workspace.ai_assistant',
    'documents.workspace.assistant_mode',
    'spreadsheet.ask.busy',
    'spreadsheet.ask.button',
    'spreadsheet.ask.input_label',
    'spreadsheet.ask.placeholder',
    'spreadsheet.ask.placeholder_read_only',
    'spreadsheet.ask.result',
    'spreadsheet.assistant.close',
    'spreadsheet.assistant.failed',
    'spreadsheet.assistant.input_label',
    'spreadsheet.assistant.open',
    'spreadsheet.assistant.title',
]);

test('the pinned hash matches the data file, so a data change re-runs the migration', () => {
    assert.strictEqual(DATA_SHA256, dataHash(), `data/glossary-2026-11-nl.json changed: set DATA_SHA256 in ${ME}.js to ${dataHash()}`);
});

test('every key exists in English, keeps its placeholders and is really reworded', () => {
    assert.ok(entries.length > 300);
    for (const [k, { was, now }] of entries) {
        if (RETIRED_SINCE.has(k)) continue;
        assert.ok(k in GUI_DEFAULTS, k);
        assert.ok(now.trim(), `${k}: empty`);
        assert.ok(!was.includes(now), `${k}: not reworded`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[k]), k);
    }
});

test('the new Dutch follows the glossary', () => {
    for (const [k, { now }] of entries) {
        assert.doesNotMatch(now, /\b[Dd]e AI\b(?!-)|\bAI-assistent\b|@ai\b|\b[Dd]e assistent\b/, `${k}: the AI is Bee`);
        assert.doesNotMatch(now, /\bVergadernotities\b|\bMeeting Notes\b/, `${k}: the place is Vergaderingen`);
        assert.doesNotMatch(now, /\b(u|uw)\b/, `${k}: je, never u`);
        assert.doesNotMatch(now, /\bKan meedoen\b|\bMag meekijken\b|\been editor\b/, `${k}: Eigenaar, Bewerker, Lezer`);
        if (k.startsWith('cowork')) assert.doesNotMatch(now, /\b[Tt]aak\b|\b[Tt]aken\b/, `${k}: Cowork work is an opdracht`);
    }
    assert.strictEqual(NL_REWORDED['chat.composer.placeholder_direct'].now, 'Bericht aan Bee...');
    assert.strictEqual(NL_REWORDED['project_members.invite_take_part'].now, 'Bewerker');
    assert.strictEqual(NL_REWORDED['project_members.invite_only_read'].now, 'Lezer');
    assert.strictEqual(NL_REWORDED['sidebar.meeting_notes'].now, 'Vergaderingen');
    assert.strictEqual(NL_REWORDED['chat.composer.skills'].now, 'Vaardigheden');
    assert.strictEqual(NL_REWORDED['chat.composer.tools_web_search'].now, 'Zoeken op internet');
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const old = Object.fromEntries(entries.filter(([, { was }]) => was.length).map(([k, { was }]) => [k, was[0]]));
    const first = applyNl({ ...old, 'sidebar.meeting_notes': 'Onze overleggen', unrelated: 'blijft' });
    assert.strictEqual(first.merged['sidebar.meeting_notes'], 'Onze overleggen', 'an organisation\'s own wording stays');
    assert.strictEqual(first.merged['project_members.invite_take_part'], 'Bewerker');
    assert.strictEqual(first.merged.unrelated, 'blijft');
    assert.strictEqual(applyNl({}).merged['chat.composer.skills'], 'Vaardigheden', 'a missing key gets the new text');
    assert.strictEqual(applyNl({ ...first.merged }).reworded, 0);
});

test('boot runs it after the earlier rewordings and before the namespace files', () => {
    const at = BOOT_LIST.indexOf(ME);
    assert.ok(at > -1, 'add it to the NL_TRANSLATIONS list in boot/bootMigrations.js');
    for (const before of ['update-nl-meetings-glossary-2026-11', 'update-nl-admin-clarity-2026-11', 'add-nl-fix-english-2026-10-translations']) {
        assert.ok(BOOT_LIST.indexOf(before) < at, `${before} runs first`);
    }
    assert.ok(BOOT_LIST.indexOf('add-nl-namespace-files') > at);
});

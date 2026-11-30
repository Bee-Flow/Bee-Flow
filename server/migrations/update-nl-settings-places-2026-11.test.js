/**
 * The Dutch for copy that named a renamed settings page. Pins: every reworded
 * key exists in English, every `was` is Dutch that really shipped (so existing
 * installs match it), the new Dutch differs from the old and from the English,
 * keeps the placeholders and no longer names the old page, a workspace's own
 * wording survives, a second run changes nothing, and boot runs it after the
 * catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-settings-places-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, NL_NEVER_RELEASED, applyNl } = require('./update-nl-settings-places-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-settings-places-2026-11';
const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const SHIPPERS = ['add-nl-learning-foundations-translations', 'update-nl-memory-2026-10', 'add-nl-hardcoded-integrations-agents-2026-10-translations', 'update-nl-glossary-2026-11'];

/** Every Dutch value the other catalogues ship, as source text (JSON data included). */
function shippedDutch() {
    const out = [];
    for (const f of fs.readdirSync(__dirname)) {
        if (!/^(add|update)-nl-.*\.js$/.test(f) || f.endsWith('.test.js') || f.startsWith(ME)) continue;
        out.push(fs.readFileSync(path.join(__dirname, f), 'utf8'));
    }
    const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) walk(path.join(dir, e.name));
            else if (e.name.endsWith('.json')) out.push(fs.readFileSync(path.join(dir, e.name), 'utf8'));
        }
    };
    walk(path.join(__dirname, 'data'));
    return out.join('\n');
}

test('every reworded key exists in English and names the page that exists now', () => {
    for (const key of Object.keys(NL_REWORDED)) assert.ok(key in GUI_DEFAULTS, key);
    for (const key of Object.keys(NL_REWORDED)) {
        assert.doesNotMatch(GUI_DEFAULTS[key], /Settings [›→] (Security|Preferences|Learning Center)|in Preferences\b/, key);
    }
});

test('`was` is Dutch that shipped, so existing installs match it', () => {
    const shipped = shippedDutch();
    // The connections key shipped in the namespace file i18n/defaults/nl/admin_connections.json (v2026.11.27.1),
    // which now carries the new text: its old text is pinned here instead.
    const fromNamespaceFile = { 'admin_connections.mcp_connect_org_desc': 'Elk lid maakt een eigen token aan bij Instellingen › Beveiliging › MCP-tokens en zet die op de plek van <token>.' };
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        for (const old of was) {
            if (fromNamespaceFile[key] === old) continue;
            assert.ok(shipped.includes(JSON.stringify(old).slice(1, -1)) || shipped.includes(old), `${key}: "${old}" never shipped`);
        }
    }
});

test('the new Dutch differs from the old and the English, keeps the placeholders and names the new page', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
        assert.doesNotMatch(now, /Beveiliging|Voorkeuren|Learning Center/, key);
    }
});

test('the namespace file carries the same Dutch, so a fresh install and an upgraded one read the same', () => {
    const nl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', 'defaults', 'nl', 'admin_connections.json'), 'utf8'));
    const key = 'admin_connections.mcp_connect_org_desc';
    assert.strictEqual(nl.translations[key], NL_REWORDED[key].now);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const key = 'tour.done.body';
    const fromOld = applyNl({ [key]: NL_REWORDED[key].was[0], unrelated: 'blijft' });
    assert.strictEqual(fromOld.merged[key], NL_REWORDED[key].now);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(applyNl({ [key]: 'Eigen tekst' }).merged[key], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...applyNl({}).merged }).reworded, 0);
});

test('wording that was never released is brought back, and only that exact wording', () => {
    const key = 'member_settings.bee_privacy';
    assert.strictEqual(applyNl({ [key]: 'Bee en privacy' }).merged[key], 'Geheugen');
    // Missing: the namespace file fills it. Own wording: stays.
    assert.ok(!(key in applyNl({}).merged));
    assert.strictEqual(applyNl({ [key]: 'Eigen naam' }).merged[key], 'Eigen naam');
    for (const [k, { was, now }] of Object.entries(NL_NEVER_RELEASED)) {
        assert.ok(k in GUI_DEFAULTS, k);
        assert.ok(was.every((old) => /Bee en privacy|wanneer Bee meedoet/.test(old)) && !/Bee en privacy/.test(now), k);
    }
    const nl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', 'defaults', 'nl', 'member_settings.json'), 'utf8'));
    assert.strictEqual(nl.translations[key], NL_NEVER_RELEASED[key].now);
    assert.strictEqual(nl.translations['member_settings.bee_privacy_intro'], NL_NEVER_RELEASED['member_settings.bee_privacy_intro'].now);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the namespace files', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const shipper of SHIPPERS) {
        const at = ladder.indexOf(shipper);
        assert.ok(at >= 0 && at < me, `${shipper} must run first`);
    }
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

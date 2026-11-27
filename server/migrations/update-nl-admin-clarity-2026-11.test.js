/**
 * The Dutch of the admin clarity round. Pins: every reworded key exists in
 * English, every `was` is Dutch that really shipped (so existing installs match
 * it), the new Dutch differs from the old and from the English and keeps the
 * placeholders, a workspace's own wording survives, a second run changes
 * nothing, and boot runs it after the catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-admin-clarity-2026-11.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, applyNl } = require('./update-nl-admin-clarity-2026-11');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const SHIPPERS = ['add-nl-ui-complete-2026-10-translations', 'update-nl-admin-dashboard-2026-11', 'add-nl-compliance-center-translations'];

/** Every Dutch value the other catalogues ship, as source text (JSON data included). */
function shippedDutch() {
    const out = [];
    for (const f of fs.readdirSync(__dirname)) {
        if (!/^(add|update)-nl-.*\.js$/.test(f) || f.endsWith('.test.js') || f.startsWith('update-nl-admin-clarity')) continue;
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

test('every reworded key exists in English', () => {
    for (const key of Object.keys(NL_REWORDED)) assert.ok(key in GUI_DEFAULTS, key);
});

test('`was` is Dutch that shipped, so existing installs match it', () => {
    const shipped = shippedDutch();
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        for (const old of was) assert.ok(shipped.includes(JSON.stringify(old).slice(1, -1)), `${key}: "${old}" never shipped`);
    }
});

test('the new Dutch differs from the old and the English and keeps the placeholders', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
    }
    assert.ok(!/Destructie/.test(NL_REWORDED['azure.sync_destructive'].now));
    assert.match(NL_REWORDED['compliance.checks.gdpr_art32_ear.desc'].now, /Nieuwe organisaties beginnen op Managed/);
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const key = 'azure.sync_destructive';
    const fromOld = applyNl({ [key]: NL_REWORDED[key].was[0], unrelated: 'blijft' });
    assert.strictEqual(fromOld.merged[key], NL_REWORDED[key].now);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(applyNl({ [key]: 'Eigen tekst' }).merged[key], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...applyNl({}).merged }).reworded, 0);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the routine rename', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf('update-nl-admin-clarity-2026-11');
    assert.ok(me > 0, 'not in the boot ladder');
    for (const shipper of SHIPPERS) {
        const at = ladder.indexOf(shipper);
        assert.ok(at >= 0 && at < me, `${shipper} must run first`);
    }
    assert.ok(me < ladder.indexOf('rename-routine-i18n-2026-10'));
});

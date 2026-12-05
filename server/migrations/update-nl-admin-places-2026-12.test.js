/**
 * The Dutch for copy that named admin places by their old names. Pins: every
 * reworded key exists in English and no longer names an old place, every `was`
 * is Dutch that really shipped (so existing installs match it), the new Dutch
 * differs from the old and from the English, keeps the placeholders and names
 * no old place, the namespace files carry the same Dutch, a workspace's own
 * wording survives, a second run changes nothing, and boot runs it after the
 * catalogues whose Dutch it rewords.
 *
 * Run: node --test migrations/update-nl-admin-places-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { NL_REWORDED, applyNl } = require('./update-nl-admin-places-2026-12');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const ME = 'update-nl-admin-places-2026-12';
const placeholders = (s) => [...String(s).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]).sort();
const SHIPPERS = ['add-nl-ui-complete-2026-10-translations', 'add-nl-teams-setup-2026-11-translations', 'update-nl-admin-dashboard-2026-11', 'update-nl-glossary-2026-11', 'update-nl-learn-documents-projects-2026-12'];
const OLD_PLACE_EN = /Admin dashboard|Whole server|Users & Groups|Users & groups|Organisation settings|Org Settings|AI Config\b|Security (?:→|›|>) (?:Users|SSO)|Settings → Organisation|Access › Ceiling|Admin, Security|Admin, Access|Organisation → (?:Nextcloud|Roles|Integrations)|Integrations → Email|Settings → License|^\p{Extended_Pictographic}/u;
const OLD_PLACE_NL = /Beheerdashboard|Hele server|Gebruikers (?:en|&) groepen|organisatie-instellingen|AI Config\b|Beveiliging (?:→|›|>) (?:Gebruikers|SSO)|Instellingen → |Plafond|Beheer, |Organisatie → (?:Nextcloud|Rollen|Koppelingen|Integraties)|Integraties → E-mail|beveiligingsinstellingen|Gebruikersbeheer|^\p{Extended_Pictographic}/u;

// Shipped in the namespace files i18n/defaults/nl/*.json, which now carry the new text: their old text is pinned here.
const FROM_NAMESPACE_FILES = {
    'org_signin.unavailable_not_set_up': 'Nog niet ingesteld op deze server. Een platformbeheerder stelt dit in onder Hele server › Identiteit en toegang › Aanmelden en SSO.',
    'sso_licence.microsoft_locked_message': 'Single sign-on met Microsoft vraagt om de SSO-functie van een Enterprise-licentie. Zonder die functie kun je de inlog-app hier en onder Beveiliging > SSO niet instellen.',
    'admin_platform.org_modal_integrations_hint': 'Welke integraties deze organisatie mag gebruiken, kies je bij Toegang › Plafond. Een oudere lijst op de organisatie kan die keuze nog beperken.',
    'admin_platform.org_modal_integrations_manage': 'Kiezen bij Toegang › Plafond',
};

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

test('every reworded key exists in English, and the English names no old place', () => {
    for (const key of Object.keys(NL_REWORDED)) {
        assert.ok(key in GUI_DEFAULTS, key);
        if (key.startsWith('learn.')) continue; // lessons: only the quote changed; the driver rewrites their menu paths
        assert.doesNotMatch(GUI_DEFAULTS[key], OLD_PLACE_EN, key);
    }
});

test('the two lessons quote the Access page sentence as it reads now, in English and Dutch', () => {
    const en = `${GUI_DEFAULTS['admin_org.access_matrix_no_groups_a']} ${GUI_DEFAULTS['admin_org.access_matrix_users_groups']} ${GUI_DEFAULTS['admin_org.access_matrix_no_groups_b']}`;
    assert.strictEqual(en, 'No groups yet. Create groups under Admin → People → Groups to grant capabilities per team.');
    const nl = `Nog geen groepen. Maak groepen aan onder ${NL_REWORDED['admin_org.access_matrix_users_groups'].now} om mogelijkheden per team toe te kennen.`;
    for (const key of ['learn.integrations-org-access.scopes.body', 'learn.admin-governance.checklist.feedback']) {
        assert.ok(GUI_DEFAULTS[key].includes(en), `${key}: English quote`);
        assert.ok(NL_REWORDED[key].now.includes(nl), `${key}: Dutch quote`);
    }
});

test('`was` is Dutch that shipped, so existing installs match it', () => {
    const shipped = shippedDutch();
    for (const [key, { was }] of Object.entries(NL_REWORDED)) {
        for (const old of was) {
            if (FROM_NAMESPACE_FILES[key] === old) continue;
            assert.ok(shipped.includes(JSON.stringify(old).slice(1, -1)) || shipped.includes(old), `${key}: "${old.slice(0, 80)}" never shipped`);
        }
    }
});

test('the new Dutch differs from the old and the English, keeps the placeholders and names no old place', () => {
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        assert.ok(now.trim() && !was.includes(now), `${key}: not reworded`);
        assert.notStrictEqual(now, GUI_DEFAULTS[key], `${key}: English copied`);
        assert.deepStrictEqual(placeholders(now), placeholders(GUI_DEFAULTS[key]), key);
        if (!key.startsWith('learn.')) assert.doesNotMatch(now, OLD_PLACE_NL, key);
    }
});

test('the namespace files carry the same Dutch, so a fresh install and an upgraded one read the same', () => {
    for (const key of Object.keys(FROM_NAMESPACE_FILES)) {
        const file = path.join(__dirname, '..', 'i18n', 'defaults', 'nl', `${key.split('.')[0]}.json`);
        const nl = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.strictEqual(nl.translations[key], NL_REWORDED[key].now, key);
        assert.deepStrictEqual(NL_REWORDED[key].was, [FROM_NAMESPACE_FILES[key]], key);
    }
});

test('old shipped Dutch and a missing key get the new text; own wording stays; a second run changes nothing', () => {
    const key = 'support.access.no_groups';
    const fromOld = applyNl({ [key]: NL_REWORDED[key].was[0], unrelated: 'blijft' });
    assert.strictEqual(fromOld.merged[key], NL_REWORDED[key].now);
    assert.strictEqual(fromOld.merged.unrelated, 'blijft');
    assert.strictEqual(applyNl({ [key]: 'Eigen tekst' }).merged[key], 'Eigen tekst');
    assert.strictEqual(applyNl({ ...applyNl({}).merged }).reworded, 0);
});

test('boot runs it after the catalogues whose Dutch it rewords, and before the routine rename and the namespace files', () => {
    const { NL_TRANSLATIONS: ladder } = require('../boot/bootMigrations');
    const me = ladder.indexOf(ME);
    assert.ok(me > 0, 'not in the boot ladder');
    for (const shipper of SHIPPERS) {
        const at = ladder.indexOf(shipper);
        assert.ok(at >= 0 && at < me, `${shipper} must run first`);
    }
    assert.ok(me < ladder.indexOf('rename-routine-i18n-2026-10'));
    assert.ok(me < ladder.indexOf('add-nl-namespace-files'));
});

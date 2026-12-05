#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the Learning Center lessons that sent an administrator to the old admin dashboard (Dec 2026). The admin
 * dashboard is now Beheer, the third workspace of the app shell (Chat | Studio | Beheer), with an Organisatie side and a
 * Server side; its menu lists pages, and a page's sections are tabs in its header. A lesson that sends someone there
 * now says "Beheer → <pagina>" or "Beheer → <pagina> → <tabblad>", without the group and without "Hele server":
 *   - Beheerdashboard → Werkruimte → Mensen is Beheer → Mensen; Instellingen → Organisatie → Gebruikers & groepen too;
 *   - Licentie en gebruik and Organisatiegegevens are tabs of Beheer → Organisatie; the organisation's Modellen and
 *     Gesprekken are tabs of Beheer → Chat en modellen; Versleuteling and Voorkeursmethode voor inloggen are tabs of
 *     Beheer → Beveiliging; Status van integraties and Automatiseringen are tabs of Beheer → Koppelingen;
 *   - Toegang → Toekenningen is Beheer → Toegang (the page opens on Wie krijgt het), Toegang → Plafond is
 *     Beheer → Toegang → Wat de organisatie mag gebruiken;
 *   - the server pages (AI-configuratie, Platformdiensten, Aanmelden en SSO, Guardrailbibliotheek, Licentie en
 *     functies) are Beheer → <pagina>; a menu "rij" is a page or a tab.
 *
 * The data is data/learn-admin-places-2026-12-nl.json: `{ "reworded": { "<key>": { "nl": "<new Dutch>", "was": [...] } } }`.
 * `was` is every Dutch an install may hold for the key: what the learn catalogues of the boot ladder seeded or reworded
 * (add-nl-learn-content-2026-10-translations, update-nl-admin-dashboard-2026-11, update-nl-learn-shell-2026-11,
 * update-nl-learn-gui-2026-12, update-nl-admin-places-2026-12 and the rest).
 *
 * NL_REWORDED: replaced only while a workspace still has old shipped Dutch (`was`), or has no Dutch for the key, so
 * an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js), after the catalogues
 * whose Dutch it rewords. Manual:
 *   node server/migrations/update-nl-learn-admin-places-2026-12.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'learn-admin-places-2026-12-nl.json');

/**
 * sha256 of data/learn-admin-places-2026-12-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum
 * changes and knows nothing about the data file; pinning the data's hash here makes every data change a change to this
 * file. The test fails until it is updated.
 */
const DATA_SHA256 = '3dc092a3f37bd8a105d8dea2a98f6ab6324bba280997300dc590b2f65c29fde5';

/** @returns {string} hex sha256 of the data file */
function dataHash() {
    return crypto.createHash('sha256').update(fs.readFileSync(DATA_FILE)).digest('hex');
}

/** @returns {Readonly<Record<string, { readonly was: readonly string[], readonly now: string }>>} */
function loadReworded() {
    /** @type {{ reworded: Record<string, { nl: string, was: string[] }> }} */
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    /** @type {Record<string, { readonly was: readonly string[], readonly now: string }>} */
    const table = {};
    for (const [key, { nl, was }] of Object.entries(data.reworded)) table[key] = Object.freeze({ was: Object.freeze([...was]), now: nl });
    return Object.freeze(table);
}

const NL_REWORDED = loadReworded();

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let reworded = 0;
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still old shipped text -> replace; anything else is the workspace's own.
        if (!merged[key] || was.includes(merged[key])) {
            if (merged[key] !== now) reworded++;
            merged[key] = now;
        }
    }
    return { merged, reworded };
}

async function up() {
    const languageStore = require('../stores/languageStore');
    let reworded = 0;
    await languageStore.mutateGUITranslations('nl', (/** @type {Record<string, string>} */ current) => {
        const result = applyNl(current);
        reworded = result.reworded;
        return result.merged;
    });
    if (reworded > 0) {
        console.log(`[Migration] update-nl-learn-admin-places-2026-12 applied (${reworded} reworded)`);
    }
    return { reworded };
}

module.exports = { up, applyNl, NL_REWORDED, DATA_SHA256, dataHash };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}

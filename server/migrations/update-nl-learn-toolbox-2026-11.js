#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the three Webpages lessons after webpages moved from Studio to the Toolbox (Nov 2026). The lessons now
 * teach the app as it is: webpages live in Apps (the sidebar row that holds applications, forms and webpages; once called the Toolbox), a page is
 * made only by describing it ("Beschrijf de pagina…" → "Bouwen") and changed with "Vraag Bee om hem te wijzigen", the
 * code editor is under ⋯ → Geavanceerd → Code bewerken, who can open a page is the Delen venster (Alleen jij, Hele
 * organisatie, groepen, Externe link) and "Wijzigingen publiceren" ships a later change. The old Dutch taught Studio →
 * Webpagina's, "Alle opties" → naam → "Aanmaken", the audience capsule and "Opnieuw publiceren".
 *
 * The data is data/learn-toolbox-2026-11-nl.json: `{ "reworded": { "<key>": { "nl": "<new Dutch>", "was": [...] } } }`.
 * `was` is the Dutch add-nl-learn-content-2026-10-translations seeded for the key (no later catalogue reworded these).
 *
 * NL_REWORDED: replaced only while a workspace still has old shipped Dutch (`was`), or has no Dutch for the key, so
 * an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-learn-toolbox-2026-11.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'learn-toolbox-2026-11-nl.json');

/**
 * sha256 of data/learn-toolbox-2026-11-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum changes
 * and knows nothing about the data file; pinning the data's hash here makes every data change a change to this file.
 * The test fails until it is updated.
 */
const DATA_SHA256 = 'a595632e22d77645c08c1fce6254e53a634024a1667d8d864ab3ebd7cf1da4d9';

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
        console.log(`[Migration] update-nl-learn-toolbox-2026-11 applied (${reworded} reworded)`);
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

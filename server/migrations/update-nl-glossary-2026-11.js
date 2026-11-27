#!/usr/bin/env node
// @typecheck strict
/**
 * One word per thing in the member screens (Nov 2026), the Dutch half of the glossary round:
 *   - the AI is "Bee" ("de AI", "de assistent", "AI-assistent", "@ai" become "Bee" / "@Bee");
 *   - the meetings place is "Vergaderingen", never "Vergadernotities" or "Meeting Notes" as a place, and a
 *     meeting in the project screens is a "vergadering";
 *   - Cowork work is an "opdracht", not a "taak" (a taak is a project to-do);
 *   - roles are Eigenaar, Bewerker and Lezer ("Kan meedoen" / "Kan alleen lezen" / "Mag meekijken" go);
 *   - "je", never "u"; "Vaardigheden", "Zoeken op internet", "Herinnering toevoegen", "Instructies",
 *     "Koppelingen", "Lesprogramma" and "Eindopdracht" where English was left or two words were used.
 *
 * The data is data/glossary-2026-11-nl.json: `{ "reworded": { "<key>": { "nl": "<new Dutch>", "was": [...] } } }`.
 * `was` is the Dutch an install holds for the key after every catalogue before this one ran (empty when the key
 * had no Dutch: it was declared the same as the English, like "Skills").
 *
 * NL_REWORDED: replaced only while a workspace still has that shipped Dutch (`was`), or has no Dutch for the key,
 * so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-glossary-2026-11.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'glossary-2026-11-nl.json');

/**
 * sha256 of data/glossary-2026-11-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum changes
 * and knows nothing about the data file; pinning the data's hash here makes every data change a change to this file.
 * The test fails until it is updated.
 */
const DATA_SHA256 = '38b03605b2e0bfd8529541744c95573571d572f9aaf246fb379c18bb189e13e9';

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
        // Missing -> write the current text; still shipped text -> replace; anything else is the workspace's own.
        if (!merged[key] || was.includes(merged[key])) {
            if (merged[key] !== now) reworded++;
            merged[key] = now;
        }
    }
    return { merged, added: 0, reworded };
}

async function up() {
    const languageStore = require('../stores/languageStore');
    let reworded = 0;
    await languageStore.mutateGUITranslations('nl', (/** @type {Record<string, string>} */ current) => {
        const result = applyNl(current);
        reworded = result.reworded;
        return result.merged;
    });
    if (reworded > 0) console.log(`[Migration] update-nl-glossary-2026-11 applied (${reworded} reworded)`);
    return { added: 0, reworded };
}

module.exports = { up, applyNl, NL_REWORDED, DATA_SHA256, dataHash };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}

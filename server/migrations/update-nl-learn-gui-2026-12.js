#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the Learning Center lessons after the member interface round (Dec 2026). The lessons now teach the app as
 * it is: Help as the last section of Settings (the account menu holds Settings, Licht / Donker / Systeem and Uitloggen),
 * the Leercentrum under Meer, the chat list as Vastgezet and Chats in the sidebar, the composer's + menu (Bestanden
 * uploaden, Op internet zoeken, Afbeelding as a switch with its pill, Maken with Muziek of video maken, Kennis,
 * Vaardigheden with one pill, Apps), webpages made in Studio and opened under Meer, Cowork's own words (opdracht,
 * Opdrachtvoorbeeld bekijken, Controleer je opdracht, Bee zoekt het elke keer uit), the agent templates without a fixed
 * number, and examples that name no provider a reader may not have (your mail, your file storage, single sign-on).
 *
 * The data is data/learn-gui-2026-12-nl.json: `{ "reworded": { "<key>": { "nl": "<new Dutch>", "was": [...] } } }`.
 * `was` is every Dutch an install may hold for the key: what the learn catalogues of the boot ladder seeded or reworded
 * (add-nl-learning-foundations-translations, add-nl-learn-content-2026-10-translations, update-nl-learn-cowork-2026-11,
 * update-nl-learn-shell-2026-11, update-nl-learn-toolbox-2026-11 and the rest).
 *
 * NL_REWORDED: replaced only while a workspace still has old shipped Dutch (`was`), or has no Dutch for the key, so
 * an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-learn-gui-2026-12.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'learn-gui-2026-12-nl.json');

/**
 * sha256 of data/learn-gui-2026-12-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum changes
 * and knows nothing about the data file; pinning the data's hash here makes every data change a change to this file.
 * The test fails until it is updated.
 */
const DATA_SHA256 = 'f30f40f111e11bc4c33c5e023217c9943ba145f3f5c6ba4b0de5cf40ae943822';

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
        console.log(`[Migration] update-nl-learn-gui-2026-12 applied (${reworded} reworded)`);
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

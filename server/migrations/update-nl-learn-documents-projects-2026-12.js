#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the Learning Center lessons on Documents and Projects (Dec 2026). The lessons now teach the screens as they
 * are: a project's five tabs with the Bibliotheek (documents and Naslag voor Bee), Delen with Bewerker preselected and
 * editors who may invite unless the owner switches that off, Instructies and Feiten onthouden on the Overzicht card Bee
 * in dit project, Teamchat maken / Privé maken in Chats, Archiveren next to Dit project verwijderen; the Documents page
 * (a file opens on the right, Bewerken makes the next version, gekoppelde mappen under Locaties) with Word templates on
 * its Sjablonen tab (Nieuw sjabloon, Document maken, Sjabloon invullen in a chat); and a notebook made with Nieuw → Leeg
 * beginnen → Notitieboek, its Vraag Bee panel, Alle opdrachten, sharing and Archiveren → Definitief verwijderen.
 *
 * The data is data/learn-documents-projects-2026-12-nl.json: `{ "reworded": { "<key>": { "nl": "<new Dutch>", "was": [...] } } }`.
 * `was` is every Dutch an install may hold for the key: what the learn catalogues of the boot ladder seeded or reworded
 * (add-nl-learn-content-2026-10-translations, update-nl-glossary-2026-11, update-nl-learn-shell-2026-11 and the rest).
 * Keys these lessons gained are seeded by add-nl-learn-content-2026-10-translations (fill-missing). Where the English
 * lost or gained a placeholder ({{fields}}, {{client}}, {sources}), that catalogue now seeds the new Dutch, so its
 * placeholders match the English; `seededBefore` records the Dutch it seeded until now, which `was` still lists.
 *
 * NL_REWORDED: replaced only while a workspace still has old shipped Dutch (`was`), or has no Dutch for the key, so
 * an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-learn-documents-projects-2026-12.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'learn-documents-projects-2026-12-nl.json');

/**
 * sha256 of data/learn-documents-projects-2026-12-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum changes
 * and knows nothing about the data file; pinning the data's hash here makes every data change a change to this file.
 * The test fails until it is updated.
 */
const DATA_SHA256 = 'ccafe069085ec0c1936e9b12c76b040ee7c7e1c9d92e2609bc085a46644f12f7';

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
        console.log(`[Migration] update-nl-learn-documents-projects-2026-12 applied (${reworded} reworded)`);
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

#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the Learning Center refresh (Dec 2026). Eight new lessons (cards and forms in an answer, web search
 * sources, incognito chat, connected folders, importing mailed files into an app table, the support inbox, the
 * Android app and the desktop app), the scenario cards on the learn page, and the lessons whose English now follows the
 * screens as they are: Advanced mode in the App Studio Inspector, the Playbooks and Solutions role gates, Managed as
 * the default encryption tier with Zero-knowledge behind More options and the backfill on the Encryption screen,
 * Admin → Server for the installation-wide pages, "Only this group" and the padlock on Access, the new tabs on
 * Usage & monitoring, and the Microsoft 365 group sync switch in plain words.
 *
 * The data is data/learn-refresh-2026-12-nl.json:
 *   `added`: Dutch for keys that are new in English (lessons and scenarios), written only where a workspace has none;
 *   `reworded`: `{ "<key>": { "nl": "<new Dutch>", "was": [...] } }`, where `was` is every Dutch an install may hold
 *     for the key (what the learn catalogues of the boot ladder seeded or reworded);
 *   `seededBefore`: the Dutch add-nl-learn-content-2026-10-translations seeded for a key until its English placeholders
 *     changed; that catalogue now seeds the new Dutch, and `was` still lists the old seed;
 *   `retired`: the learn keys the English no longer has. Their Dutch rows stay in existing installs (stored, never read);
 *     the tests of older learn catalogues skip them.
 *
 * NL_TRANSLATIONS (added): written only when the key is missing, so an admin's own wording stays.
 * NL_REWORDED: replaced only while a workspace still has old shipped Dutch (`was`), or has no Dutch for the key.
 * Idempotent. Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-learn-refresh-2026-12.js
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_FILE = path.join(__dirname, 'data', 'learn-refresh-2026-12-nl.json');

/**
 * sha256 of data/learn-refresh-2026-12-nl.json. The boot ledger re-runs a migration when THIS FILE's checksum changes
 * and knows nothing about the data file; pinning the data's hash here makes every data change a change to this file.
 * The test fails until it is updated.
 */
const DATA_SHA256 = 'ead398380169414289a7600abc86d0bc270f270e17142520d9a99ffa5264d24e';

/** @returns {string} hex sha256 of the data file */
function dataHash() {
    return crypto.createHash('sha256').update(fs.readFileSync(DATA_FILE)).digest('hex');
}

/**
 * @typedef {{ added: Record<string, string>, reworded: Record<string, { nl: string, was: string[] }>,
 *   seededBefore: Record<string, string>, retired: string[] }} RefreshData
 */

/** @returns {RefreshData} */
function loadData() {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

const DATA = loadData();

/** @type {Readonly<Record<string, string>>} */
const NL_TRANSLATIONS = Object.freeze({ ...DATA.added });

/** @returns {Readonly<Record<string, { readonly was: readonly string[], readonly now: string }>>} */
function loadReworded() {
    /** @type {Record<string, { readonly was: readonly string[], readonly now: string }>} */
    const table = {};
    for (const [key, { nl, was }] of Object.entries(DATA.reworded)) table[key] = Object.freeze({ was: Object.freeze([...was]), now: nl });
    return Object.freeze(table);
}

const NL_REWORDED = loadReworded();

/** Learn keys the English no longer has; older catalogues still list Dutch for them. */
const RETIRED = Object.freeze(new Set(DATA.retired));

/**
 * For the tests of older learn catalogues: true when this round retired the key, or changed its English placeholders
 * so that add-nl-learn-content now seeds this catalogue's Dutch for it. Those keys are no longer theirs to pin.
 * @param {string} key
 */
function supersedes(key) {
    return RETIRED.has(key) || Object.hasOwn(DATA.seededBefore, key);
}

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let added = 0;
    let reworded = 0;
    for (const [key, value] of Object.entries(NL_TRANSLATIONS)) {
        if (!merged[key]) {
            merged[key] = value;
            added++;
        }
    }
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still old shipped text -> replace; anything else is the workspace's own.
        if (!merged[key] || was.includes(merged[key])) {
            if (merged[key] !== now) reworded++;
            merged[key] = now;
        }
    }
    return { merged, added, reworded };
}

async function up() {
    const languageStore = require('../stores/languageStore');
    let added = 0;
    let reworded = 0;
    await languageStore.mutateGUITranslations('nl', (/** @type {Record<string, string>} */ current) => {
        const result = applyNl(current);
        added = result.added;
        reworded = result.reworded;
        return result.merged;
    });
    if (added > 0 || reworded > 0) {
        console.log(`[Migration] update-nl-learn-refresh-2026-12 applied (${added} added, ${reworded} reworded)`);
    }
    return { added, reworded };
}

module.exports = { up, applyNl, supersedes, NL_TRANSLATIONS, NL_REWORDED, RETIRED, DATA_SHA256, dataHash };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}

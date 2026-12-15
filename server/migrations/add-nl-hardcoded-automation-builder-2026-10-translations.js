#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the automation builder strings that used to be hard-coded
 * English (2026-10): the Builder's panels, the step editors, the trigger
 * filters, the mapping pickers and the output views, plus the labels, hints
 * and placeholders of every field in them.
 *
 * The Dutch itself is in data/hardcoded-automation-builder-2026-10-nl.json.
 *
 * SAME_AS_ENGLISH lists the keys whose Dutch is the English text itself
 * (names, code, "true"/"false"). They are not seeded: the English default
 * already reads right, and a seeded copy would only hide a later rewording of
 * the English.
 *
 * Idempotent: only fills keys that are missing, so a workspace that curated
 * its own wording keeps it. Auto-runs from server boot
 * (boot/bootMigrations.js). Manual usage:
 *   node server/migrations/add-nl-hardcoded-automation-builder-2026-10-translations.js
 */

const path = require('node:path');

// The Dutch is data (about a thousand keys), so it lives next to the other
// migration data rather than in this file: `translations` is seeded,
// `sameAsEnglish` lists the keys whose Dutch is the English text itself.
const DATA = require(path.join(__dirname, 'data', 'hardcoded-automation-builder-2026-10-nl.json'));

/**
 * sha256 of data/hardcoded-automation-builder-2026-10-nl.json. The boot ledger (boot/bootMigrations.js)
 * re-runs a migration when THIS FILE's checksum changes, and knows nothing about
 * the data file, so a Dutch key added to the JSON alone would never reach an
 * install that already ran this migration. Pinning the data's hash here makes
 * every data change a change to this file; the test fails until it is updated.
 */
const DATA_SHA256 = '6358fbf5bb2bbeeb87679f4a5352b041032d134c5d8f937cc3da4cb4a08950ca';

const NL_TRANSLATIONS = Object.freeze({ ...DATA.translations });

/** Keys whose Dutch is the English text itself; deliberately not seeded. */
const SAME_AS_ENGLISH = Object.freeze([...DATA.sameAsEnglish]);

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let added = 0;
    let reworded = 0;
    // The test menu and schedule picker changed. Keep administrator overrides.
    const previous = {
        'automations.trigger_editors.manual_runs_only_when_you_click': 'Handmatig: draait alleen als je op Uitvoeren klikt',
        'automations.trigger_editors.schedule_runs_on_a_timer': 'Schema: draait op een timer',
    };
    for (const [key, old] of Object.entries(previous)) {
        if (merged[key] === old) {
            merged[key] = NL_TRANSLATIONS[key];
            reworded++;
        }
    }
    for (const [key, value] of Object.entries(NL_TRANSLATIONS)) {
        if (!merged[key]) {
            merged[key] = value;
            added++;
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
    if (added || reworded) {
        console.log(`[Migration] add-nl-hardcoded-automation-builder-2026-10-translations applied (+${added} keys, ${reworded} reworded)`);
    }
    return { added, reworded };
}

module.exports = { up, applyNl, NL_TRANSLATIONS, SAME_AS_ENGLISH, DATA_SHA256 };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}

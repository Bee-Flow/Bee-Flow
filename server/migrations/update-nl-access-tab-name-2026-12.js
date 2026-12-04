#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the line above an organisation's plan on Admin → Access → What the organisation may use (Dec 2026).
 * It sent an administrator to the tab "Toekenningen" to distribute what the plan includes; that tab is called
 * "Wie krijgt het" since the admin redesign, and the sentence now uses that name.
 *
 * The key lives in the namespace file i18n/defaults/nl/admin_platform.json, which carries the same new text,
 * so a fresh install and an upgraded one read the same.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after update-nl-agents-in-studio-2026-12. Manual:
 *   node server/migrations/update-nl-access-tab-name-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    'admin_platform.ceiling_plan_readonly_intro': {
        was: ['Het abonnement van {org} is het plafond van wat deze organisatie kan gebruiken. Abonnementen worden toegewezen en gewijzigd onder Abonnementen; wat het abonnement bevat, verdeel je onder Toekenningen over leden en groepen.'],
        now: 'Het abonnement van {org} is het plafond van wat deze organisatie kan gebruiken. Abonnementen worden toegewezen en gewijzigd onder Abonnementen; wat het abonnement bevat, verdeel je onder Wie krijgt het over leden en groepen.',
    },
});

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let reworded = 0;
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still the old shipped text -> replace; anything else is the workspace's own.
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
        console.log(`[Migration] update-nl-access-tab-name-2026-12 applied (${reworded} reworded)`);
    }
    return { reworded };
}

module.exports = { up, applyNl, NL_REWORDED };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}

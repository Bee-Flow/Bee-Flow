#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the description of Admin → Appearance → Look (Dec 2026). The Look tab no longer edits colours,
 * fonts or a wallpaper: it sets the server's default theme (Licht / Donker / Systeem, a kleurthema) and
 * whether people may choose their own. Its one-line description in the admin menu and page header said
 * "Kleuren, lettertypes, logo en naam van deze server." and now says what the page does.
 *
 * The key lives in the namespace file i18n/defaults/nl/admin_nav.json, which carries the same new text,
 * so a fresh install and an upgraded one read the same.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after update-nl-learn-admin-places-2026-12. Manual:
 *   node server/migrations/update-nl-look-tab-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    'admin_nav.look_desc': {
        was: ['Kleuren, lettertypes, logo en naam van deze server.'],
        now: 'Het standaardthema van deze server, en of mensen hun eigen thema mogen kiezen.',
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
        console.log(`[Migration] update-nl-look-tab-2026-12 applied (${reworded} reworded)`);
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

#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the connected drive folders: the GDPR request search's line for the folders a person connected from
 * their own OneDrive or Nextcloud (Compliance Center, GDPR requests).
 *
 * Idempotent: only fills keys that are missing, so a workspace that curated its own wording keeps it. Auto-runs from
 * server boot (boot/bootMigrations.js). Manual usage:
 *   node server/migrations/add-nl-drive-connections-2026-12-translations.js
 */

const NL_TRANSLATIONS = Object.freeze({
    'compliance.dsr_discovery_drive_connections': 'Gekoppelde mappen uit OneDrive of Nextcloud',
});

async function up() {
    const languageStore = require('../stores/languageStore');
    // Atomic across replicas (advisory lock in mutateConfig); existing values win, only missing keys are added.
    const { added } = await languageStore.addMissingGUITranslations('nl', NL_TRANSLATIONS);
    if (added > 0) {
        console.log(`[Migration] add-nl-drive-connections-2026-12-translations applied (+${added} keys)`);
    }
    return { added };
}

module.exports = { up, NL_TRANSLATIONS };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('[Migration] add-nl-drive-connections-2026-12-translations failed:', e.message);
        process.exit(1);
    });
}

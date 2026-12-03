#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the connected drive folders in the Compliance Center: the GDPR request search's line for the folders a
 * person connected from their own OneDrive or Nextcloud, and the access log's names of the folder actions.
 *
 * Idempotent: only fills keys that are missing, so a workspace that curated its own wording keeps it. Auto-runs from
 * server boot (boot/bootMigrations.js). Manual usage:
 *   node server/migrations/add-nl-drive-connections-2026-12-translations.js
 */

const NL_TRANSLATIONS = Object.freeze({
    'compliance.dsr_discovery_drive_connections': 'Gekoppelde mappen uit OneDrive of Nextcloud',
    'compliance.aa_action_drive_policy_update': 'Instellingen voor mappen gewijzigd',
    'compliance.aa_action_drive_disconnect_all': 'Alle mappen ontkoppeld',
    'compliance.aa_action_drive_connect': 'Map gekoppeld',
    'compliance.aa_action_drive_update': 'Gekoppelde map gewijzigd',
    'compliance.aa_action_drive_disconnect': 'Map losgekoppeld',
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

/**
 * The Dutch for the connected drive folders. The generic rules (registered in the boot ladder, no orphan, no English
 * copied over, placeholders) are in nlCatalogues.test.js; this pins that every key of the round has Dutch.
 *
 * Run: node --test migrations/add-nl-drive-connections-2026-12-translations.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { NL_TRANSLATIONS } = require('./add-nl-drive-connections-2026-12-translations');
const { GUI_DEFAULTS } = require('../i18n/defaults/en');

const OWNED_KEYS = [
    'compliance.dsr_discovery_drive_connections',
    'compliance.aa_action_drive_connect',
    'compliance.aa_action_drive_disconnect',
    'compliance.aa_action_drive_disconnect_all',
    'compliance.aa_action_drive_policy_update',
    'compliance.aa_action_drive_update',
];

test('every key of this round exists in English and has Dutch, and nothing else is seeded', () => {
    for (const k of OWNED_KEYS) {
        assert.ok(k in GUI_DEFAULTS, `${k}: no English`);
        assert.ok(String(NL_TRANSLATIONS[k] || '').trim(), `${k}: no Dutch`);
    }
    assert.deepStrictEqual(Object.keys(NL_TRANSLATIONS).sort(), [...OWNED_KEYS].sort());
});

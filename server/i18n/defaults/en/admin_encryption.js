// @typecheck strict
// English GUI defaults — namespace "admin_encryption": every key whose part before the first "." is "admin_encryption".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// The encryption page of the admin dashboard: where the organisation stands, the recommended
// level and the one-action switch (agent-hub/src/components/admin/security/encryption/).
module.exports = {
    'admin_encryption.recommended': 'Recommended',
    'admin_encryption.status_off': 'Encryption is off. Messages are stored without content encryption, so anyone with access to the database can read them.',
    'admin_encryption.status_managed': 'Encryption is on: Managed. New messages are stored encrypted.',
    'admin_encryption.status_zk': 'Encryption is on: Zero-knowledge. New messages are stored encrypted.',
    'admin_encryption.recommend_title': 'We recommend Managed',
    'admin_encryption.recommend_body': 'Messages are stored encrypted, and an administrator can still help someone who forgets their password.',
    'admin_encryption.recommend_action': 'Switch to Managed',
    'admin_encryption.recommend_confirm_title': 'Switch to Managed encryption?',
    'admin_encryption.recommend_confirm_existing': 'Also encrypt what was stored before. Make a database backup first; this can take a while.',
    'admin_encryption.key_location': 'The key is in the server setting MASTER_ENCRYPTION_KEY. Keep it with your backups: a database backup cannot be read without it.',
    'admin_encryption.more_options': 'More options: Zero-knowledge (no password recovery)',
};

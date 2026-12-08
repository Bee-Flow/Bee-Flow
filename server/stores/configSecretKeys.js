// @typecheck strict
/**
 * Which config keys hold a secret, and whether a stored value is already
 * sealed: the sweep in configStore's reencryptLegacyPlaintextSecrets seals the
 * secret-like rows still stored in the clear.
 */

const SECRET_KEY_PATTERNS = [
    /api[_-]?key$/i,
    /^.*api[_-]?key_/i,
    /secret$/i,
    /_secret_/i,
    /password$/i,
    /_password_/i,
    /token$/i,
    /^.*token_/i,
    /^webhook_signing_/i,
    /^stripe_webhook_secret/i,
    /^connector_tenant_key_/i,
    /^org_webhook_signing_key_/i,
    /^opaque_/i,
    /credentials?$/i,
    /^smtp_pass/i,
];

// Keys that incidentally match a SECRET_KEY_PATTERN (e.g. they contain the
// substring "_password_") but are NOT secrets — they're policy flags/toggles
// read via the PLAIN getConfig path (no decryption). Encrypting them would make
// the reader see a truthy `config-v1` envelope object instead of the real value
// (e.g. boolean false), silently inverting the setting. Keep them plaintext.
const SECRET_KEY_EXCEPTIONS = new Set([
    'require_mfa_for_password_accounts',
]);

/**
 * Is this config key one whose value is a secret?
 * @param {unknown} key
 */
function looksLikeSecretKey(key) {
    if (!key || typeof key !== 'string') return false;
    if (SECRET_KEY_EXCEPTIONS.has(key)) return false;
    return SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

/**
 * Is this stored value already a `config-v1` envelope?
 * @param {unknown} raw
 */
function isAlreadyEncrypted(raw) {
    if (!raw || typeof raw !== 'string') return false;
    try {
        const parsed = JSON.parse(raw);
        return !!(parsed && typeof parsed === 'object' && parsed._encrypted === 'config-v1');
    } catch (_) { return false; }
}

module.exports = { SECRET_KEY_PATTERNS, looksLikeSecretKey, isAlreadyEncrypted };

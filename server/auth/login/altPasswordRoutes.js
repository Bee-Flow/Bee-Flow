// @typecheck strict
/**
 * Login Routes — the password next to a work account (Microsoft, Google, ...):
 * the real dependencies of ./altPasswordRoutes.mts, which holds the rules.
 */

const passwords = require('../passwordHash');
const log = require('../../telemetry/log');
const userStore = require('../../stores/userStore');
const { requireAuth } = require('../permissions');
const { validatePasswordAsync } = require('../passwordPolicy');
const { hasRecentAuth } = require('../recentAuth');
const { endOtherSessions } = require('../opaqueCredentialGuards');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const { createAltPasswordRouter } = require('./altPasswordRoutes.mts');

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the text of a validation message, not a password
const PASSWORD_TEXT = 'Choose a password.';
const CODE_TEXT = 'Enter the code from your authenticator app, or one of your recovery codes.';
const SetBody = z.object({
    password: worded(PASSWORD_TEXT).min(1, PASSWORD_TEXT).max(1024, 'That password is too long.'),
    code: worded(CODE_TEXT).trim().min(1, CODE_TEXT).max(64, CODE_TEXT).optional(),
}).strict();

module.exports = createAltPasswordRouter({
    requireAuth,
    validateBody: validate({ body: SetBody }),
    getUser: (id) => userStore.getUser(id),
    updateUser: (id, updates) => userStore.updateUser(id, updates),
    hashPassword: (password) => passwords.hash(password),
    validatePassword: (password, opts) => validatePasswordAsync(password, opts),
    // Lazy: the TOTP router builds the proof check and requires the auth barrel.
    verifyProof: (session, row, body) => require('../mfaRoutes').secondFactorProof.verify(/** @type {Express.Session} */ (/** @type {unknown} */ (session)), row, body),
    hasRecentAuth: (session) => hasRecentAuth(session),
    endOtherSessions: (req, userId) => endOtherSessions(/** @type {import('express').Request} */ (/** @type {unknown} */ (req)), userId),
    audit: (action, userId, before, after, orgId) => userStore.logAccessAudit(action, 'user', userId, userId, before, after, orgId),
    log,
});

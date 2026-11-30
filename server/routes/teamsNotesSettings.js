// @typecheck strict
/**
 * Microsoft Teams → Meeting Notes settings API.
 *
 * Org-level (admin) and user-level (self) toggles for background import of
 * Teams recordings and Teams' own "record automatically". Storage and
 * resolution live in core/meetingNotes/teamsNotesSettings.js; auth and body
 * validation mirror routes/gmeetNotesSettings.js, whose header explains why
 * the body is strict.
 */

const express = require('express');
const router = express.Router();
const { z, typeError } = require('../utils/zod');
const { bodyOf, LANGUAGE_TEXT, toggleFields, lookbackHoursField } = require('./meetingNotesSettingsSchema');
const { resolveUserOrgIds } = require('../auth');
const { requireAuth, isOrgAdminForOrg: isOrgAdmin } = require('../auth/permissions');
const { validate } = require('../core/http/validate');
const { HttpError } = require('../core/http/errors');
const teamsNotes = require('../core/meetingNotes/teamsNotesSettings');
const { fallback } = require('../utils/bestEffort');
const { sessionUser } = require('../core/http/sessionUser');

const SOURCE_TEXT = "source is 'recording', 'transcript', or null for no opinion.";

const SettingsBody = bodyOf({
    ...toggleFields,
    language: z.string({ error: typeError({ invalid: LANGUAGE_TEXT }) }).trim().min(1, LANGUAGE_TEXT).max(35, LANGUAGE_TEXT).nullable().optional(),
    lookbackHours: lookbackHoursField,
    source: z.enum(['recording', 'transcript'], { error: () => SOURCE_TEXT }).nullable().optional(),
    // The settings screens send back the GET they loaded; the stamp is rewritten on save.
    updatedAt: z.string().nullish(),
    updatedBy: z.string().nullish(),
});

// Declared before /:orgId so "user" is not read as an org id.
router.get('/user/me', requireAuth, async (req, res) => {
    const userId = sessionUser(req).id;
    const config = await teamsNotes.getUserSettings(userId);
    let credential = null;
    try {
        credential = await require('../stores/automationCredentialStore').getCredential(userId, 'microsoft');
    } catch (err) { fallback('routes/teamsNotesSettings:anon', err); /* no stored credential */ }
    // Whether the organisation's app import (option B) covers the caller now: stored state only, no Graph call.
    let orgImport = { active: false };
    try {
        orgImport = { active: await require('../core/meetingNotes/teamsAppImport/coverage.mts').orgImportActive(userId) };
    } catch (err) { fallback('routes/teamsNotesSettings:orgImport', err); }
    res.json({
        ...config,
        connection: { ...teamsNotes.deriveConnectionStatus({ session: req.session, credential }), microsoftConfigured: await microsoftConfigured() },
        orgImport,
        adminName: await adminNameFor(sessionUser(req).organizationId),
    });
});

/** Whether this installation has a Microsoft app, so a member can connect their own calendar. */
async function microsoftConfigured() {
    try {
        const config = await require('../auth/permissions').loadConfig();
        return !!(config.providers?.microsoft?.clientId && config.providers?.microsoft?.clientSecret);
    } catch (err) { return fallback('routes/teamsNotesSettings:microsoftConfigured', err, false); }
}

/**
 * The administrator a member without a way to connect a calendar is told to ask (Meetings > Upcoming).
 * @param {string | null | undefined} orgId
 */
async function adminNameFor(orgId) {
    try {
        return await require('../stores/user/orgAdminContact.mts').orgAdminDisplayName(orgId);
    } catch (err) { return fallback('routes/teamsNotesSettings:adminName', err, null); }
}

router.put('/user/me', requireAuth, validate({ body: SettingsBody }), async (req, res) => {
    const config = await teamsNotes.saveUserSettings(sessionUser(req).id, req.body);
    res.json({ ok: true, config });
});

router.get('/:orgId', requireAuth, async (/** @type {import('express').Request<{ orgId: string }>} */ req, /** @type {import('express').Response} */ res) => {
    const { orgId } = req.params;
    const orgIds = await resolveUserOrgIds(req);
    if (!(orgIds === null || (orgIds && orgIds.has(orgId)))) {
        throw new HttpError(403, 'not_member', 'Not a member of this organization');
    }
    res.json(await teamsNotes.getOrgSettings(orgId));
});

router.put('/:orgId', requireAuth, validate({ body: SettingsBody }), async (/** @type {import('express').Request<{ orgId: string }>} */ req, /** @type {import('express').Response} */ res) => {
    const { orgId } = req.params;
    if (!(await isOrgAdmin(req, orgId))) {
        throw new HttpError(403, 'not_org_admin', 'Only organization admins can manage these settings');
    }
    const config = await teamsNotes.saveOrgSettings(orgId, req.body, sessionUser(req).id);
    res.json({ ok: true, config });
});

module.exports = router;

// @typecheck strict
/**
 * The organisation's own help contact: one line an organisation admin writes
 * ("Questions? IT desk, it@…, ext. 200") and every member of that organisation
 * sees on the Help page. On a self-hosted install that page has no Bee Flow
 * support inbox, so this is where a member learns who to ask.
 *
 * GET /ai/help-contact  → { contact: string | null } for the caller's own organisation
 * PUT /ai/help-contact  → set it (an admin of that organisation); '' clears it
 */

const express = require('express');
const router = express.Router();
const configStore = require('../../stores/configStore');
const { requireAuth, requirePrimaryOrgAdmin } = require('../../auth/permissions');
const { orgScope } = require('../../auth/orgScope');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');

const MAX = 300;

/** @param {string} orgId */
const contactKey = (orgId) => `org_help_contact_${orgId}`;

/** @param {unknown} value */
const contactOf = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

const ContactBody = z.object({
    contact: z.string({ error: typeError({ invalid: 'contact is text.' }) })
        .max(MAX, { error: `contact is at most ${MAX} characters.` }),
}).strict();

router.get('/', requireAuth, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const { homeOrgId } = await orgScope(req);
    res.json({ contact: homeOrgId ? contactOf(await configStore.getConfig(contactKey(homeOrgId))) : null });
});

router.put('/', requireAuth, requirePrimaryOrgAdmin(), validate({ body: ContactBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const contact = contactOf(req.body.contact);
    await configStore.setConfig(contactKey(/** @type {string} */ (req.primaryOrgId)), contact);
    res.json({ contact });
});

module.exports = router;

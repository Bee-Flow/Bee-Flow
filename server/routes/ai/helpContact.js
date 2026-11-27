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
const { requireAuth, requirePrimaryOrgAdmin } = require('../../auth/permissions');
const { orgScope } = require('../../auth/orgScope');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');
const { readHelpContact, writeHelpContact } = require('../../core/support/orgHelpContact.mts');

const MAX = 300;

const ContactBody = z.object({
    contact: z.string({ error: typeError({ invalid: 'contact is text.' }) })
        .max(MAX, { error: `contact is at most ${MAX} characters.` }),
}).strict();

router.get('/', requireAuth, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const { homeOrgId } = await orgScope(req);
    res.json({ contact: await readHelpContact(homeOrgId) });
});

router.put('/', requireAuth, requirePrimaryOrgAdmin(), validate({ body: ContactBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    res.json({ contact: await writeHelpContact(/** @type {string} */ (req.primaryOrgId), req.body.contact) });
});

module.exports = router;

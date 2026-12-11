// @typecheck strict
/**
 * "Do not index encrypted sources" of an organisation: GET/PUT /organizations/:id/encryption/kb-sources.
 * A knowledge base is searchable, so what goes into it is plaintext to the server. With this on, a meeting source adds
 * no NEW documents (core/kb/encryptedSources.mts). Default: off on Managed, on on zero-knowledge.
 * Split out of auth/admin/orgRoutes.js; the same org-admin gate as the encryption settings routes there.
 */

const express = require('express');
const router = express.Router();

const userStore = require('../../stores/userStore');
const { isOrgAdminForOrg } = require('../permissions');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const { z } = require('../../utils/zod');
const { typeError } = require('../../utils/zod');
const { bestEffort } = require('../../utils/bestEffort');
const { encryptedSourcesSetting, saveEncryptedSourcesSetting } = require('../../core/kb/encryptedSources.mts');

const Body = z.object({
    skip: z.boolean({ error: typeError({ required: 'skip is required', invalid: 'skip must be true or false' }) }),
}).strict();

/** @param {import('express').Request<{ id: string }>} req */
async function requireOrgAdmin(req) {
    if (!(await isOrgAdminForOrg(req, req.params.id))) {
        throw new HttpError(403, 'org_admin_required', 'Only organization admins can manage encryption settings');
    }
}

router.get('/organizations/:id/encryption/kb-sources', async (/** @type {import('express').Request<{ id: string }>} */ req, res) => {
    await requireOrgAdmin(req);
    res.json(await encryptedSourcesSetting(req.params.id));
});

router.put('/organizations/:id/encryption/kb-sources', validate({ body: Body }), async (/** @type {import('express').Request<{ id: string }, unknown, { skip: boolean }>} */ req, res) => {
    await requireOrgAdmin(req);
    const actorId = req.session.user?.id || null;
    await saveEncryptedSourcesSetting(req.params.id, req.body.skip, actorId);
    try {
        await userStore.logAccessAudit('org.encryption.kb_sources', 'organization', req.params.id, actorId || 'system', null, { skip: req.body.skip }, req.params.id);
    } catch (err) { bestEffort('encryptionKbSourcesRoutes:audit', err); }
    res.json(await encryptedSourcesSetting(req.params.id));
});

module.exports = router;

// @typecheck strict
/**
 * Transcriptions — the tag vocabulary with counts.
 *
 * GET /tags  →  [{ tag, count }]   (count DESC, tag ASC; at most TAG_LIMIT rows)
 *
 * Feeds the library's filter chips ("dataweging 4 · spelersmonitor 3 · +9
 * tags", Meeting Notes artboard 1a). The client used to derive the vocabulary
 * from the rows it had loaded, which is a PAGE of 50: a tag on the 51st note
 * did not exist. This counts over every note the caller may READ — the same
 * predicate as the list (transcriptionStore.getTranscriptions: own rows,
 * legacy per-user shares, published-to-my-org rows filtered by group), so a
 * chip can never name a tag on a note the caller could not open. Super admins
 * count over everything, as they list everything.
 *
 * MOUNT ORDER MATTERS: this router must be mounted BEFORE ./notes in
 * routes/transcriptions.js, whose `GET /:id` would otherwise capture the
 * literal "tags" as a note id and answer 404.
 *
 * The K chain adds a GIN index on `tags` in transcriptionStore; this query is
 * correct without it and merely faster with it.
 */

const express = require('express');
/** @type {import('express').Router & { buildListAcl?: typeof buildListAcl }} */
const router = express.Router();
const { listTagCounts } = require('../../stores/transcription/tagCounts');
const { requireAuth } = require('../../auth/permissions');
const { resolveAccessContext } = require('./shared');
const { validate } = require('../../core/http/validate');
const { NO_QUERY } = require('./schemas');
const { sessionUser } = require('../../core/http/sessionUser');

const TAG_LIMIT = 200;

/**
 * The list read-ACL as `{ where, params }`. Deliberately the same shape as the
 * store's list predicate and the COUNT in routes/studio/counts.js: an empty
 * orgIds / userGroupIds never reaches Postgres as ANY('{}'::text[]) /
 * ?| ARRAY[]::text[], which some `pg` versions mishandle.
 * @param {string} userId
 * @param {{ orgIds?: string[], userGroupIds?: string[] }} [ctx]
 */
function buildListAcl(userId, { orgIds = [], userGroupIds = [] } = {}) {
    /** @type {Array<string | string[]>} */
    const params = [userId, JSON.stringify([userId])];
    const clauses = ['user_id = $1', 'shared_with @> $2::jsonb'];
    if (Array.isArray(orgIds) && orgIds.length > 0) {
        params.push(orgIds);
        const orgIdx = params.length;
        if (Array.isArray(userGroupIds) && userGroupIds.length > 0) {
            params.push(userGroupIds);
            const groupIdx = params.length;
            clauses.push(`(is_published = true AND organization_id = ANY($${orgIdx}::text[]) AND (shared_groups = '[]'::jsonb OR shared_groups ?| $${groupIdx}::text[]))`);
        } else {
            clauses.push(`(is_published = true AND organization_id = ANY($${orgIdx}::text[]) AND shared_groups = '[]'::jsonb)`);
        }
    }
    return { where: clauses.join(' OR '), params };
}

// The counting itself (notes in clear in SQL, sealed notes opened) is the store's: stores/transcription/tagCounts.js.
router.get('/tags', requireAuth, validate({ query: NO_QUERY }), async (req, res) => {
    const userId = sessionUser(req).id;
    const { orgIds, userGroupIds, isSuperAdmin } = await resolveAccessContext(req);
    const acl = isSuperAdmin ? { where: null, params: [] } : buildListAcl(userId, { orgIds, userGroupIds });
    res.json(await listTagCounts({ where: acl.where, params: acl.params, limit: TAG_LIMIT }));
});

/** @typedef {import('express').Router & { buildListAcl: typeof buildListAcl }} TagsRouterExports */
module.exports = /** @type {TagsRouterExports} */ (router);
/** @type {TagsRouterExports} */ (module.exports).buildListAcl = buildListAcl;

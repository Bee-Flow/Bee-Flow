// @typecheck strict
/**
 * Transcriptions: sharing a meeting note with specific people.
 *
 * GET   /:id/principals   — colleagues the owner can pick (name only), `q` a part of the name
 * PATCH /:id/shared-with  — the people the note is shared with, replaced as a whole
 *
 * Both owner-only, both inside the note's own organisation. A person added is
 * told in the bell; a person removed loses access at once. Imports (Teams,
 * Google Meet) fill the same list with the invited colleagues, so this is also
 * where the owner sees and narrows that list.
 */

const express = require('express');
const router = express.Router();
const transcriptionStore = require('../../stores/transcriptionStore');
const { requireAuth } = require('../../auth/permissions');
const { resolveAccessContext } = require('./shared');
const { rearmMeetingSources } = require('./noteSideEffects');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const { worded, bodyOf, idList, NO_QUERY } = require('./schemas');
const { HttpError } = require('../../core/http/errors');
const { sessionUser } = require('../../core/http/sessionUser');
const audience = require('../../core/meetingNotes/meetingAudience.mts');

const Q_TEXT = 'q is a search of 2 to 80 characters.';
const PrincipalsQuery = z.object({
    q: worded(Q_TEXT).trim().min(2, Q_TEXT).max(80, Q_TEXT).optional(),
}).strict();

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- the text of a validation message, not a username
const USERS_TEXT = 'userIds is a list of up to 50 user ids.';
const SharedWithBody = bodyOf({
    userIds: idList(USERS_TEXT).max(audience.MAX_SHARED_WITH, USERS_TEXT),
});

const PRINCIPALS_MAX = 20;

/**
 * The note, for its owner; 404 for anyone who cannot read it, 403 for a reader.
 * @param {import('express').Request} req
 */
async function ownedNote(req) {
    const userId = sessionUser(req).id;
    const ctx = await resolveAccessContext(req);
    const note = await transcriptionStore.getTranscription(String(req.params.id), userId, ctx);
    if (!note) throw new HttpError(404, 'not_found', 'Not found');
    if (!note.isOwner) throw new HttpError(403, 'owner_only', 'Only the owner can choose who this meeting note is shared with.');
    if (!note.organizationId) throw new HttpError(409, 'no_organisation', 'This meeting note belongs to no organisation, so it cannot be shared with colleagues.');
    return { userId, note };
}

router.get('/:id/principals', requireAuth, validate({ query: PrincipalsQuery }), async (req, res) => {
    const { userId, note } = await ownedNote(req);
    const q = String(/** @type {{ q?: string }} */ (req.query).q || '').trim();
    const userStore = require('../../stores/userStore');
    const found = /** @type {{ id: string, name: string }[]} */ (await userStore.searchOrgDirectoryNames(String(note.organizationId), q, PRINCIPALS_MAX + 1));
    res.json({ users: found.filter((p) => String(p.id) !== userId).slice(0, PRINCIPALS_MAX).map((p) => ({ id: String(p.id), name: p.name })) });
});

router.patch('/:id/shared-with', requireAuth, validate({ body: SharedWithBody, query: NO_QUERY }), async (req, res) => {
    const { userId, note } = await ownedNote(req);
    const deps = audience.defaultDeps();
    /** @type {string[]} */
    const before = Array.isArray(note.sharedWith) ? note.sharedWith.map(String) : [];
    const { ids, refused } = await audience.cleanSharedWith({
        orgId: String(note.organizationId), ownerId: userId, requested: req.body.userIds, current: before,
    }, deps);
    if (refused.length) {
        throw new HttpError(400, 'not_in_organisation', 'A meeting note can only be shared with active colleagues in your organisation.', { refused: refused.length });
    }
    await transcriptionStore.setSharedWith(note.id, userId, ids);
    if (before.some((/** @type {string} */ id) => !ids.includes(id))) await rearmMeetingSources(note.tags, note.id);

    const added = ids.filter((id) => !before.includes(id));
    if (added.length) {
        const [owner] = await deps.namesByIds(String(note.organizationId), [userId]);
        await audience.notifySharedWith({ noteId: note.id, title: note.title || '', ownerId: userId, ownerName: owner?.name || '', userIds: added }, deps);
    }
    const view = await audience.describeAudience({ ...note, sharedWith: ids }, userId, deps);
    res.json({ sharedWith: ids, sharedWithPeople: view.sharedWithPeople || [] });
});

module.exports = router;

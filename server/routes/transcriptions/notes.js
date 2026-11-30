// @typecheck strict
/**
 * Transcriptions — listing & retrieval.
 *
 * GET /                     — list the user's transcriptions
 * GET /:id                  — full transcription with segments
 * GET /:id/series-previous  — previous note in the same recurring series
 */

const express = require('express');
const router = express.Router();
const transcriptionStore = require('../../stores/transcriptionStore');
const { resolveAccessContext, withInsightsPolicy } = require('./shared');

// Auth middleware
// requireAuth is the canonical gate from auth/permissions (verifies the
// user still exists in the DB, cached 5s, and destroys deleted-user sessions).
const { requireAuth } = require('../../auth/permissions');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const { whole, NO_QUERY } = require('./schemas');
const { bestEffort } = require('../../utils/bestEffort');
const { sessionUser } = require('../../core/http/sessionUser');

// The bookmark of the list, and nothing else. `.strict()`, because every other
// parameter one would expect here — a filter on tag, on status, on period — came
// back as "the last 50 of everything", and that is a DIFFERENT answer to the question.
//
// Bounded from below as well: `?limit=-1` reached Postgres as `LIMIT -1` (a 500),
// and an empty `?limit=` became 0, an empty library under a 200. Empty now means
// "not given" (the default page), and a negative number is a 400.
/** @param {unknown} v */
const blankIsAbsent = (v) => (v === '' ? undefined : v);
const ListQuery = z.object({
    limit: z.preprocess(blankIsAbsent, whole('limit').pipe(z.number().min(1, 'limit is minstens 1.').optional())),
    offset: z.preprocess(blankIsAbsent, whole('offset').pipe(z.number().min(0, 'offset is minstens 0.').optional())),
}).strict();

// ── List transcriptions ──────────────────────────────────

router.get('/', requireAuth, validate({ query: ListQuery }), async (req, res) => {
    const userId = sessionUser(req).id;
    const limit = Math.min(/** @type {{limit?: number}} */ (/** @type {unknown} */ (req.query)).limit ?? 50, 100);
    const offset = Math.max(/** @type {{offset?: number}} */ (/** @type {unknown} */ (req.query)).offset ?? 0, 0);
    // Reap async jobs stuck in 'processing' (e.g. server restarted mid-run) so
    // the list stops spinning on them. Best-effort; never block the listing.
    transcriptionStore.timeoutStuckTranscriptions().catch((e) => bestEffort('routes/transcriptions/notes:anon', e));
    const { orgIds, userGroupIds, isSuperAdmin } = await resolveAccessContext(req);
    const transcriptions = await transcriptionStore.getTranscriptions(userId, { limit, offset, orgIds, userGroupIds, isSuperAdmin });
    res.json({ transcriptions });
});

// ── Get single transcription ─────────────────────────────

// Static GET routes below (e.g. /nextcloud-talk-recordings, /talk-meetings) are
// registered after this param route, so let their literal names fall through
// instead of being captured as an :id and 404'ing.
const RESERVED_GET_PATHS = new Set(['nextcloud-audio-files', 'nextcloud-talk-recordings', 'talk-meetings', 'gmeet-meetings', 'gmeet-imports', 'gmeet-recordings', 'teams-meetings', 'teams-imports', 'teams-recordings']);

// The fall-through check comes BEFORE the query schema, and it has to.
// `/nextcloud-talk-recordings?folder=/Custom` is captured by THIS route first
// — that is what RESERVED_GET_PATHS exists for — and a strict query schema in
// front of the fall-through would refuse `folder` on behalf of a route that
// reads it perfectly well. `next('route')` leaves the route entirely, so the
// literal name reaches the sub-router that owns it, schema and all.
router.get('/:id', requireAuth,
    (req, res, next) => (RESERVED_GET_PATHS.has(/** @type {string} */ (req.params.id)) ? next('route') : next()),
    validate({ query: NO_QUERY }),
    async (req, res) => {
    const userId = sessionUser(req).id;
    const { orgIds, userGroupIds, isSuperAdmin } = await resolveAccessContext(req);
    const transcription = await transcriptionStore.getTranscription(/** @type {string} */ (req.params.id), userId, { orgIds, userGroupIds, isSuperAdmin });
    if (!transcription) return res.status(404).json({ error: 'Transcription not found' });
    res.json({ ...(await withInsightsPolicy(transcription)), ...(await audienceOf(transcription, userId)) });
});

/**
 * Who the note is shared with, for the visibility control: names for the
 * owner, "shared with you by" for a reader (core/meetingNotes/meetingAudience.mts).
 * Best-effort: without the names the owner still gets the ids, a reader nothing.
 * @param {{ isOwner?: boolean, sharedWith?: unknown[] }} transcription
 * @param {string} userId
 */
async function audienceOf(transcription, userId) {
    const audience = require('../../core/meetingNotes/meetingAudience.mts');
    try {
        return await audience.describeAudience(transcription, userId, audience.defaultDeps());
    } catch (err) {
        bestEffort('routes/transcriptions/notes:audience', err);
        return { sharedWith: transcription.isOwner && Array.isArray(transcription.sharedWith) ? transcription.sharedWith.map(String) : [] };
    }
}

// ── Previous note in the same recurring series ───────────

// "Previously in this series": the most recent earlier note recorded from the
// same Google Meet code / Talk room, ACL-checked twice (this note + the
// previous one). Notes without a series link answer { previous: null }.
router.get('/:id/series-previous', requireAuth, validate({ query: NO_QUERY }), async (req, res) => {
    const userId = sessionUser(req).id;
    const ctx = await resolveAccessContext(req);
    const transcription = await transcriptionStore.getTranscription(/** @type {string} */ (req.params.id), userId, ctx);
    if (!transcription) return res.status(404).json({ error: 'Not found' });
    if (!transcription.meetMeetingCode && !transcription.talkRoomToken) {
        return res.json({ previous: null });
    }
    const previous = await transcriptionStore.getSeriesPrevious({
        meetMeetingCode: transcription.meetMeetingCode || null,
        talkRoomToken: transcription.meetMeetingCode ? null : transcription.talkRoomToken,
        beforeCreatedAt: transcription.createdAt,
        excludeId: transcription.id,
        userId,
        ...ctx,
    });
    // The card needs a preview, not the whole summary.
    res.json({
        previous: previous
            ? { ...previous, summary: (previous.summary || '').slice(0, 1200) }
            : null,
    });
});

module.exports = router;

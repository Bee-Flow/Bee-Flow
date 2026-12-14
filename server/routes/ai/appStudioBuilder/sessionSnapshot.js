// @typecheck strict
/**
 * App Studio Builder — the persisted builder-session snapshot the client
 * rehydrates from on mount (GET /session/:appId).
 *
 * Written at the end of every turn by ./turnClosing.js: {sessionId, appId,
 * messages, lastValidation, summary, lastTier, todos, brief} plus the
 * plan-first keys (approvedPlan / pendingPlan / continueToken) until the
 * build finalizes. With a work mode (workMode.mts) it also carries
 * `reviewQuestions` (the unanswered question card, shown again after a reload)
 * and `questionsMeta` (this plan has had its question round). The store trims the HEAD in whole blocks so the prefix the
 * model saw survives between evictions.
 *
 * There is one snapshot per app (and one per builder of it) and this route returns it whole, so it reads
 * nothing from the query: a `?version=` or `?since=` that looks like it asks
 * for an older or a partial one is refused by name, not answered with the
 * latest.
 */

const express = require('express');
const router = express.Router();

const studioAppStore = require('../../../stores/studioAppStore');
const { requireAuth } = require('../../../auth/permissions');
const { validate } = require('../../../core/http/validate');
const { z } = require('../../../utils/zod');
const { sessionUser } = require('../../../core/http/sessionUser');
const { buildRoleOf } = require('../../studioApps/access');
const { teamBuildOnFor } = require('../../../appStudio/teamBuildPolicy.mts');

const NoQuery = z.object({}).strict();

// GET the persisted builder-session snapshot for an app. Used by the client
// on mount to rehydrate chat history + validation state after a refresh or
// SSE drop. Anyone who builds the app (its owner, or a builder of it) and has
// no session yet answers `{ snapshot: null }`: opening the editor is not an
// error, and a 404 there was logged by the browser on every open. The owner
// gets the app's conversation, a builder their own (one per app and builder),
// never the owner's. Someone who does not build the app, or an app that does
// not exist, still answers 404.
router.get('/session/:appId', requireAuth, validate({ query: NoQuery }), async (req, res) => {
    const userId = sessionUser(req).id;
    const appId = /** @type {string} */ (req.params.appId);
    const app = await studioAppStore.getStudioApp(appId);
    const role = await buildRoleOf(app, userId);
    if (!role) return res.status(404).json({ error: 'No builder session for this app' });
    const snapshot = role === 'builder'
        ? await studioAppStore.getBuilderSessionOf(appId, userId)
        : await studioAppStore.getBuilderSession(appId, userId);
    // Where several agents may build an app (appStudio/teamBuildPolicy.mts, off unless switched on) the
    // answer says so, and the assistant offers that mode; off, the answer is what it always was.
    const team = await teamBuildOnFor(app?.organizationId, req.session?.user?.organizationId);
    res.json({ snapshot: snapshot ?? null, ...(team ? { team: { enabled: true } } : {}) });
});

module.exports = router;

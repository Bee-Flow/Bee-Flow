// @typecheck strict
'use strict';

const router = require('express').Router();
const { requireAuth } = require('../../../auth/permissions');
const { validate } = require('../../../core/http/validate');
const { HttpError } = require('../../../core/http/errors');
const { OneSpaceDecision, OneSpaceResult } = require('../../../core/conversation/oneSpacePage.mts');
const { decideOneSpaceAction, receiveOneSpaceResult } = require('../../../usecases/ai/directChat/oneSpaceDecisions.mts');

// The PHP AppAPI proxy buffers SSE. Confirm independently after the turn
// closes and recheck all permissions at the instant of execution.
router.post('/chat/direct/onespace/decision', requireAuth, validate({ body: OneSpaceDecision }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const status = await decideOneSpaceAction(req, req.body);
    if (status === 'uncertain') throw new HttpError(502, 'onespace_uncertain', 'Could not confirm the result. Check Nextcloud before trying again.');
    if (status === 'unavailable') return res.status(409).json({ error: 'This action expired or is no longer available. Review it again in the current chat.' });
    return res.json({ ok: true, status });
});

// A streaming host reports the outcome of precisely one requested control.
// The latest screen is untrusted input for the waiting turn only.
router.post('/chat/direct/onespace/result', requireAuth, validate({ body: OneSpaceResult }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!await receiveOneSpaceResult(req, req.body)) return res.status(409).json({ error: 'The current screen no longer matches this action.' });
    return res.json({ status: 'accepted' });
});

module.exports = router;

// @typecheck strict
'use strict';

const express = require('express');
const { HttpError } = require('../../core/http/errors');
const { validate } = require('../../core/http/validate');
const { z, bodyOf } = require('../../core/http/schemaParts');

// An externally answered wait has its own single-use bearer. A callback
// accepts only bounded scalar fields. Neither headers nor arbitrary nested
// data are copied into the run or returned to the caller.
const CallbackBody = bodyOf({
    data: z.record(z.string().max(128), z.union([z.string().max(4096), z.number(), z.boolean(), z.null()])).optional(),
}, 'A wait callback');

/**
 * @param {import('express').Router} router
 * @param {import('express').RequestHandler} webhookIpLimiter
 */
function mountCallback(router, webhookIpLimiter) {
    router.post('/waits/:runId/callback', webhookIpLimiter, express.json({ limit: '16kb' }), validate({ body: CallbackBody }), async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const auth = req.get('Authorization') || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        let accepted;
        try {
            accepted = await require('../../core/automationRunner/waitRecovery').resumeCallback(String(req.params.runId), token, req.body.data || {});
        } catch {
            // A temporary capacity refusal must not disclose the run or owner.
            res.set('Retry-After', '1');
            throw new HttpError(503, 'callback_unavailable', 'Could not accept this callback. Please try again.');
        }
        return res.status(accepted ? 202 : 404).json({ accepted });
    });
}

module.exports = { mountCallback };

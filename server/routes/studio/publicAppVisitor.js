// @typecheck strict
'use strict';

const crypto = require('node:crypto');
const { issueVisitorToken, verifyVisitorToken } = require('../../auth/publicShareToken');
const { ANON_VIEWER_PREFIX } = require('../../appStudio/publicAccess');

/** @typedef {import('express').Request<{ token: string }, any, any, any> & { visitor?: NonNullable<ReturnType<typeof verifyVisitorToken>> }} VisitorReq  a request requireVisitor let through */

/** @param {import('express').Request<{ token: string }>} req */
function presentedVisitor(req) {
    const auth = req.headers.authorization;
    const prefix = 'bearer ';
    if (!auth || !auth.toLowerCase().startsWith(prefix)) return null;
    return auth.slice(prefix.length).trim() || null;
}

/**
 * The visitor bearer supplies the identity used to scope rows, uploads and runs.
 * @param {VisitorReq} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireVisitor(req, res, next) {
    const bearer = presentedVisitor(req);
    if (!bearer) return res.status(401).json({ error: 'Missing visitor token' });
    const claims = verifyVisitorToken(bearer, req.params.token);
    if (!claims) return res.status(401).json({ error: 'Your session expired — reload the page to continue.' });
    req.visitor = claims;
    next();
}

/**
 * A reload in the same tab keeps the identity of the still-valid visitor bearer.
 * @param {import('express').Request<{ token: string }>} req
 * @param {string} appId
 */
function visitorTokenForPage(req, appId) {
    const pageToken = req.params.token;
    const previous = presentedVisitor(req);
    const claims = previous ? verifyVisitorToken(previous, pageToken) : null;
    const viewerId = claims && claims.appId === appId
        ? claims.viewerId
        : ANON_VIEWER_PREFIX + crypto.randomBytes(12).toString('hex');
    return issueVisitorToken({ pageToken, appId, viewerId });
}

module.exports = { requireVisitor, visitorTokenForPage };

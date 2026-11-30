// @typecheck strict
'use strict';
/**
 * The signed-in user of a request that went through requireAuth.
 *
 * requireAuth guarantees a session user, but the session type cannot say so: it
 * is shared with the sign-in and OAuth flows, where there is none yet. A route
 * reads the user through here, so a request that somehow got past the gate
 * ends as a 401 rather than as a TypeError (a 500) on `.id` of undefined.
 */

const { unauthorized } = require('./errors');

/**
 * The user a request acts as while its sign-in is parked at the second-factor
 * enrolment step (auth/secondFactorDuty.mts createEnrolmentGate). Request-
 * scoped: set by that gate for the enrolment routes only, never on the session.
 * @type {WeakMap<WeakKey, NonNullable<Express.Session['user']>>}
 */
const enrolmentUsers = new WeakMap();

/**
 * @param {WeakKey} req the request, as the key of its enrolling user
 * @param {NonNullable<Express.Session['user']>} user
 */
function actAsEnrollingUser(req, user) {
    enrolmentUsers.set(req, user);
}

/**
 * @param {{ session?: { user?: Express.Session['user'] } }} req
 * @returns {NonNullable<Express.Session['user']>}
 */
function sessionUser(req) {
    const user = req.session?.user || enrolmentUsers.get(req);
    if (!user) throw unauthorized();
    return user;
}

/**
 * Middleware for a route that must answer 401 before it validates the body: an
 * unauthenticated caller reads 401, not a 400 about what it sent.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireSessionUser(req, res, next) {
    if (!req.session?.user?.id) {
        res.status(401).json({ error: 'Not authenticated' });
        return;
    }
    next();
}

module.exports = { sessionUser, requireSessionUser, actAsEnrollingUser };

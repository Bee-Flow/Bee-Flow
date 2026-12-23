// @typecheck strict
/** The browser only sees a sign-in URL and a short-lived reference. The
 * provider's GET callback cannot install a service or save a connection.
 * Both require a separate authenticated, same-session POST or PUT. */
const { randomBytes } = require('node:crypto');
const { sessionUser } = require('../core/http/sessionUser');
const { HttpError } = require('../core/http/errors');
const oauth = require('../core/customIntegrations/mcpLibrary/oauth.mts');
const members = require('../core/customIntegrations/mcpLibrary/members');
const policy = require('../core/customIntegrations/mcpLibrary/policy');

/**
 * @typedef {import('express').Request} Request
 * @typedef {import('express').Response} Response
 * @typedef {import('../core/customIntegrations/mcpLibrary/oauth.mts').Identity} Identity
 * @typedef {import('../core/customIntegrations/mcpLibrary/oauth.mts').SignIn} SignIn
 */

/** @param {Request} req */
function save(req) {
    return new Promise(/** @param {(value?: void) => void} resolve */ (resolve, reject) => {
        req.session.save(err => err ? reject(err) : resolve());
    });
}

/** Restore the organisation only for its own pending, same-session return.
 * @param {Request} req
 */
function callbackOrgId(req) {
    const attempt = /** @type {SignIn | undefined} */ (req.session.mcpSignIn);
    if (!attempt || attempt.serverId || attempt.userId !== sessionUser(req).id
        || req.params.catalogId !== attempt.catalogId || !oauth.validState(attempt, req.query.state)) return null;
    return attempt.orgId;
}

/**
 * Called only behind the primary organisation admin and licence guards.
 * @param {Request} req
 * @param {string} catalogId
 * @param {string} [url]
 * @returns {Promise<Identity>}
 */
async function installer(req, catalogId, url) {
    const entry = oauth.signInEntry(catalogId);
    if (!req.primaryOrgId || !entry) throw new HttpError(404, 'not_found', 'Service unavailable.');
    const endpoint = entry.organizationUrl ? url : undefined;
    const target = oauth.accountEntry(catalogId, endpoint);
    if (!target || (!entry.organizationUrl && url)) throw new HttpError(400, 'invalid_url', 'Check the MCP connection URL.');
    if (!policy.checkUrl(await policy.getPolicy(), target.url).allowed) {
        throw new HttpError(403, 'policy_off', 'Adding services is disabled.');
    }
    return { userId: sessionUser(req).id, orgId: req.primaryOrgId, catalogId, serverId: null, endpoint };
}

/**
 * Re-read the active installation and effective membership for every step.
 * @param {Request} req
 * @param {string} serverId
 * @returns {Promise<Identity>}
 */
async function member(req, serverId) {
    const { userId, orgId, entry, endpoint } = await members.memberService(req, serverId);
    if (!entry || !oauth.signInEntry(entry.id)) throw new HttpError(404, 'not_found', 'Service unavailable.');
    return { userId, orgId, catalogId: entry.id, serverId, endpoint: entry.organizationUrl ? endpoint : undefined };
}

/** @param {Request} req @param {Response} res @param {Identity} who */
async function start(req, res, who) {
    const { attempt, url } = await oauth.begin(who, req.body.locale);
    req.session.mcpSignIn = attempt;
    await save(req);
    res.set('Cache-Control', 'no-store').json({ url, flowId: attempt.flowId });
}

/** @param {Request} req @param {string} flowId */
async function clear(req, flowId) {
    const attempt = /** @type {SignIn | undefined} */ (req.session.mcpSignIn);
    if (attempt && attempt.flowId === flowId && attempt.userId === sessionUser(req).id) {
        delete req.session.mcpSignIn;
        await save(req);
    }
}

/** Enrich only server-side, after strict validation. @param {Request} req */
async function installInput(req) {
    const { flowId, ...input } = req.body;
    if (!flowId) return input;
    const who = await installer(req, input.catalogId, input.url);
    return { ...input, login: oauth.approved(req.session.mcpSignIn, who, flowId) };
}

/** @param {boolean} nl @param {boolean} ok */
function resultText(nl, ok) {
    if (nl) return ok ? 'Je bent aangemeld. Ga terug naar Bee Flow.' : 'Aanmelden is niet gelukt. Ga terug naar Bee Flow en probeer het opnieuw.';
    return ok ? 'Signed in. Return to Bee Flow.' : 'Sign-in failed. Return to Bee Flow and try again.';
}

/** No provider text, query strings, account data or cross-window messages.
 * @param {Response} res @param {boolean} nl @param {boolean} ok */
function closePage(res, nl, ok) {
    const nonce = randomBytes(18).toString('base64');
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
        .set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-" + nonce + "'");
    const head = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bee Flow</title>';
    const script = '<script nonce="' + nonce + '">history.replaceState(null,"",location.pathname);window.close()</script>';
    res.status(ok ? 200 : 400).type('html').send('<!doctype html><html lang="' + (nl ? 'nl' : 'en') + '">' + head +
        '<body><main><p>' + resultText(nl, ok) + '</p></main>' + script + '</body></html>');
}

/** @param {Request} req @param {Response} res @param {boolean} personal */
async function callback(req, res, personal) {
    const attempt = /** @type {SignIn | undefined} */ (req.session.mcpSignIn);
    const nl = attempt?.language === 'nl';
    const catalogId = String(req.params.catalogId);
    if (!attempt || !!attempt.serverId !== personal || catalogId !== attempt.catalogId ||
        attempt.userId !== sessionUser(req).id || !oauth.validState(attempt, req.query.state)) {
        return closePage(res, nl, false);
    }
    let approved = false;
    try {
        const who = attempt.serverId ? await member(req, attempt.serverId) : await installer(req, catalogId, attempt.endpoint);
        approved = await oauth.complete(attempt, who, req.query);
    } catch {
        // Never log a provider error or a redirect query.
        require('../utils/bestEffort').bestEffort('mcpLibrary:callback', new Error('Sign-in is no longer available.'));
    }
    if (!approved) delete attempt.challenge;
    await save(req);
    closePage(res, nl, approved);
}

module.exports = { installer, member, start, installInput, clear, callback, callbackOrgId };

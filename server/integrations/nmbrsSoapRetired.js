// @typecheck strict
'use strict';

/**
 * Nmbrs retires its SOAP API on 2027-03-01 and asks that nothing new is built on it.
 * A connection that already uses SOAP keeps working and can be edited until it moves
 * to REST; a NEW one cannot start on SOAP, through either door (the settings form's
 * POST /ai/user-settings and the connections API). Clearing a field is always allowed.
 */

const { HttpError } = require('../core/http/errors');

const MESSAGE = 'Nmbrs retires its SOAP API on 1 March 2027, so a new NMBRS connection uses the REST API (subscription key, client ID and client secret).';
const CODE = 'nmbrs_soap_retired';

const SETTINGS_SOAP_FIELDS = ['nmbrsSubdomain', 'nmbrsEmail', 'nmbrsToken'];

/**
 * Runs before anything is written. Throws unless the user already holds a SOAP
 * subdomain and token, or the body asks for nothing SOAP.
 * @param {(key: string) => Promise<string | null | undefined>} getSecret
 * @param {string} userId
 * @param {Record<string, unknown>} body the validated user-settings body
 */
async function refuseNewSoapSettings(getSecret, userId, body) {
    const asksSoap = body.nmbrsApiMode === 'soap' || SETTINGS_SOAP_FIELDS.some((f) => !!body[f]);
    if (!asksSoap) return;
    const existing = !!(await getSecret(`nmbrs_subdomain_user_${userId}`)) && !!(await getSecret(`nmbrs_token_user_${userId}`));
    if (!existing) throw new HttpError(400, CODE, MESSAGE);
}

/** @param {unknown} secret the secret blob of a new nmbrs connection */
function carriesSoapFields(secret) {
    if (!secret || typeof secret !== 'object') return false;
    const s = /** @type {Record<string, unknown>} */ (secret);
    return s.api_mode === 'soap' || !!s.email || (!!s.subdomain && !!s.token);
}

/** Middleware for POST /api/integrations/connections (after validate). @type {import('express').RequestHandler} */
function refuseNewSoapConnection(req, res, next) {
    if (String(req.body.provider) !== 'nmbrs' || !carriesSoapFields(req.body.secret)) return next();
    res.status(400).json({ error: MESSAGE, code: CODE });
}

module.exports = { refuseNewSoapSettings, refuseNewSoapConnection };

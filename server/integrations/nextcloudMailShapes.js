// @typecheck strict
/** Response shapes, error text and body helpers for the Nextcloud Mail tools. */

const MAX_RAW_BODY = 400 * 1024; // the tool trims to 200 KB of text; never strip more than twice that

const { nextcloudHttpError, extractReason } = require('./nextcloudHttpError');
const { stripHtmlToText } = require('../core/text/emailTextUtils');

/**
 * A failed Mail answer as a tool error. The shared mapping covers 401/403/404/5xx;
 * Mail adds 400 (a bad id) and 409 (the mailbox is still syncing).
 * @param {{status: number, headers?: Headers, text: () => Promise<string>}} res
 * @param {string} authError
 * @param {string} what
 */
async function mailError(res, authError, what) {
    const status = res.status;
    const raw = status >= 500 || status === 401 ? '' : await res.text().catch(() => '');
    const data = parseBody(raw);
    const meta = data?.ocs?.meta ?? data?.data ?? data;
    const mapped = await nextcloudHttpError({ status, headers: res.headers, text: async () => raw },
        { authError, what: `mail ${what}`, app: 'Mail' });
    const error = status === 409 ? `Mail ${what} conflicted (409). The mailbox may still be syncing. Check before retrying.`
        : status === 400 ? `${mapped.error} Check the accountId / mailboxId / messageId (take them from the Mail list tools).`
            : mapped.error;
    return { error, status, ...details(res.headers, data, meta, status),
        apiResponse: mapped.error === authError ? null : extractReason(raw) || extractReason(JSON.stringify({ message: meta?.message })) || null,
    };
}

/** @param {Headers | undefined} headers @param {{ requestId?: unknown, reqId?: unknown, code?: unknown } | null} data @param {{ statuscode?: unknown, code?: unknown, type?: unknown } | null} meta @param {number} status */
function details(headers, data, meta, status) {
    const code = meta?.statuscode ?? meta?.code ?? meta?.type ?? data?.code;
    return { code: validCode(code) ? code : status, requestId: requestId(headers, data) };
}

/** @param {unknown} code */
function validCode(code) {
    return typeof code === 'number' || (typeof code === 'string' && /^[\w.\\-]{1,120}$/.test(code));
}

/** @param {Headers | undefined} headers @param {{ requestId?: unknown, reqId?: unknown, code?: unknown } | null} data */
function requestId(headers, data) {
    const id = headers?.get?.('x-request-id') || data?.requestId || data?.reqId;
    if (typeof id !== 'string' || !id.length || id.length > 128) return null;
    const allowed = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:-';
    for (const char of id) if (!allowed.includes(char)) return null;
    return id;
}

/** A database id, never an IMAP name or an RFC Message-ID header. @param {unknown} value */
function isMailId(value) {
    if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** @param {unknown} m
 * @returns {m is Record<string, unknown>} */
function hasMessageId(m) {
    if (!m || typeof m !== 'object' || ('error' in m && m.error)) return false;
    return isMailId(('databaseId' in m ? m.databaseId : null) ?? ('id' in m ? m.id : null));
}

/** An attachment-only mail is valid. An error envelope or a sign-in page is not. @param {unknown} m */
function hasMessageBody(m) {
    if (!m || typeof m !== 'object' || 'error' in m) return false;
    return ('body' in m && typeof m.body === 'string') || ('bodyPlain' in m && typeof m.bodyPlain === 'string')
        || ('attachments' in m && Array.isArray(m.attachments));
}

/**
 * Mail can return 0 or [] when the server does not advertise a special-use role.
 * INBOX is the case-insensitive reserved IMAP name, unlike translated display names.
 * @param {{ name?: string, specialRole?: string | string[] | 0, specialUse?: string | string[] }} m
 */
function normaliseRole(m) {
    for (const raw of [m.specialRole, m.specialUse]) {
        const role = Array.isArray(raw) ? raw[0] : raw;
        if (typeof role === 'string' && role) return role.replace(/^\\/, '').toLowerCase();
    }
    return /^inbox$/i.test(m.name ?? '') ? 'inbox' : null;
}

/**
 * The plain-text body. Mail returns the HTML in `body` when the message has an
 * HTML part; the tool promises text, so use the plain part when there is one,
 * else strip the HTML (scripts and styles dropped, nothing is executed).
 * @param {{ body?: string, bodyPlain?: string, hasHtmlBody?: boolean }} m
 */
function mailBodyText(m) {
    // Cap first: the HTML is stripped with regexes, so its size bounds the work.
    const raw = String(m.body || '').slice(0, MAX_RAW_BODY);
    const html = !!m.hasHtmlBody || /<\/?[a-z][^<>]*>/i.test(raw);
    if (html) return m.bodyPlain || stripHtmlToText(raw);
    return m.body || m.bodyPlain || '';
}

const MAIL_API_BASE = '/index.php/apps/mail/api';
const MAX_BODY_BYTES = 200 * 1024;

/**
 * The body as JSON, or as the raw text when it is not JSON ('' when unreadable).
 * @param {{ text: () => Promise<string> }} res
 */
async function readJsonSafe(res) {
    return parseBody(await res.text().catch(() => ''));
}

/** @param {string} text */
function parseBody(text) {
    try { return JSON.parse(text); } catch { return text; }
}

/**
 * @param {string} baseUrl
 * @param {string} path
 */
function api(baseUrl, path) {
    return `${baseUrl}${MAIL_API_BASE}${path}`;
}

const baseHeaders = {
    'Accept': 'application/json',
    'OCS-APIRequest': 'true', // harmless on non-OCS routes; required by some NC reverse proxies
};

/**
 * A message body cut to MAX_BODY_BYTES characters, marked when it was cut.
 * @param {string} text
 */
function trimBody(text) {
    if (!text) return text;
    if (text.length <= MAX_BODY_BYTES) return text;
    return text.slice(0, MAX_BODY_BYTES) + '\n\n... [truncated — body too large]';
}

module.exports = {
    mailError, normaliseRole, isMailId, hasMessageId, hasMessageBody, mailBodyText, MAX_BODY_BYTES, readJsonSafe, api, baseHeaders, trimBody,
};

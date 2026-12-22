// @typecheck
/**
 * Nextcloud Mail Tools — list / read / search / send mail via the Mail app's
 * REST API (/index.php/apps/mail/api/...). Mirrors the Gmail tool surface
 * so prompts that work for "search my inbox" / "summarise this email" /
 * "save this PDF attachment to /Documents" port across the two providers.
 *
 * Auth via ./nextcloudClient (OAuth Bearer when present, app-password Basic
 * otherwise). Mail's controllers don't carry the `#[CORS]` attribute that
 * forces Notes/Deck onto Basic auth — so Bearer works for automation fires too.
 *
 * Endpoint inventory and batch limits: docs/docs/integrations/nextcloud-mail.md.
 */

const manage = require('./nextcloudMailManage');
const { bulk, stats, undo } = require('./nextcloudMailBatch.mts');
const log = require('../telemetry/log');
const ncClient = require('./nextcloudClient');
const { cachedMailPage, toMailFilter, fetchMailSearch, messagesOf, mailSearchPage } = require('./nextcloudMailSearch.mts');
const { pollMessagePage } = require('./nextcloudMailChanges.mts');
const {
    mailError, normaliseRole, isMailId, hasMessageId, hasMessageBody, mailBodyText, MAX_BODY_BYTES, readJsonSafe, api, baseHeaders, trimBody,
} = require('./nextcloudMailShapes');
const { readMailAttachment, sendMail } = require('./nextcloudMailActions');


const NEXTCLOUD_MAIL_TOOLS = require('./nextcloudMailDefinitions');

// ─── Helpers ──────────────────────────────────────────────────────

function summariseMessage(m) {
    const header = m.messageId ?? (typeof m.id === 'string' && m.id.startsWith('<') ? m.id : null);
    return {
        // The database id: the only one the other Mail tools accept. `id` is an
        // RFC Message-ID string in some answers, so it is the last resort.
        id: m.databaseId ?? m.id,
        messageIdHeader: typeof header === 'string' ? header : null,
        threadRootId: m.threadRootId ?? null,
        from: Array.isArray(m.from) ? m.from.map(addr => addr.email || addr.label).join(', ') : (m.from?.email || m.from || null),
        to: Array.isArray(m.to) ? m.to.map(addr => addr.email || addr.label).join(', ') : null,
        subject: m.subject || '',
        dateInt: m.dateInt ?? m.date ?? null,
        preview: m.preview || m.previewText || null,
        hasAttachments: !!(m.hasAttachments || m.flags?.hasAttachments),
        tags: m.tags ?? {},
        flags: m.flags || {},
        mailboxId: m.mailboxId ?? null,
    };
}

function summariseAttachment(a) {
    return {
        id: a.id ?? a.attachmentId,
        filename: a.fileName || a.filename || a.name || '(unnamed)',
        mimeType: a.mime || a.mimeType || 'application/octet-stream',
        size: a.size || 0,
        isInline: !!a.isInline,
    };
}

// ─── Tool execution ──────────────────────────────────────────────

async function listAccounts(_args, { baseUrl, fetch: ncFetch, authError }) {
    const res = await ncFetch(api(baseUrl, '/accounts'), { headers: baseHeaders });
    if (!res.ok) return mailError(res, authError, 'account list');
    const data = await readJsonSafe(res);
    if (!Array.isArray(data) || data.some(a => a?.error || !isMailId(a?.accountId ?? a?.id))) {
        return { error: 'Unexpected Mail account list response. Could not check the configured accounts.' };
    }
    return {
        count: data.length,
        accounts: data.map(a => ({
            id: a.accountId ?? a.id,
            email: a.emailAddress || a.email || null,
            displayName: a.name || a.displayName || a.emailAddress || null,
            // Provisioning describes who set up the account, never whether it works.
            provisioned: a.provisioningId != null || a.provisioned === true,
            oauthNeedsReauth: a.oauthNeedsReauth === true,
        })),
    };
}

async function listMailboxes(args, { baseUrl, fetch: ncFetch, authError }) {
    if (args.accountId == null) return { error: 'accountId is required' };
    const url = api(baseUrl, `/mailboxes?accountId=${encodeURIComponent(args.accountId)}`);
    const res = await ncFetch(url, { headers: baseHeaders });
    if (!res.ok) return mailError(res, authError, 'mailbox list');
    const data = await readJsonSafe(res);
    const mailboxes = Array.isArray(data) ? data : data?.mailboxes;
    if (data?.error || !Array.isArray(mailboxes) || mailboxes.some(m => m?.error || !isMailId(m?.databaseId ?? m?.id))) {
        return { error: 'Unexpected Mail mailbox list response. Could not check the folders.' };
    }
    return {
        count: mailboxes.length,
        mailboxes: mailboxes.map(m => ({
            id: m.databaseId ?? m.id,
            name: m.name || null,
            displayName: m.displayName || m.name,
            unreadMessages: m.unread ?? m.unreadMessages ?? 0,
            delimiter: m.delimiter,
            specialRole: normaliseRole(m),
        })),
    };
}

function invalidSearchCursor({ cursor, cursorAfterId, cursorOrder }) {
    return (cursor != null && !isMailId(cursor))
        || (cursorAfterId != null && (!isMailId(cursorAfterId) || !isMailId(cursor)
            || !['oldest', 'newest'].includes(cursorOrder)));
}

async function searchResponse(args, { baseUrl, fetch: ncFetch, pollAfterId }, limit, query) {
    try {
        if (invalidSearchCursor(args)) return { error: 'Invalid Mail cursor.' };
        // Include the boundary second, then discard previously shown IDs.
        const cursor = Number(args.cursor) + (args.cursorAfterId == null ? 0 : args.cursorOrder === 'oldest' ? -1 : 1);
        return args.cursor != null && pollAfterId === undefined
            ? await cachedMailPage({ baseUrl, fetch: ncFetch }, args.mailboxId, args.cursorAfterId == null ? limit : 100, cursor, toMailFilter(query))
            : await fetchMailSearch({ mailboxId: args.mailboxId, query, limit: query && pollAfterId === undefined ? 100 : limit, pollAfterId }, { baseUrl, fetch: ncFetch });
    } catch (e) {
        if (/** @type {Error} */ (e)?.name === 'TimeoutError' || /** @type {Error} */ (e)?.name === 'AbortError') {
            return { error: 'Mail search timed out: the mailbox is large. Narrow it with a query (for example from:, subject: or flags:attachments) and a smaller limit.' };
        }
        throw e;
    }
}

async function searchMail(args, { baseUrl, fetch: ncFetch, authError, pollAfterId }) {
    if (args.mailboxId == null) return { error: 'mailboxId is required' };
    const limit = Math.min(Math.max(parseInt(args.limit) || 25, 1), 100);
    const query = args.query ? String(args.query) : undefined;
    const res = await searchResponse(args, { baseUrl, fetch: ncFetch, pollAfterId }, limit, query);
    if ('error' in res) return res;
    if (res.status === 202) return { error: 'Mail is still syncing this mailbox. Wait a moment and retry the search.' };
    if (!res.ok) return mailError(res, authError, 'search');
    const rows = messagesOf(res.body);
    if (!rows || !rows.every(hasMessageId)) {
        return { error: 'Unexpected Mail search response. Could not check the messages.' };
    }
    if (pollAfterId !== undefined) {
        const selected = await pollMessagePage({ mailboxId: args.mailboxId, afterId: pollAfterId, limit, rows, body: res.body }, { baseUrl, fetch: ncFetch });
        const messages = selected.map(summariseMessage);
        return { mailboxId: args.mailboxId, count: messages.length, messages };
    }
    const { selected, boundary, order, blocked, orderChanged } = mailSearchPage(rows, { ...args, fromSync: res.fromSync, limit });
    if (orderChanged) return { error: 'Mailbox sort order changed. Restart the search with the same sort order.' };
    const messages = selected.map(summariseMessage);
    return {
        mailboxId: args.mailboxId, count: messages.length, messages,
        ...(isMailId(boundary?.dateInt) ? {
            nextCursor: Number(boundary.dateInt), nextCursorAfterId: Number(boundary.databaseId ?? boundary.id), cursorOrder: order,
        } : {}),
        ...(blocked ? { error: 'Too many messages share the same timestamp. Narrow the search to continue.' } : {}),
    };
}

/** What nextcloud_mail_read answers for a message body `m`. */
function readAnswer(m, messageId) {
    const attachments = Array.isArray(m.attachments) ? m.attachments.map(summariseAttachment) : [];
    const bodyText = mailBodyText(m);
    const truncated = (bodyText || '').length > MAX_BODY_BYTES;
    return {
        id: m.databaseId ?? messageId,
        messageIdHeader: typeof m.messageId === 'string' ? m.messageId : null,
        from: m.from || null,
        to: m.to || null,
        cc: m.cc || null,
        subject: m.subject || '',
        dateInt: m.dateInt ?? null,
        hasHtmlBody: !!m.hasHtmlBody,
        truncated,
        body: trimBody(bodyText),
        attachments,
    };
}

function fetchMailBody(messageId, { baseUrl, fetch: ncFetch }) {
    return ncFetch(api(baseUrl, `/messages/${encodeURIComponent(messageId)}/body`), {
        headers: baseHeaders,
    });
}

async function mailReadResult(res, messageId, authError) {
    if (!res.ok) return mailError(res, authError, 'read');
    const m = await readJsonSafe(res);
    if (!hasMessageBody(m)) return { error: 'Unexpected Mail response' };
    return readAnswer(m, messageId);
}

async function readMail({ messageId }, ctx) {
    if (messageId == null) return { error: 'messageId is required' };
    return mailReadResult(await fetchMailBody(messageId, ctx), messageId, ctx.authError);
}

async function saveAttachment(args, { baseUrl, fetch: ncFetch, authError }) {
    if (args.messageId == null || !args.attachmentId || !args.targetPath) {
        return { error: 'messageId, attachmentId, and targetPath are required' };
    }
    const url = api(baseUrl, `/messages/${encodeURIComponent(args.messageId)}/attachment/${encodeURIComponent(args.attachmentId)}`);
    const res = await ncFetch(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: args.targetPath }),
    });
    if (res.status === 409) return { ...await mailError(res, authError, 'attachment save'), error: `Target folder doesn't exist: ${args.targetPath}. Create it first with nextcloud_create_folder.` };
    if (!res.ok) return mailError(res, authError, 'attachment save');
    return {
        success: true,
        messageId: args.messageId,
        attachmentId: args.attachmentId,
        savedTo: args.targetPath,
    };
}

async function setFlags(args, { baseUrl, fetch: ncFetch, authError }) {
    if (args.messageId == null) return { error: 'messageId is required' };
    /** @type {{ seen?: boolean; flagged?: boolean; junk?: boolean }} */
    const flags = {};
    if (args.seen !== undefined) flags.seen = !!args.seen;
    if (args.flagged !== undefined) flags.flagged = !!args.flagged;
    if (args.junk !== undefined) flags.junk = !!args.junk;
    if (Object.keys(flags).length === 0) return { error: 'at least one flag (seen/flagged/junk) must be provided' };

    const res = await ncFetch(api(baseUrl, `/messages/${encodeURIComponent(args.messageId)}/flags`), {
        method: 'PUT',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ flags }),
    });
    if (!res.ok) return mailError(res, authError, 'set flags');
    return { success: true, messageId: args.messageId, flags };
}

async function readThreadPage(rows, offset, ctx) {
    const messages = [];
    const missingMessageIds = [];
    let next = offset;
    let size = 0;
    for (const row of rows.slice(offset, offset + 10)) {
        const id = row.databaseId ?? row.id;
        const response = await fetchMailBody(id, ctx);
        next += 1;
        if (response.status === 404) {
            missingMessageIds.push(id);
            continue;
        }
        const message = await mailReadResult(response, id, ctx.authError);
        if ('error' in message) return message;
        messages.push(message);
        size += message.body?.length || 0;
        if (size >= MAX_BODY_BYTES) break;
    }
    return {
        total: rows.length, messages, nextOffset: next < rows.length ? next : null,
        ...(missingMessageIds.length ? { missingMessageIds } : {}),
    };
}

async function thread({ messageId, offset = 0 }, ctx) {
    if (!isMailId(messageId) || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Invalid message or offset.' };
    const result = await manage.request(ctx, 'GET', `/messages/${messageId}/thread`, undefined);
    if ('error' in result) return result;
    const rows = result.data;
    if (!Array.isArray(rows) || !rows.every(hasMessageId)) return { error: 'Unexpected Mail thread.' };
    return readThreadPage(rows, offset, ctx);
}

const HANDLERS = {
    nextcloud_mail_list_accounts: listAccounts,
    nextcloud_mail_list_mailboxes: listMailboxes,
    nextcloud_mail_search: searchMail,
    nextcloud_mail_read: readMail,
    nextcloud_mail_read_attachment: readMailAttachment,
    nextcloud_mail_save_attachment: saveAttachment,
    nextcloud_mail_send: sendMail,
    nextcloud_mail_set_flags: setFlags,
    nextcloud_mail_move: manage.moveMail,
    nextcloud_mail_create_folder: (args, ctx) => manage.folder({ ...args, action: 'create' }, ctx),
    nextcloud_mail_folder: (args, ctx) => manage.folder({ ...args, accountId: undefined }, ctx),
    nextcloud_mail_copy: manage.copy,
    nextcloud_mail_label: manage.label,
    nextcloud_mail_tag: manage.tag,
    nextcloud_mail_sieve: manage.sieve,
    nextcloud_mail_draft: manage.draft,
    nextcloud_mail_thread: thread,
    nextcloud_mail_stats: stats,
    nextcloud_mail_bulk: bulk,
    nextcloud_mail_undo: undo,
};

/**
 * @param {string} toolName
 * @param {string} userId
 * @param {{ runScope?: { runId: string, rootRunId?: string } | null, pollAfterId?: number | null }} [extra]  internal run or poll state
 */
async function executeNextcloudMailTool(toolName, args, userId, session, extra = {}) {
    const ctx = { ...(await ncClient.resolveAuth(session, userId)), userId, runScope: extra?.runScope || null, pollAfterId: extra?.pollAfterId };
    const handler = Object.hasOwn(HANDLERS, toolName) ? HANDLERS[toolName] : null;
    if (!handler) return { error: `Unknown Nextcloud Mail tool: ${toolName}` };
    const result = await handler(args, ctx);
    if (!['list_accounts', 'list_mailboxes', 'search', 'read', 'read_attachment', 'thread', 'stats'].includes(toolName.slice('nextcloud_mail_'.length))) {
        log.info('Nextcloud Mail operation', { toolName, userId, success: !result.error, dryRun: result.dryRun,
            mailboxId: isMailId(args.mailboxId) ? Number(args.mailboxId) : undefined,
            destMailboxId: isMailId(args.destMailboxId) ? Number(args.destMailboxId) : undefined,
            changed: result.changed, failed: result.failures?.length, requestId: result.requestId });
    }
    return result;
}

/**
 * @param {string} toolName
 */
function isNextcloudMailTool(toolName) {
    return typeof toolName === 'string' && toolName.startsWith('nextcloud_mail_');
}

module.exports = {
    NEXTCLOUD_MAIL_TOOLS,
    executeNextcloudMailTool,
    isNextcloudMailTool,
};

/**
 * @typedef {{ email?: string, label?: string }} MailAddress
 */

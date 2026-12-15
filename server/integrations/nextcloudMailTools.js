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
 * Endpoint surface (verified against nextcloud/mail main branch):
 *   GET  /api/accounts                                  — list mail accounts
 *   GET  /api/accounts/{id}/test                        — test connectivity
 *   GET  /api/messages?mailboxId&filter&limit&view      — search the message cache (no mailbox lock)
 *   POST /api/mailboxes/{id}/sync                       — refresh newest mail or initialise a mailbox
 *                                                          (see ./nextcloudMailSearch.mts)
 *   GET  /api/messages/{id}/body                        — message body + headers
 *   GET  /api/messages/{id}/attachment/{attId}          — download attachment bytes
 *   POST /api/messages/{id}/attachment/{attId}          — save attachment to Files
 *                                                          (body: {targetPath})
 *   PUT  /api/messages/{id}/flags                       — set flags (seen, flagged, ...)
 *   POST /api/messages/{id}/move                        — move to mailbox
 *   POST /api/accounts/{id}/draft                       — create draft (returns id)
 *   POST /api/outbox/from-draft/{id}                    — promote draft to outbox
 *   POST /api/outbox/{id}                                — send outbox message
 */

const ncClient = require('./nextcloudClient');
const { fetchMailSearch, messagesOf, messagePage } = require('./nextcloudMailSearch.mts');
const { pollMessagePage } = require('./nextcloudMailChanges.mts');
const {
    mailError, normaliseRole, isMailId, hasMessageId, hasMessageBody, mailBodyText, MAX_BODY_BYTES, readJsonSafe, api, baseHeaders, trimBody,
} = require('./nextcloudMailShapes');
const { readMailAttachment, sendMail, ATTACHMENTS_PARAMETER } = require('./nextcloudMailActions');


const NEXTCLOUD_MAIL_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_list_accounts',
            description: 'List configured Nextcloud Mail accounts. Use each requested account id with list_mailboxes. provisioned only means centrally managed. A manually configured account (provisioned=false) is valid too. Only oauthNeedsReauth=true signals an OAuth sign-in is needed.',
            parameters: { type: 'object', properties: {} }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_list_mailboxes',
            description: 'List mailboxes (folders) on a Nextcloud Mail account: Inbox, Sent, Drafts, Archive, custom labels. Returns each mailbox\'s id, name (e.g. "INBOX"), displayName, unreadMessages, special-use role (inbox, sent, drafts, ...). Mail does not report a message count per mailbox.',
            parameters: {
                type: 'object',
                properties: {
                    accountId: { type: 'integer', description: 'Account id from nextcloud_mail_list_accounts.' }
                },
                required: ['accountId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_search',
            description: 'Search messages in a mailbox. For the single latest received email, use limit=1 per inbox and omit query (read and unread), then compare dateInt (Unix seconds) across the requested inboxes. Only filter unread if requested. Returns id (use as messageId), messageIdHeader (RFC header only), from, subject, dateInt, preview, hasAttachments, flags.',
            parameters: {
                type: 'object',
                properties: {
                    mailboxId: { type: 'integer', description: 'Mailbox id from nextcloud_mail_list_mailboxes.' },
                    query: { type: 'string', description: 'Empty / omitted returns the most recent messages. Free text matches the subject, sender or recipient. Operators: from:, to:, cc:, subject:, body: (message text, slower), is:unread, is:starred, flags:attachments; quote a phrase: subject:"single sign-on". Searches run in parallel without conflict.' },
                    limit: { type: 'integer', description: 'Max messages (default 25, max 100).' }
                },
                required: ['mailboxId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_read',
            description: 'Read a single email by message id. Returns full headers (from, to, cc, subject, date), the plain-text body, and a list of attachments with their attachmentId so you can call nextcloud_mail_read_attachment or nextcloud_mail_save_attachment.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id (from search results).' }
                },
                required: ['messageId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_read_attachment',
            description: 'Download an attachment and extract its text content (PDF → OCR, DOCX/XLSX → structured text). Use this when you want the AI to read the contents of an attachment but NOT save it to the user\'s files. Use nextcloud_mail_save_attachment instead if the user wants the file persisted in Nextcloud Files.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    attachmentId: { type: 'string', description: 'Attachment id (from nextcloud_mail_read).' },
                    filename: { type: 'string', description: 'Filename for logging / extraction hints.' }
                },
                required: ['messageId', 'attachmentId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_save_attachment',
            description: 'Save an email attachment directly to a folder in Nextcloud Files (no download/re-upload — handled server-side by the Mail app). Use this when the user asks "save the PDF from this email to /Documents" or similar. The user has approved this — go ahead.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    attachmentId: { type: 'string', description: 'Attachment id (from nextcloud_mail_read). Pass "0" to save all attachments.' },
                    targetPath: { type: 'string', description: 'Destination folder path in Nextcloud Files (e.g. "/Documents/Invoices/2026"). Folder must exist — use nextcloud_create_folder first if needed.' }
                },
                required: ['messageId', 'attachmentId', 'targetPath']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_send',
            description: 'Compose and send an email through Nextcloud Mail. The user has approved this — go ahead. For replies, set replyTo to the original messageId so the new message threads correctly. The mail goes through the outbox: drafted, then sent in one round-trip.',
            parameters: {
                type: 'object',
                properties: {
                    accountId: { type: 'integer', description: 'Sending account id (from list_accounts).' },
                    to: { type: 'string', description: 'Recipient(s), comma-separated.' },
                    cc: { type: 'string', description: 'Optional CC recipients.' },
                    bcc: { type: 'string', description: 'Optional BCC recipients.' },
                    subject: { type: 'string', description: 'Subject line.' },
                    body: { type: 'string', description: 'Plain-text body.' },
                    isHtml: { type: 'boolean', description: 'If true, body is interpreted as HTML.' },
                    replyTo: { type: 'integer', description: 'Optional: the messageId (from nextcloud_mail_search or the mail trigger) being replied to. The reply threads on that message\'s Message-ID header (In-Reply-To / References); a message that cannot be read stops the send.' },
                    attachments: ATTACHMENTS_PARAMETER,
                },
                required: ['accountId', 'to', 'subject', 'body']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_set_flags',
            description: 'Mark a message read/unread, flagged/unflagged, or junk. Always confirm with the user before flagging as junk.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    seen: { type: 'boolean', description: 'true = mark read, false = unread.' },
                    flagged: { type: 'boolean', description: 'true = star the message.' },
                    junk: { type: 'boolean', description: 'true = mark as junk/spam.' }
                },
                required: ['messageId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_move',
            description: 'Move a message to another mailbox (e.g. archive, custom label). The user has approved this.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    destMailboxId: { type: 'integer', description: 'Target mailbox id (from list_mailboxes).' }
                },
                required: ['messageId', 'destMailboxId']
            }
        }
    }
];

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
            specialRole: normaliseRole(m),
        })),
    };
}

async function searchMail(args, { baseUrl, fetch: ncFetch, authError, pollAfterId }) {
    if (args.mailboxId == null) return { error: 'mailboxId is required' };
    const limit = Math.min(Math.max(parseInt(args.limit) || 25, 1), 100);
    const query = args.query ? String(args.query) : undefined;
    let res;
    try {
        res = await fetchMailSearch({ mailboxId: args.mailboxId, query, limit, pollAfterId }, { baseUrl, fetch: ncFetch });
    } catch (e) {
        if (/** @type {Error} */ (e)?.name === 'TimeoutError' || /** @type {Error} */ (e)?.name === 'AbortError') {
            return { error: 'Mail search timed out: the mailbox is large. Narrow it with a query (for example from:, subject: or flags:attachments) and a smaller limit.' };
        }
        throw e;
    }
    if (res.status === 202) return { error: 'Mail is still syncing this mailbox. Wait a moment and retry the search.' };
    if (!res.ok) return mailError(/** @type {Response} */ (/** @type {unknown} */ (res)), authError, 'search');
    const rows = messagesOf(res.body);
    if (!rows || !rows.every(hasMessageId)) {
        return { error: 'Unexpected Mail search response. Could not check the messages.' };
    }
    const selected = pollAfterId === undefined ? messagePage(rows, query, limit)
        : await pollMessagePage({ mailboxId: args.mailboxId, afterId: pollAfterId, limit, rows, body: res.body }, { baseUrl, fetch: ncFetch });
    const messages = selected.map(summariseMessage);
    return { mailboxId: args.mailboxId, count: messages.length, messages };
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

async function readMail(args, { baseUrl, fetch: ncFetch, authError }) {
    if (args.messageId == null) return { error: 'messageId is required' };
    const res = await ncFetch(api(baseUrl, `/messages/${encodeURIComponent(args.messageId)}/body`), {
        headers: baseHeaders,
    });
    if (!res.ok) return mailError(res, authError, 'read');
    const m = await readJsonSafe(res);
    if (!hasMessageBody(m)) return { error: 'Unexpected Mail response' };
    return readAnswer(m, args.messageId);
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
    if (res.status === 409) return { error: `Target folder doesn't exist: ${args.targetPath}. Create it first with nextcloud_create_folder.` };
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

async function moveMail(args, { baseUrl, fetch: ncFetch, authError }) {
    if (args.messageId == null || args.destMailboxId == null) {
        return { error: 'messageId and destMailboxId are required' };
    }
    const res = await ncFetch(api(baseUrl, `/messages/${encodeURIComponent(args.messageId)}/move`), {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ destMailboxId: args.destMailboxId }),
    });
    if (!res.ok) return mailError(res, authError, 'move');
    return { success: true, messageId: args.messageId, destMailboxId: args.destMailboxId };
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
    nextcloud_mail_move: moveMail,
};

/**
 * @param {string} toolName
 * @param {string} userId
 * @param {{ runScope?: { runId: string, rootRunId?: string } | null, pollAfterId?: number | null }} [extra]  internal run or poll state
 */
async function executeNextcloudMailTool(toolName, args, userId, session, extra = {}) {
    const ctx = { ...(await ncClient.resolveAuth(session, userId)), runScope: extra?.runScope || null, pollAfterId: extra?.pollAfterId };
    const handler = Object.hasOwn(HANDLERS, toolName) ? HANDLERS[toolName] : null;
    if (!handler) return { error: `Unknown Nextcloud Mail tool: ${toolName}` };
    return handler(args, ctx);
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

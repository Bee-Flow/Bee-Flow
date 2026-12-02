// @typecheck
/**
 * The `mailbox` connector kind — a Gmail/Outlook mailbox as an app data source.
 *
 * Emits two grains so the existing sync machinery does the rest:
 *   grain 0 — messages     → the connector's `sync.tableId`
 *   grain 1 — attachments  → `sync.children[0]`, related back by `_parentIndex`
 *
 * Idempotency is NOT bespoke: `sync.mode:'upsert'` on `provider_message_id`,
 * backed by a UNIQUE index on that column, is the equivalent of the support
 * inbox's `uq_support_messages_provider_msg`. Combined with the overlap window
 * in services/email/fetch.js, re-listing the same message is a no-op update.
 *
 * The destination table shape is SHIPPED (MAILBOX_TABLE_TEMPLATE), not inferred
 * from a sample: a first sample with no attachments would produce a table with
 * no attachment columns, and identity detection could pick the nullable
 * rfc822_message_id over provider_message_id — quietly breaking dedupe forever.
 */

const emailFetch = require('../services/email/fetch');
const { resolveMailboxIdentity, sharedModeFor } = require('./mailboxIdentity');
// The shipped table shapes live in a leaf module so the editor catalog
// (componentSpecs.js) can serve them without loading this connector.
const {
    MAILBOX_TABLE_TEMPLATE,
    MAILBOX_THREAD_TABLE_TEMPLATE,
    MAILBOX_ATTACHMENT_TABLE_TEMPLATE,
    MAILBOX_TABLE_TEMPLATES,
} = require('./mailboxTableTemplates');
const { expandThreads, listAttachmentRows, dedupeAttachmentRows } = require('./mailboxThreadsAndFiles');
// One wording for "no access", shared with the Outlook automation steps and trigger.
const { sharedMailboxDeniedText } = require('../core/integrations/outlookMailbox.mts');

const MAX_MAILBOX_ROWS = 200;
// How many conversations one threaded run will expand in full. Each costs a
// provider round-trip, so this is the brake on a busy label.
const MAX_THREAD_EXPANSIONS = 25;

/**
 * @param {number} status
 * @param {string} message
 * @param {string} code
 * @returns {MailboxError}
 */
function mailboxError(status, message, code) {
    const err = new Error(message);
    err.status = status;
    if (code) err.code = code;
    return err;
}

// ── Error classification ────────────────────────────────────────────────────

/** The reason Graph gave for a 400 (its error.message), short enough to show. */
function graphReason(err) {
    const raw = String(err?.message || '');
    const marker = '"message":"';
    const at = raw.indexOf(marker);
    if (at >= 0) {
        const reason = raw.slice(at + marker.length).split('"')[0].trim();
        if (reason) return reason.slice(0, 200);
    }
    return 'check the "Only mail matching" text.';
}

/**
 * Turn a provider failure into something the client can act on.
 *
 * A 403 on a shared mailbox is the single most likely real-world failure (the
 * tenant never granted Mail.*.Shared), and it is NOT a "connect your account"
 * problem — the account is connected, it just cannot reach that mailbox. Saying
 * "connect Outlook" there sends the user in a loop.
 */
function classifyMailboxError(err, connector) {
    if (Number.isInteger(err?.status) && err.code) return err;

    const status = err?.status;
    const isShared = connector?.mode === 'shared';

    if (status === 403) {
        if (isShared) {
            return mailboxError(403, sharedMailboxDeniedText(connector.address), 'shared_mailbox_denied');
        }
        return mailboxError(403, 'This mailbox refused the request.', 'mailbox_denied');
    }
    if (status === 404 && isShared) {
        return mailboxError(404, `Mailbox ${connector.address} was not found.`, 'mailbox_not_found');
    }
    if (status === 429) {
        const e = mailboxError(429, 'The mail provider is rate limiting us. The next sync will retry.', 'mailbox_throttled');
        if (err.retryAfterMs) e.retryAfterMs = err.retryAfterMs;
        return e;
    }
    if (status === 401 || /invalid_grant|reconnect the mailbox|no valid .* tokens/i.test(String(err?.message || ''))) {
        const e = mailboxError(409, 'The mailbox connection expired — reconnect it in Settings → Connections.', 'connection_required');
        e.provider = connector?.provider === 'gmail' ? 'gmail' : 'outlook';
        return e;
    }
    if (status === 400 && connector?.provider === 'outlook' && connector?.query) {
        return mailboxError(422, `Outlook did not accept the search: ${graphReason(err)}`, 'mailbox_query_invalid');
    }
    return mailboxError(502, `Mailbox sync failed: ${String(err?.message || err).slice(0, 200)}`, 'connector_failed');
}

// ── Runner ──────────────────────────────────────────────────────────────────

/**
 * Run one mailbox pull.
 *
 * @param {MailboxConnectorConfig} connector  the `mailbox` connector config
 * @param {Partial<Omit<import('./connectors/runners').ConnectorCtx, 'deps'>> & { deps?: Partial<import('./connectors/session').ConnectorDeps> & { mailboxIdentity?: Partial<import('./mailboxIdentity').Deps> } }} [ctx]
 * @returns {Promise<{rows: object[], grains: Array<{level: unknown, rows}>, meta?: Record<string, unknown>}>}
 */
async function runMailboxConnector(connector, ctx = {}) {
    const { app, viewerId = null, systemArgs = {}, deps } = ctx;

    let identity;
    try {
        identity = await resolveMailboxIdentity(connector, { app, viewerId, deps: deps?.mailboxIdentity });
    } catch (err) {
        throw err.code ? err : classifyMailboxError(err, connector);
    }

    // A shared Gmail mailbox is a delivered alias inside the user's own mailbox,
    // never a delegated one — fetch.js encodes that, but be explicit here too so
    // a future reader doesn't "fix" it.
    if (connector.mode === 'shared' && sharedModeFor(connector.provider) === 'delivered_alias' && !connector.address) {
        throw mailboxError(400, 'A shared Gmail mailbox needs the team address to look for.', 'bad_connector');
    }

    const max = Math.min(
        Number.isFinite(connector.maxPerRun) && connector.maxPerRun > 0 ? connector.maxPerRun : 100,
        MAX_MAILBOX_ROWS,
    );

    const lookbackDays = Number.isFinite(connector.lookbackDays) && connector.lookbackDays > 0 ? connector.lookbackDays : 7;
    const lookbackIso = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();

    // `since` is the sync watermark. On a first run there is none, so fall back
    // to lookbackDays rather than pulling the entire mailbox history.
    //
    // In THREAD mode the watermark is deliberately not used for the search. A
    // label belongs to a MESSAGE: the reply that lands later carries none, so it
    // matches neither the query nor a watermark that has already moved past the
    // labelled message. The search therefore re-runs over the whole lookback
    // window each time and the threads it finds are expanded in full below —
    // bounded by maxPerRun, and the upsert makes re-seeing a message free. (Outlook
    // filters this window on lastModifiedDateTime, so a label added later to an older
    // message is found as long as it was modified inside the window.)
    let since = connector.groupIntoThreads ? lookbackIso : (/** @type {{ since?: string | null }} */ (systemArgs).since || null);
    if (!since) since = lookbackIso;

    /** @type {{ messages: MailMessage[]; nextPageToken: string | null; }} */
    let listed;
    try {
        listed = await emailFetch.listMessages({
            provider: identity.provider,
            tokens: identity.tokens,
            onRefresh: identity.onRefresh,
            mailbox: identity.mailbox,
            folder: connector.folder || 'inbox',
            query: connector.query || '',
            since,
            max,
            includeBody: connector.includeBody !== false,
        });
    } catch (err) {
        throw classifyMailboxError(err, connector);
    }

    let messages = (listed.messages || []).slice(0, max);

    // Thread mode: pull in the rest of each conversation the search touched
    // (expandThreads), and know which threads we hold only a slice of.
    let partialThreads = new Set();
    if (connector.groupIntoThreads) {
        ({ messages, partialThreads } = await expandThreads(messages, identity, connector, {
            emailFetch, maxExpansions: MAX_THREAD_EXPANSIONS, maxRows: MAX_MAILBOX_ROWS,
        }));
    }

    // Attachment METADATA plus a pending descriptor, no bytes; the same file
    // seen twice in one conversation counts once.
    const listedAttachments = connector.includeAttachmentMeta !== false
        ? await listAttachmentRows(messages, identity, connector, emailFetch)
        : [];
    const attachmentRows = dedupeAttachmentRows(listedAttachments);

    // ── Optional: roll the messages up into conversations ────────────────
    // With this on, grain 0 becomes one row per CONVERSATION and grain 1 the
    // messages, each pointing at its conversation through `_parentIndex`. That
    // is what lets an app's main table be "tickets" and have them appear by
    // themselves — without it a mailbox only ever fills a flat message log and
    // something else has to invent the ticket.
    if (connector.groupIntoThreads) {
        const threads = groupIntoThreads(messages, partialThreads);
        // Attachments move down a level with their message. This used to compute
        // attachmentRows and then silently drop them here, so a threaded mailbox
        // — the support desk — never got attachments at all, whatever
        // includeAttachmentMeta said. `_parentIndex` is remapped from the
        // original message order to the position in the regrouped messages
        // grain, because that is now the parent.
        const messageIndexBySource = new Map(threads.messages.map((m, i) => [m.provider_message_id, i]));
        const rebased = [];
        for (const row of attachmentRows) {
            const parent = messageIndexBySource.get(messages[row._parentIndex]?.provider_message_id);
            if (parent === undefined) continue;
            rebased.push({ ...row, _parentIndex: parent });
        }
        return {
            rows: threads.threads,
            grains: [
                { level: 0, rows: threads.threads },
                { level: 1, rows: threads.messages },
                { level: 2, rows: rebased },
            ],
            meta: {
                fetched: messages.length,
                threads: threads.threads.length,
                attachments: rebased.length,
                mailbox: identity.mailbox.address,
            },
        };
    }

    return {
        rows: messages,
        grains: [
            { level: 0, rows: messages },
            { level: 1, rows: attachmentRows },
        ],
        // Surfaced in the sync state so an operator can see throughput.
        meta: { fetched: messages.length, attachments: attachmentRows.length, mailbox: identity.mailbox.address },
    };
}

/**
 * Roll a flat message list into conversations.
 *
 * Order matters twice over:
 *  • threads keep FIRST-SEEN order, and each message's `_parentIndex` is the
 *    index into that array — connectorSync relates a child row to its parent
 *    positionally, never by matching a column.
 *  • the conversation's summary fields come from the NEWEST message in the
 *    batch, so a re-sync moves `last_message_at` forward rather than back.
 *
 * The emitted columns are deliberately only the ones the mailbox owns. An
 * upsert UPDATE writes exactly the columns present in the row, so anything the
 * team owns — status, priority, assignee — survives every re-sync untouched.
 * @param {MailMessage[]} messages
 */
function groupIntoThreads(messages, partialThreads = null) {
    const byKey = new Map();
    const outMessages = [];

    for (const msg of messages) {
        const key = msg.thread_key || msg.provider_thread_id || msg.provider_message_id;
        if (!key) continue;

        let entry = byKey.get(key);
        if (!entry) {
            entry = {
                index: byKey.size,
                complete: !partialThreads || !partialThreads.has(key),
                firstInboundAt: null,
                firstOutboundAfterAt: null,
                thread: {
                    thread_key: key,
                    subject: msg.subject || '(no subject)',
                    requester_email: '',
                    requester_name: '',
                    last_message_at: null,
                    message_count: 0,
                    has_unread: false,
                    mailbox_address: msg.mailbox_address || '',
                    provider: msg.provider || '',
                },
            };
            byKey.set(key, entry);
        }

        const t = entry.thread;
        t.message_count += 1;
        // Unread is a property of the conversation: one unread inbound message
        // is enough to make the whole thread need attention.
        if (msg.direction === 'inbound' && msg.is_read === false) t.has_unread = true;

        // First response time — a fact about the MAIL, not a judgement, which is
        // why it belongs here and not in an automation. Computed only for threads we
        // hold in full (see `complete` below).
        const at = msg.received_at || null;
        if (at && msg.direction === 'inbound' && (!entry.firstInboundAt || at < entry.firstInboundAt)) {
            entry.firstInboundAt = at;
        }
        if (at && msg.direction === 'outbound') {
            if (!entry.firstOutboundAfterAt || at < entry.firstOutboundAfterAt) entry.firstOutboundAfterAt = at;
        }

        // The customer is whoever wrote IN — never our own outbound address.
        if (msg.direction === 'inbound' && msg.from_email && !t.requester_email) {
            t.requester_email = msg.from_email;
            t.requester_name = msg.from_name || '';
        }

        if (at && (!t.last_message_at || at > t.last_message_at)) {
            t.last_message_at = at;
            // Subject follows the newest message so a renamed thread reads right.
            if (msg.subject) t.subject = msg.subject;
        }

        // Fallback recipient: a thread whose only messages are OUTBOUND has no
        // customer by the rule above, so its Reply button had nobody to send to
        // and failed at submit. Remember who it was addressed to; used only if
        // no inbound message ever turns up.
        if (!t.requester_email && msg.direction === 'outbound' && msg.to_emails) {
            entry.fallbackTo = entry.fallbackTo || String(msg.to_emails).split(',')[0].trim();
        }

        outMessages.push({ ...msg, _parentIndex: entry.index });
    }

    return {
        threads: [...byKey.values()].map((e) => {
            if (!e.thread.requester_email && e.fallbackTo) e.thread.requester_email = e.fallbackTo;

            if (e.complete) {
                // Only a thread held in full can be measured. A first-response
                // time computed over a slice is not "approximate", it is a
                // different number every run.
                const { firstInboundAt, firstOutboundAfterAt } = e;
                if (firstInboundAt && firstOutboundAfterAt && firstOutboundAfterAt > firstInboundAt) {
                    e.thread.first_response_secs = Math.round(
                        (Date.parse(firstOutboundAfterAt) - Date.parse(firstInboundAt)) / 1000,
                    );
                }
                return e.thread;
            }

            // A PARTIAL thread — the run hit MAX_THREAD_EXPANSIONS, so we are
            // looking at whatever the search happened to match. Drop the roll-up
            // columns rather than overwrite a correct stored value with a
            // smaller wrong one: an upsert only writes the columns present, so
            // omitting them leaves the previous, complete answer alone.
            const { message_count: _c, has_unread: _u, ...partial } = e.thread;
            return partial;
        }),
        messages: outMessages,
    };
}

module.exports = {
    runMailboxConnector,
    computeThreadKey: emailFetch.computeThreadKey,
    // The file import (mailboxFileImportRun.mts) fetches attachments through the same read layer.
    getAttachmentBytes: emailFetch.getAttachmentBytes,
    classifyMailboxError,
    MAILBOX_TABLE_TEMPLATE,
    MAILBOX_THREAD_TABLE_TEMPLATE,
    MAILBOX_ATTACHMENT_TABLE_TEMPLATE,
    MAILBOX_TABLE_TEMPLATES,
    _groupIntoThreads: groupIntoThreads,
    MAX_MAILBOX_ROWS,
};

/**
 * @typedef {{ id?: string, provider?: 'gmail'|'outlook', runAs?: string, displayName?: string, mode?: string, address?: string, maxPerRun?: number, lookbackDays?: number,
 *   groupIntoThreads?: boolean, folder?: string, query?: string, includeBody?: boolean, includeAttachmentMeta?: boolean }} MailboxConnectorConfig
 */

/** @typedef {Error & { status?: number, code?: string, retryAfterMs?: number, provider?: string }} MailboxError */

/** @typedef {{ provider_message_id?: string, provider_thread_id?: string, thread_key?: string, has_attachments?: boolean, subject?: string, direction?: string, is_read?: boolean, received_at?: string, from_email?: string, from_name?: string, to_emails?: string, mailbox_address?: string, provider?: string, _parentIndex?: number }} MailMessage  one message row as the mail provider layer returns it */

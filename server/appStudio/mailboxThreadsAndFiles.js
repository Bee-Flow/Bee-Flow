// @typecheck strict
/**
 * Two phases of one mailbox pull (runMailboxConnector, mailboxConnector.js),
 * between the search and the grains: expanding each conversation the search
 * touched, and listing the attachment METADATA of the messages (no bytes)
 * with the grouping appropriate to the mailbox hook.
 */

'use strict';

const { fallback } = require('../utils/bestEffort');

/**
 * @typedef {import('./mailboxConnector').MailboxConnectorConfig} MailboxConnectorConfig
 * @typedef {import('./mailboxConnector').MailMessage} MailMessage
 * @typedef {Awaited<ReturnType<typeof import('./mailboxIdentity').resolveMailboxIdentity>>} MailboxIdentity
 * @typedef {typeof import('../services/email/fetch')} EmailFetch  the mail read layer, passed in by the connector
 * @typedef {{ provider_message_id?: string, thread_key?: string, filename?: string, size?: number, mime_type?: string,
 *   provider_attachment_id?: string, file?: { attachmentId?: string, [key: string]: unknown },
 *   _parentIndex: number, [column: string]: unknown }} AttachmentRow  one attachment row of grain 1 (grain 2 when threaded)
 */

/**
 * The first thread_key seen for each provider thread id.
 * @param {MailMessage[]} messages
 * @returns {Map<string, string>}
 */
function threadKeysByProviderId(messages) {
    /** @type {Map<string, string>} */
    const threadKeyByProviderId = new Map();
    for (const m of messages) {
        if (m.provider_thread_id && !threadKeyByProviderId.has(m.provider_thread_id)) {
            threadKeyByProviderId.set(m.provider_thread_id, m.thread_key || m.provider_thread_id);
        }
    }
    return threadKeyByProviderId;
}

/**
 * Append distinct replies up to the batch limit. A duplicate after the last
 * available slot still fits, so only a new message can make the read partial.
 * @param {MailMessage[]} messages
 * @param {MailMessage[]} replies
 * @param {Set<string | undefined>} seen
 * @param {number} maxRows
 */
function appendReplies(messages, replies, seen, maxRows) {
    for (const m of replies) {
        if (!m.provider_message_id || seen.has(m.provider_message_id)) continue;
        if (messages.length >= maxRows) return false;
        seen.add(m.provider_message_id);
        messages.push(m);
    }
    return true;
}

/** @typedef {import('./mailboxSyncProgress.mts').ThreadPage} ThreadPage */

/** @param {number} offset @param {number} count @param {boolean} resume */
function startThreadOffset(offset, count, resume) {
    if (resume && offset === -1) return count;
    return Number.isInteger(offset) && offset >= 0 && offset < count ? offset : 0;
}

/** @param {Map<string, ThreadPage>} pending @param {ThreadPage | undefined} previous
 *  @param {string} threadId @param {string} key @param {unknown} error */
function recoverThreadCursor(pending, previous, threadId, key, error) {
    if (!previous) return;
    // A deleted thread is no longer resumable. Restart an expired provider
    // cursor once, but preserve progress on transient errors.
    const err = /** @type {{ status?: number, code?: number, response?: { status?: number } }} */ (error);
    const status = Number(err.status ?? err.response?.status ?? err.code);
    if (status === 404) pending.delete(threadId);
    if (status === 400 || status === 410) {
        if (previous.restarted) pending.delete(threadId);
        else pending.set(threadId, { threadId, key, token: '', restarted: true });
    }
}

/**
 * @param {MailboxIdentity} identity
 * @param {MailboxConnectorConfig} connector
 * @param {{ emailFetch: EmailFetch, max: number, resume: boolean, threadId: string, previous?: ThreadPage }} opts
 */
async function readThreadSlice(identity, connector, { emailFetch, max, resume, threadId, previous }) {
    let truncated = false;
    /** @type {string | null} */
    let nextToken = null;
    const full = await emailFetch.listThreadMessages({
        provider: identity.provider,
        tokens: identity.tokens,
        onRefresh: identity.onRefresh,
        mailbox: identity.mailbox,
        threadId,
        includeBody: connector.includeBody !== false,
        ...(resume ? { max, pageToken: previous?.token || null,
            onNextPage: (/** @type {string} */ token) => { nextToken = token; } } : {}),
        onTruncated: () => { truncated = true; },
    });
    return { full, truncated, nextToken };
}

/**
 * @param {Map<string, ThreadPage>} pending
 * @param {string} threadId
 * @param {string} key
 * @param {string | null} nextToken
 * @param {ThreadPage | undefined} previous
 */
function rememberThreadCursor(pending, threadId, key, nextToken, previous) {
    if (nextToken && nextToken !== previous?.token) {
        pending.set(threadId, { threadId, key, token: nextToken, ...(previous?.restarted ? { restarted: true } : {}) });
    } else {
        pending.delete(threadId);
    }
}

/**
 * Thread mode: pull in the rest of each conversation the search touched, so an
 * unlabelled reply still lands on its ticket. Deduped by message id, and capped
 * (maxExpansions conversations, maxRows messages) so one enormous thread cannot
 * swallow a run. The search stays in provider order. Only the extra reads
 * advance, so new search hits still land immediately during a long sweep.
 *
 * `partialThreads` are the threads we KNOW we are holding only a slice of:
 * outside this pass, unreadable, or cut by the provider or maxRows. Their roll-up
 * columns (message_count, has_unread, first_response_secs) must not be
 * written: a count computed over a slice overwrites a correct 11 with a wrong
 * 3, on every run, for as long as the thread stays busy. Tracked as "known
 * partial" rather than "known complete" on purpose: a mailbox whose provider
 * exposes no thread id has nothing to expand, and then the search result IS
 * everything we can know.
 * @param {MailMessage[]} messages  the search result
 * @param {MailboxIdentity} identity
 * @param {MailboxConnectorConfig} connector
 * @param {{ emailFetch: EmailFetch, maxExpansions: number, maxRows: number, threadOffset?: number, threadPages?: ThreadPage[], resume?: boolean }} opts
 * @returns {Promise<{ messages: MailMessage[], partialThreads: Set<string>, nextThreadOffset: number, nextThreadPages: ThreadPage[] }>}
 */
async function expandThreads(messages, identity, connector, { emailFetch, maxExpansions, maxRows, threadOffset = 0, threadPages = [], resume = false }) {
    const seen = new Set(messages.map((m) => m.provider_message_id));
    const threadKeyByProviderId = threadKeysByProviderId(messages);
    const partialThreads = new Set(threadKeyByProviderId.values());
    if (messages.length > maxRows) {
        for (const m of messages.slice(maxRows)) if (m.thread_key) partialThreads.add(m.thread_key);
        return { messages: messages.slice(0, maxRows), partialThreads, nextThreadOffset: 0, nextThreadPages: [] };
    }
    const pending = new Map(threadPages.map(page => [page.threadId, page]));
    const threads = [...threadKeyByProviderId];
    const start = startThreadOffset(threadOffset, threads.length, resume);
    const next = await expandThreadPages(identity, connector, {
        messages, seen, threads, partialThreads, threadPages, pending,
        emailFetch, maxExpansions, maxRows, resume, start,
    });
    return {
        messages, partialThreads, nextThreadPages: [...pending.values()],
        nextThreadOffset: next < threads.length ? next : pending.size ? -1 : 0,
    };
}

/**
 * @typedef {{ messages: MailMessage[], seen: Set<string | undefined>, partialThreads: Set<string>,
 *   pending: Map<string, ThreadPage>, emailFetch: EmailFetch, maxRows: number, resume: boolean }} ThreadExpansion
 */

/**
 * @param {MailboxIdentity} identity
 * @param {MailboxConnectorConfig} connector
 * @param {ThreadExpansion} state
 * @param {{ threadId: string, key: string, previous?: ThreadPage }} page
 */
async function appendThreadPage(identity, connector, { messages, seen, partialThreads, pending, emailFetch, maxRows, resume },
    { threadId, key, previous }) {
    partialThreads.add(key);
    try {
        const { full, truncated, nextToken } = await readThreadSlice(identity, connector, {
            emailFetch, max: Math.min(maxRows - messages.length, 100), resume, threadId, previous,
        });
        if (resume) for (const message of full) message.thread_key = key;
        if (!appendReplies(messages, full, seen, maxRows)) return false;
        rememberThreadCursor(pending, threadId, key, nextToken, previous);
        // A continuation only holds its own slice even on the last page.
        if (!truncated && !previous) partialThreads.delete(key);
    } catch (error) {
        recoverThreadCursor(pending, previous, threadId, key, error);
    }
    return true;
}

/**
 * @param {MailboxIdentity} identity
 * @param {MailboxConnectorConfig} connector
 * @param {ThreadExpansion & { threads: Array<[string, string]>, threadPages: ThreadPage[], start: number, maxExpansions: number }} state
 */
async function expandThreadPages(identity, connector, state) {
    const { messages, threads, threadPages, start, maxExpansions, maxRows } = state;
    let next = start;
    let expansions = 0;
    while (expansions < maxExpansions && messages.length < maxRows) {
        const previous = threadPages[expansions];
        if (!previous && next >= threads.length) break;
        // A provider continuation can fix its page size. Reserve a full page
        // when resuming Graph so no messages are discarded past the write cap.
        if (previous && identity.provider === 'outlook' && maxRows - messages.length < 100) break;
        const [threadId, key] = previous ? [previous.threadId, previous.key] : threads[next++];
        if (!previous && threadPages.some(page => page.threadId === threadId)) continue;
        expansions++;
        if (await appendThreadPage(identity, connector, state, { threadId, key, previous })) continue;
        if (!previous && next > start + 1) next--;
        break;
    }
    return next;
}

/**
 * Attachment METADATA plus a PENDING descriptor — still no bytes here. The
 * sync stays cheap and stores nothing a stranger sent; the descriptor is
 * redeemed for real bytes the first time someone opens or parses the file
 * (mailboxAttachments.materializeAttachment). `_parentIndex` relates a child
 * row back to the message the sync engine just wrote. A message whose
 * attachments cannot be listed is skipped (best effort).
 * @param {MailMessage[]} messages
 * @param {MailboxIdentity} identity
 * @param {MailboxConnectorConfig} connector
 * @param {EmailFetch} emailFetch
 * @returns {Promise<AttachmentRow[]>}
 */
async function listAttachmentRows(messages, identity, connector, emailFetch) {
    /** @type {AttachmentRow[]} */
    const attachmentRows = [];
    for (let i = 0; i < messages.length; i++) {
        if (!messages[i].has_attachments) continue;
        try {
            const metas = await emailFetch.listAttachmentMeta({
                provider: identity.provider,
                tokens: identity.tokens,
                onRefresh: identity.onRefresh,
                mailbox: identity.mailbox,
                messageId: messages[i].provider_message_id,
            });
            for (const meta of metas) attachmentRows.push(attachmentRow(meta, messages[i], i, connector));
        } catch (err) { fallback('appStudio/mailboxConnector:runMailboxConnector', err); }
    }
    return attachmentRows;
}

/**
 * One attachment's row: its metadata, the keys that relate it to its message
 * and conversation, and the pending file descriptor.
 * @param {{ provider_attachment_id?: string, filename?: string, size?: number, mime_type?: string, is_inline?: boolean, content_id?: string | null, [k: string]: unknown }} meta
 * @param {MailMessage} message
 * @param {number} index  the message's position in the batch
 * @param {MailboxConnectorConfig} connector
 * @returns {AttachmentRow}
 */
function attachmentRow(meta, message, index, connector) {
    return {
        ...meta,
        // The upsert key — SYNTHESISED, because Gmail's attachment ids are
        // ephemeral tokens that rotate on every fetch: keyed on them the upsert
        // would never match, and every sync would insert the same attachments
        // again, each older generation holding an expired token. This key is
        // stable across runs; the live token rides inside the descriptor below,
        // refreshed on every sync so redemption always has a usable one.
        provider_attachment_id: `${message.provider_message_id}:${meta.filename || ''}:${meta.size ?? ''}`,
        provider_message_id: message.provider_message_id,
        // Always present, null when the provider gave none, so a table that has the
        // column never keeps a stale id.
        content_id: meta.content_id ?? null,
        // Denormalised on purpose: an app filters attachments by the
        // conversation it is showing, and walking the relation from a binding
        // filter is not expressible, so without it the filter matches nothing.
        thread_key: message.thread_key,
        // An OBJECT, not JSON text. Serialising a file column is the query
        // compiler's job (coerceValue): text here would be stringified AGAIN
        // on write, one parse would yield a string, and the attachment chain —
        // preview, materialize, AI read — would find "no descriptor".
        file: {
            kind: 'mailbox_attachment',
            connectorId: connector.id,
            messageId: message.provider_message_id,
            attachmentId: meta.provider_attachment_id,
            // Finds the attachment again once Outlook moved its message (outlookAttachment.mts).
            threadKey: message.thread_key,
            name: meta.filename,
            mime: meta.mime_type,
            size: meta.size,
            isInline: meta.is_inline,
            // What a cid: URL in the HTML body names; the message_thread
            // reading pane maps it onto this file.
            contentId: meta.content_id ?? null,
        },
        _parentIndex: index,
    };
}

/** @param {AttachmentRow} row */
function conversationFileKey(row) {
    const scope = row.thread_key || row.provider_message_id || '';
    return `${scope}|${row.filename || ''}|${row.size ?? ''}|${row.mime_type || ''}`;
}

/**
 * Drop the same file seen twice in one conversation. A provider's attachment
 * id is per (message, MIME part), so a customer who replies with their invoice
 * still quoted underneath produces a NEW id for the same bytes, and the desk
 * would show it once per message, each downloading separately on first open.
 * Identity here is what a person would use: same name, same size, same type,
 * same conversation. Deliberately not a hash: hashing would mean downloading
 * every attachment at sync time, which is the one thing this design exists to
 * avoid. The first row of each file is kept, in order.
 *
 * A per-message hook needs every inbound message's own files. Matching
 * metadata alone cannot rule out a revision. Within a message the provider
 * token distinguishes parts for this pull only. Keep the existing upsert key
 * for the first part, then number colliding parts in provider order so a
 * token refresh does not create new rows.
 * @param {AttachmentRow[]} attachmentRows
 * @param {MailMessage[]} [hookMessages] source messages for an inbound hook
 * @returns {AttachmentRow[]}
 */
function dedupeAttachmentRows(attachmentRows, hookMessages = []) {
    const deduped = [];
    const seenFiles = new Set();
    /** @type {Map<string, Set<string>>} */
    const parts = new Map();
    for (const row of attachmentRows) {
        const id = row.provider_attachment_id;
        if (id && hookMessages[row._parentIndex]?.direction === 'inbound') {
            const tokens = parts.get(id) || new Set();
            const token = row.file?.attachmentId || '';
            if (tokens.has(token)) continue;
            tokens.add(token);
            parts.set(id, tokens);
            deduped.push(tokens.size === 1 ? row : { ...row, provider_attachment_id: `${id}:part-${tokens.size}` });
            continue;
        }
        const key = conversationFileKey(row);
        if (seenFiles.has(key)) continue;
        seenFiles.add(key);
        deduped.push(row);
    }
    return deduped;
}

module.exports = { expandThreads, listAttachmentRows, dedupeAttachmentRows };

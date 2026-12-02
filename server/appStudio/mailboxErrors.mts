/**
 * A mail provider's refusal, as one plain sentence and a code the screen can act on.
 *
 * The raw error carries the provider's own JSON (request ids, inner errors), and none of it belongs
 * on screen. Each common failure becomes one sentence with a code; the provider's own code
 * (Graph's `error.code`, Gmail's reason) travels separately as `providerCode`, for the small
 * "technical details" line and the server log. Nothing of the mail and no address other than the
 * shared mailbox the person typed goes into a sentence or a log line.
 *
 *   connection_required          the sign-in expired or was withdrawn → reconnect in Settings → Connections
 *   mailbox_permission_missing   the connection lacks the mail permission → reconnect and allow it
 *   shared_mailbox_denied        no access to the shared mailbox (Full Access, Mail.Read.Shared)
 *   mailbox_not_found            no mailbox with that address
 *   folder_not_found             no folder or label with that name (mailFolders.mts names a few that exist)
 *   mailbox_throttled            the provider asks us to slow down; the next sync retries
 *   mailbox_query_invalid        Outlook refused the "Only mail matching" search
 *   connector_failed             anything else
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };
const { sharedMailboxDeniedText } = nodeRequire('../core/integrations/outlookMailbox.mts') as { sharedMailboxDeniedText: (address?: string) => string };

export type MailboxError = Error & {
    status: number; code: string; provider?: string; providerCode?: string | null; retryAfterMs?: number;
    folder?: string; folders?: string[];
};

type ProviderError = Error & {
    status?: unknown; code?: unknown; graphCode?: unknown; retryAfterMs?: number;
    response?: { status?: unknown; data?: { error?: { status?: unknown } } } | null;
    config?: unknown; errors?: Array<{ reason?: unknown }> | null;
};
type ConnectorRef = { provider?: string; mode?: string; address?: string; folder?: string; query?: string } | null | undefined;

/** Graph codes for "no such mailbox" (as opposed to "no such item"). */
const MAILBOX_MISSING = new Set(['ErrorInvalidUser', 'ErrorNonExistentMailbox', 'MailboxNotEnabledForRESTAPI', 'ResourceNotFound']);
/** Graph codes for a folder id it cannot use: a name sent as an id, or a folder that is gone. */
const FOLDER_MISSING = new Set(['ErrorInvalidIdMalformed', 'ErrorItemNotFound', 'ErrorFolderNotFound']);
const AUTH_EXPIRED = new Set(['InvalidAuthenticationToken', 'TokenExpired', 'invalid_grant']);
const THROTTLED = new Set(['ApplicationThrottled', 'TooManyRequests', 'rateLimitExceeded', 'userRateLimitExceeded']);

function mailboxError(status: number, message: string, code: string, extra: Partial<MailboxError> = {}): MailboxError {
    return Object.assign(new Error(message), { status, code }, extra) as MailboxError;
}

/** Is this one of our own structured errors (not a provider's)? */
function isOwn(err: ProviderError): boolean {
    return Number.isInteger(err.status) && typeof err.code === 'string' && err.code !== ''
        && !('graphCode' in err) && !err.response && !err.config;
}

function statusOf(err: ProviderError): number {
    const raw = err.status ?? err.response?.status ?? (typeof err.code === 'number' ? err.code : undefined);
    return Number(raw) || 0;
}

/** The provider's own code: Graph's error.code, Gmail's reason, else the HTTP status. */
export function providerCodeOf(err: ProviderError | null | undefined): string | null {
    if (!err) return null;
    if (typeof err.graphCode === 'string' && err.graphCode) return err.graphCode.slice(0, 80);
    const reason = Array.isArray(err.errors) ? err.errors[0]?.reason : undefined;
    if (typeof reason === 'string' && reason) return reason.slice(0, 80);
    const gstatus = err.response?.data?.error?.status;
    if (typeof gstatus === 'string' && gstatus) return gstatus.slice(0, 80);
    const status = statusOf(err);
    return status ? `HTTP ${status}` : null;
}

/** The reason Graph gave for a refused search (its error.message), short enough to show. */
function graphReason(err: ProviderError): string {
    const raw = String(err?.message || '');
    const marker = '"message":"';
    const at = raw.indexOf(marker);
    if (at >= 0) {
        const reason = raw.slice(at + marker.length).split('"')[0].trim();
        if (reason) return reason.slice(0, 200);
    }
    return 'check the "Only mail matching" text.';
}

export function folderNotFoundText(folder: string): string {
    return `There is no folder called "${folder}" in this mailbox.`;
}

const expired = (err: ProviderError, code: string | null): boolean => {
    const text = String(err.message || '').toLowerCase();
    return statusOf(err) === 401 || AUTH_EXPIRED.has(String(code)) || text.includes('invalid_grant')
        || text.includes('reconnect the mailbox') || (text.includes('no valid') && text.includes('tokens'));
};

/** The access failures: an expired sign-in, a missing permission, a shared mailbox out of reach. */
function accessFailure(err: ProviderError, connector: ConnectorRef, code: string | null): MailboxError | null {
    const status = statusOf(err);
    if (expired(err, code)) {
        return mailboxError(409, 'The sign-in to this mail account has expired. Reconnect it in Settings → Connections.', 'connection_required', {
            provider: connector?.provider === 'gmail' ? 'gmail' : 'outlook',
        });
    }
    if (status !== 403) return null;
    if (connector?.mode === 'shared' && connector.provider !== 'gmail') {
        return mailboxError(403, sharedMailboxDeniedText(connector.address), 'shared_mailbox_denied');
    }
    return mailboxError(403, 'Bee Flow may not read this mailbox yet. Reconnect the account in Settings → Connections and allow access to mail.', 'mailbox_permission_missing');
}

/** No mailbox at that address (as opposed to no item in it). */
function mailboxMissing(err: ProviderError, connector: ConnectorRef, code: string | null): MailboxError | null {
    const shared = connector?.mode === 'shared';
    const missing = MAILBOX_MISSING.has(String(code)) || (statusOf(err) === 404 && shared && !FOLDER_MISSING.has(String(code)));
    if (!missing) return null;
    const who = shared && connector?.address ? connector.address : 'this address';
    return mailboxError(404, `No mailbox was found for ${who}, or you have no access to it. Check the address.`, 'mailbox_not_found');
}

/** No folder or label of that name: Graph refused the id, or Gmail the label. */
function folderMissing(err: ProviderError, connector: ConnectorRef, code: string | null): MailboxError | null {
    const invalidLabel = connector?.provider === 'gmail' && statusOf(err) === 400 && String(err.message || '').toLowerCase().includes('invalid label');
    if (!FOLDER_MISSING.has(String(code)) && !invalidLabel) return null;
    const folder = String(connector?.folder || 'inbox');
    return mailboxError(404, folderNotFoundText(folder), 'folder_not_found', { folder, folders: [] });
}

/** The provider is busy, or refused the "Only mail matching" search. */
function requestFailure(err: ProviderError, connector: ConnectorRef, code: string | null): MailboxError | null {
    const status = statusOf(err);
    if (status === 429 || THROTTLED.has(String(code))) {
        const e = mailboxError(429, 'The mail provider is busy and asked us to slow down. The next sync tries again.', 'mailbox_throttled');
        if (err.retryAfterMs) e.retryAfterMs = err.retryAfterMs;
        return e;
    }
    if (status === 400 && connector?.provider === 'outlook' && connector?.query) {
        return mailboxError(422, `Outlook did not accept the search: ${graphReason(err)}`, 'mailbox_query_invalid');
    }
    return null;
}

/**
 * Turn a provider failure into something the client can act on. Our own structured errors (an
 * identity refusal, a folder that does not exist) pass through untouched.
 */
export function classifyMailboxError(error: unknown, connector: ConnectorRef): MailboxError {
    const err = (error || new Error('unknown')) as ProviderError;
    if (isOwn(err)) return err as MailboxError;
    const code = providerCodeOf(err);
    log.warn(`[MailboxConnector] ${connector?.provider || 'mail'} refused a read: ${statusOf(err) || 'no status'} ${code || ''}`.trim());
    const known = accessFailure(err, connector, code) || mailboxMissing(err, connector, code)
        || folderMissing(err, connector, code) || requestFailure(err, connector, code);
    if (known) return Object.assign(known, { providerCode: code });
    return mailboxError(502, 'The mailbox could not be read just now. Try again in a few minutes; if it keeps failing, check the mailbox settings.', 'connector_failed', { providerCode: code });
}

/**
 * The JSON body of a failed connector or mailbox call. The folder names of the mailbox go only to
 * its owner; anyone else gets the sentence without them.
 */
export function connectorErrorBody(error: unknown, { owner }: { owner: boolean }): Record<string, unknown> {
    const e = (error || {}) as Partial<MailboxError>;
    const notFound = e.code === 'folder_not_found' && typeof e.folder === 'string';
    return {
        error: notFound && !owner ? folderNotFoundText(String(e.folder)) : e.message,
        ...(e.code ? { code: e.code } : {}),
        ...(typeof e.provider === 'string' && e.provider ? { provider: e.provider } : {}),
        ...(typeof e.providerCode === 'string' && e.providerCode ? { providerCode: e.providerCode } : {}),
        ...(notFound ? { folder: e.folder } : {}),
        ...(notFound && owner && Array.isArray(e.folders) ? { folders: e.folders } : {}),
    };
}

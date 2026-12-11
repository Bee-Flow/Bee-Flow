/**
 * What an Outlook DRAFT needs from the connection, and what a refused one says.
 *
 * A draft is a write to the mailbox: Mail.ReadWrite, or Mail.ReadWrite.Shared for a shared mailbox. The Microsoft
 * login grants neither (Mail.Read and Mail.Send only); Settings -> Connections asks for both. Used by
 * outlook_create_draft and the reply draft of outlook_reply_in_thread (./outlookDraftReply.js), the approval card's
 * "Save as draft" (./outlookSend.js, routes/integrations/outlook.js) and the session pick (./outlookSession.js).
 *
 * The scope is read where the connection keeps it: on the session, or for an automation session on its Microsoft
 * credential (outlookMailbox.grantedScopeOf). The rule itself is the draft service's (services/email/draft.mts).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Mailbox = import('../core/integrations/outlookMailbox.mts').Mailbox;
type ScopedSession = Parameters<typeof import('../core/integrations/outlookMailbox.mts').grantedScopeOf>[0];
type DraftService = Pick<typeof import('../services/email/draft.mts'), 'draftScopeGranted' | 'assertDraftScope' | 'explainDraftRefusal'>;
type HttpErrorCtor = new (status: number, code: string, message: string) => Error & { status: number; code: string };

const { grantedScopeOf, hasSharedMailboxScopes } = nodeRequire('../core/integrations/outlookMailbox.mts') as typeof import('../core/integrations/outlookMailbox.mts');
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: HttpErrorCtor };
const { featureModule } = nodeRequire('../core/featureModules') as { featureModule: (name: 'services/email/draft') => DraftService };

/** The reconnect hint for a connection without write access to the mailbox. */
export const RECONNECT_TEXT = 'Saving a draft needs Microsoft 365 mail write access (Mail.ReadWrite, or Mail.ReadWrite.Shared for a shared mailbox). Reconnect Microsoft 365 in Settings -> Connections and approve the mail write access; your Microsoft administrator may have to approve that permission first.';

const draftMailboxOf = (mailbox: Mailbox) => ({ mode: mailbox.shared ? 'shared' : 'own' });

/**
 * Does a granted scope allow a draft in this mailbox? The `scopeSatisfies` of resolveMicrosoftSession: a login
 * session without Mail.ReadWrite gives way to a Settings -> Connections credential that has it. A shared mailbox
 * also needs the shared read/send scopes the other Outlook tools check.
 */
export function draftScopeSatisfies(mailbox: Mailbox): (scope: string | null | undefined) => boolean {
    const { draftScopeGranted } = featureModule('services/email/draft');
    return (scope) => draftScopeGranted('outlook', scope, draftMailboxOf(mailbox)) === true
        && (!mailbox.shared || hasSharedMailboxScopes(scope));
}

/**
 * A refused draft in words the person can act on: no write permission -> reconnect (HttpError 403
 * draft_scope_missing); a shared mailbox that refuses a connection which has the permission -> Full Access is
 * missing and reconnecting does not help (the draft service's shared_mailbox_denied, unchanged).
 */
function draftRefusalError(err: unknown): unknown {
    if ((err as { code?: unknown } | null)?.code === 'draft_scope_missing') return new HttpError(403, 'draft_scope_missing', RECONNECT_TEXT);
    return err;
}

/**
 * The same refusal for a tool result: a plain error, so executeOutlookTool's shared-mailbox mapping (which rewrites
 * every 403 on a shared mailbox) does not turn it back into a generic text.
 */
export function draftToolError(err: unknown): unknown {
    const mapped = draftRefusalError(err);
    const code = (mapped as { code?: unknown } | null)?.code;
    return code === 'draft_scope_missing' || code === 'shared_mailbox_denied' ? new Error((mapped as Error).message) : mapped;
}

/** Refuse a draft up front when the connection is KNOWN to lack the write scope (unknown passes: Graph answers). */
export function assertOutlookDraftScope(session: ScopedSession, mailbox: Mailbox): void {
    const { assertDraftScope } = featureModule('services/email/draft');
    try {
        assertDraftScope('outlook', grantedScopeOf(session), draftMailboxOf(mailbox));
    } catch (err) {
        throw draftRefusalError(err);
    }
}

/** A Graph refusal of a draft write (POST /messages, createReply), explained. */
export function explainDraftError(err: unknown, session: ScopedSession, mailbox: Mailbox): unknown {
    const { explainDraftRefusal } = featureModule('services/email/draft');
    return draftRefusalError(explainDraftRefusal(err, 'outlook', grantedScopeOf(session), draftMailboxOf(mailbox)));
}

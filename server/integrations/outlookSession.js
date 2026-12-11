// @typecheck strict
/**
 * The Microsoft session an Outlook tool call runs on, from the dispatcher's
 * context. Split out of toolFamilies.js.
 *
 * A Google (or Nextcloud) session may carry Outlook tools when the user
 * connected Microsoft 365 separately: Graph then gets a Microsoft-only shim,
 * never the caller's foreign token (auth/microsoftSessionHydration.js).
 *
 * A SHARED mailbox (`mailbox` in the arguments) opens with the credential of
 * whoever holds it, so it is only ever opened with the asker's OWN connection:
 * never through a lent connection, and never as an acting identity (the asker
 * is not the integration user then, e.g. the Support inbox's operator).
 * Lending a connection lends that person's own mailbox, not every shared
 * mailbox they can reach. A Microsoft login session without the .Shared
 * scopes gives way to the vault credential when that one has them.
 *
 * A draft (outlook_create_draft, and the reply draft outlook_reply_in_thread
 * may keep) is a WRITE to the mailbox: Mail.ReadWrite, Mail.ReadWrite.Shared
 * for a shared one. The Microsoft login asks for neither; only Settings ->
 * Connections does. So for those tools a login session without the write
 * scope gives way to a vault credential that has it, for the mailbox the tool
 * will actually write in (the triggering mail's mailbox in a mail-started run).
 */

const { parseMailbox, SHARED_MAILBOX_NOT_LENDABLE_TEXT } = require('../core/integrations/outlookMailbox.mts');
const { HttpError } = require('../core/http/errors');
const { isDraftReplyTool, mailboxOf } = require('./outlookDraftReply');
const { draftScopeSatisfies } = require('./outlookDraftScope.mts');

/**
 * @param {Record<string, unknown> | null | undefined} toolArgs
 * @param {{ session?: unknown, userId?: string | null, askerUserId?: string | null, lentConnection?: unknown,
 *   mailTrigger?: import('./mailReplyGuard').MailTriggerContext | null }} context
 * @param {string} [toolName] - the Outlook tool being called; a draft tool asks for a session with write access
 * @returns {Promise<import('./outlookTools').OutlookSession>} the session to hand to executeOutlookTool
 */
async function outlookSessionFor(toolArgs, context, toolName) {
    const { session, userId } = context;
    // Only the model's own `mailbox` argument is subject to the lending rule; a trigger mailbox is the server's.
    const needsSharedMailbox = parseMailbox(toolArgs?.mailbox).shared;
    if (needsSharedMailbox && (context.lentConnection || (context.askerUserId && context.askerUserId !== userId))) {
        throw new HttpError(403, 'shared_mailbox_not_lendable', SHARED_MAILBOX_NOT_LENDABLE_TEXT);
    }
    const { resolveMicrosoftSession } = require('../auth/microsoftSessionHydration');
    /** @type {{ needsSharedMailbox: boolean, scopeSatisfies?: (scope: string | null | undefined) => boolean }} */
    const opts = { needsSharedMailbox };
    if (toolName && isDraftReplyTool(toolName)) {
        const raw = /** @type {Record<string, any> | undefined} */ (toolArgs || undefined);
        const mailbox = parseMailbox(mailboxOf(toolName, raw, { mailTrigger: context.mailTrigger || null }));
        opts.needsSharedMailbox = mailbox.shared;
        opts.scopeSatisfies = draftScopeSatisfies(mailbox);
    }
    return (await resolveMicrosoftSession(session, userId || null, opts)) || session;
}

module.exports = { outlookSessionFor };

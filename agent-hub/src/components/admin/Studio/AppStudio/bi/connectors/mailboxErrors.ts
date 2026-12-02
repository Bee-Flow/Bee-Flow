/**
 * A mailbox failure as one plain sentence, in the person's language. The server answers a code
 * (server/appStudio/mailboxErrors.mts, mailboxVerify.mts) and keeps the provider's own code apart
 * (`providerCode`), which the screen shows only under "Technical details". A provider's raw JSON
 * is never shown.
 */
import type { TranslateFn } from '@/hooks/useTranslation';

/** The failure fields a mailbox route answers (an error body, or a "Check access" answer). */
export interface MailboxFailure {
    error?: string;
    code?: string;
    reason?: string | null;
    hint?: string | null;
    provider?: string;
    providerCode?: string;
    folder?: string;
    folders?: string[];
}

/** The sentence for "no such folder", with the folders that do exist. */
function folderText(body: MailboxFailure, t: TranslateFn): string {
    const missing = t('studio_mail_import.err_folder_not_found', 'There is no folder called “{folder}” in this mailbox.', { folder: body.folder || '' });
    const known = Array.isArray(body.folders) ? body.folders.filter(Boolean) : [];
    return known.length
        ? `${missing} ${t('studio_mail_import.err_folders_there', 'Folders there: {folders}.', { folders: known.join(', ') })}`
        : missing;
}

/** Each code's key and English sentence (the folder one is built by folderText). */
const SENTENCES: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    mailbox_not_found: ['studio_mail_import.err_mailbox_not_found', 'No mailbox was found at that address, or you have no access to it. Check the address.'],
    shared_mailbox_denied: ['studio_mail_import.err_shared_denied', 'You have no access to this shared mailbox yet. Your Microsoft administrator must give you Full Access, and the connection needs the shared-mailbox permission: reconnect Microsoft in Settings → Connections.'],
    mailbox_permission_missing: ['studio_mail_import.err_permission_missing', 'Bee Flow may not read this mailbox yet. Reconnect the account in Settings → Connections and allow access to mail.'],
    mailbox_throttled: ['studio_mail_import.err_throttled', 'The mail provider is busy right now. Wait a minute and try again.'],
    mailbox_query_invalid: ['studio_mail_import.err_query_invalid', 'Outlook did not accept the “Only mail matching” search. Check it and try again.'],
    connector_failed: ['studio_mail_import.err_failed', 'The mailbox could not be read just now. Try again in a few minutes; if it keeps failing, check the mailbox settings.'],
    alias_not_found: ['studio_mail_import.err_alias_not_found', 'This address is not a “send mail as” address of your Gmail account. Gmail cannot open another mailbox, so the address must be delivered to yours and added as an alias.'],
    alias_not_verified: ['studio_mail_import.err_alias_not_verified', 'This “send mail as” address is not confirmed yet. Confirm it in the Gmail settings first.'],
    probe_failed: ['studio_mail_import.err_probe_failed', 'That mailbox could not be reached. Check the address and try again.'],
    no_address: ['studio_mail_import.err_no_address', 'A shared mailbox needs an address.'],
});

/** The sentence for a code, or null when the code is not a mailbox one. */
export function mailboxFailureText(body: MailboxFailure | null | undefined, t: TranslateFn): string | null {
    const code = body?.code || body?.reason || '';
    if (code === 'folder_not_found') return folderText(body as MailboxFailure, t);
    const known = Object.hasOwn(SENTENCES, code) ? SENTENCES[code] : null;
    // The keys are listed literally above, so the i18n guard sees every one of them.
    return known ? t(known[0], known[1]) : null;
}

/** The provider's own code, for "Technical details"; null when there is none. */
export function technicalCode(body: MailboxFailure | null | undefined): string | null {
    const code = body?.providerCode;
    return typeof code === 'string' && code ? code : null;
}

/** Does this text look like a provider's raw answer (JSON) rather than a sentence? */
export function looksRaw(text: string | null | undefined): boolean {
    const s = String(text || '');
    return s.includes('{"') || s.includes('":{') || s.includes('innererror');
}

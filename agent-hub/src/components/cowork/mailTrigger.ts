/**
 * Pure helpers for the "When a new email arrives" trigger of a Cowork item.
 *
 * The trigger rides on the same row as a schedule (`triggerKind: 'app_event'`), so
 * the composer, the agent editor and the list all need the same three answers: what
 * a fresh trigger looks like, whether it can be saved, and how to print it.
 */
import { isMailboxAddress, isOwnMailbox } from '@/components/automation/Builder/flow/settings/outlookMailbox/outlookMailbox';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { CoworkRequestError } from '@/api/coworkApi';
import { errorMessage } from '@/utils/caughtError';
import type { CoworkPayload, CoworkTriggerPayload, MailProvider, MailTrigger, MailTriggerFilter } from '@/api/cowork.types';

export const MAIL_PROVIDERS: readonly MailProvider[] = ['gmail', 'msgraph'];

export function defaultMailTrigger(provider: MailProvider = 'gmail'): MailTrigger {
    return { provider, event: 'mail.new', filter: {} };
}

/** Drop empty strings and keys that do not belong to the provider, so the server only sees what was meant. */
function cleanMailFilter(provider: MailProvider, filter: MailTriggerFilter | undefined): MailTriggerFilter {
    const f = filter || {};
    const out: MailTriggerFilter = {};
    if (f.from?.trim()) out.from = f.from.trim();
    if (f.subjectContains?.trim()) out.subjectContains = f.subjectContains.trim();
    if (provider === 'gmail') {
        const labels = (f.labelIds || []).map(l => l.trim()).filter(Boolean);
        if (labels.length > 0) out.labelIds = labels;
    }
    return provider === 'msgraph' ? { ...out, ...outlookOnly(f) } : out;
}

/** The Outlook keys: a shared mailbox, and one selection at most (a category, else a folder). */
function outlookOnly(f: MailTriggerFilter): MailTriggerFilter {
    const out: MailTriggerFilter = {};
    if (f.mailbox && !isOwnMailbox(f.mailbox)) out.mailbox = f.mailbox.trim();
    if (f.category?.trim()) out.category = f.category.trim();
    else if (f.folder?.trim()) out.folder = f.folder.trim();
    return out;
}

/** Which Outlook mails start the item: every new one, a mail given a category, or a mail moved into a folder. */
export type MailSelectionKind = 'all' | 'category' | 'folder';

export function mailSelectionKind(filter: MailTriggerFilter | undefined): MailSelectionKind {
    if (filter?.category !== undefined) return 'category';
    if (filter?.folder !== undefined) return 'folder';
    return 'all';
}

export function normaliseMailTrigger(trigger: MailTrigger): MailTrigger {
    return { provider: trigger.provider, event: 'mail.new', filter: cleanMailFilter(trigger.provider, trigger.filter) };
}

/** A shared Outlook mailbox needs a real address; everything else is optional. */
export function isMailTriggerReady(trigger: MailTrigger | null | undefined): boolean {
    if (!trigger) return false;
    const mailbox = trigger.filter?.mailbox;
    // Choosing "Shared" keeps an empty string until an address is entered. Only "My mailbox" removes the field.
    if (trigger.provider === 'msgraph' && mailbox != null && mailbox.toLowerCase() !== 'me' && !isMailboxAddress(mailbox)) return false;
    // A chosen selection needs its name.
    const kind = trigger.provider === 'msgraph' ? mailSelectionKind(trigger.filter) : 'all';
    if (kind === 'category') return !!trigger.filter?.category?.trim();
    if (kind === 'folder') return !!trigger.filter?.folder?.trim();
    return true;
}

export function mailProviderLabel(provider: string, t: TranslateFn): string {
    return provider === 'msgraph' ? t('cowork.mail_trigger.provider_outlook', 'Outlook') : t('cowork.mail_trigger.provider_gmail', 'Gmail');
}

/**
 * The hint under "When a new email arrives…": the one connected mail app by name, or plain "your mail" when there
 * are several or none known, so it never names an app this person does not have.
 */
export function mailOptionHint(connected: readonly string[], t: TranslateFn): string {
    if (connected.length === 1) return t('cowork.mail_trigger.option_hint_one', '{app}, handled by the agent', { app: mailProviderLabel(connected[0], t) });
    return t('cowork.mail_trigger.option_hint_any', 'Your mail, handled by the agent');
}

/** "On new email · Gmail" (and the shared mailbox, when there is one). */
export function describeMailTrigger(trigger: MailTrigger, t: TranslateFn): string {
    const base = t('cowork.mail_trigger.summary', 'On new email · {provider}', { provider: mailProviderLabel(trigger.provider, t) });
    const mailbox = trigger.filter?.mailbox;
    const parts = [base];
    if (trigger.provider === 'msgraph' && mailbox && !isOwnMailbox(mailbox)) parts.push(mailbox);
    if (trigger.provider === 'msgraph' && trigger.filter?.category) parts.push(t('cowork.mail_selection.summary_category', 'category "{name}"', { name: trigger.filter.category }));
    else if (trigger.provider === 'msgraph' && trigger.filter?.folder) parts.push(t('cowork.mail_selection.summary_folder', 'folder "{name}"', { name: trigger.filter.folder }));
    return parts.join(' · ');
}

export function isMailTriggerItem(item: { triggerKind?: string | null; trigger?: MailTrigger | null }): item is { triggerKind: 'app_event'; trigger: MailTrigger } {
    return item.triggerKind === 'app_event' && !!item.trigger;
}

/** The line under the composer after a create: run now, watching for mail, or just scheduled. */
export function createdFlash(payload: CoworkPayload | CoworkTriggerPayload, t: TranslateFn): string {
    if ('startNow' in payload && payload.startNow) return 'Off it goes — the result lands in your notifications.';
    return 'triggerKind' in payload && payload.triggerKind === 'app_event' ? t('cowork.flash.watching_mail', 'Watching for new email.') : 'Scheduled.';
}

/** What a refused save says; a mail account that is not connected gets its own sentence. */
export function saveErrorMessage(err: unknown, t: TranslateFn): string | undefined {
    return (err as CoworkRequestError)?.code === 'mail_not_connected'
        ? t('cowork.mail_trigger.error_not_connected', 'That mail account is not connected. Connect it in Settings → Connections and try again.')
        : errorMessage(err);
}

import { useState } from 'react';
import { Check, Mail } from 'lucide-react';
import { useHelpContact } from '@/api/queries/helpContact';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { logger } from '@/utils/logger';

export type UnavailableSystem = 'microsoft' | 'google' | 'nextcloud';

interface UnavailableConnectionsProps {
    /** The main systems this member cannot connect. */
    systems: UnavailableSystem[];
}

const ORDER: UnavailableSystem[] = ['microsoft', 'google', 'nextcloud'];

/** Does the contact the organisation named look like an e-mail address? */
function emailOf(contact: string | null): string | null {
    const found = (contact ?? '').split(/[\s,;<>()]+/).find((part) => part.includes('@') && part.indexOf('@') > 0 && part.includes('.', part.indexOf('@')));
    return found ?? null;
}

/**
 * The main systems the organisation has not switched on for this member: one
 * named row each (Outlook, Gmail ...) saying what it would do, who can switch
 * it on, and an "Ask my administrator" action. With an e-mail address for the
 * contact the action opens a ready message; otherwise it copies the message.
 */
export default function UnavailableConnections({ systems }: UnavailableConnectionsProps) {
    const { t } = useTranslation();
    const contact = useHelpContact().data?.contact ?? null;
    const [asked, setAsked] = useState<UnavailableSystem | null>(null);
    if (systems.length === 0) return null;
    const names: Record<UnavailableSystem, string> = {
        microsoft: t('member_settings.unavailable_microsoft', 'Outlook, Teams and Microsoft 365'),
        google: t('member_settings.unavailable_google', 'Gmail and Google Workspace'),
        nextcloud: t('member_settings.unavailable_nextcloud', 'Nextcloud'),
    };
    const does: Record<UnavailableSystem, string> = {
        microsoft: t('member_settings.unavailable_microsoft_does', 'Lets Bee read your calendar and mail and join your Teams meetings.'),
        google: t('member_settings.unavailable_google_does', 'Lets Bee read your Gmail and calendar and your Drive files.'),
        nextcloud: t('member_settings.unavailable_nextcloud_does', 'Lets Bee read the files you choose from Nextcloud.'),
    };
    const address = emailOf(contact);
    const ask = async (system: UnavailableSystem) => {
        const subject = t('member_settings.unavailable_mail_subject', 'Please switch on {system} for me', { system: names[system] });
        const body = t('member_settings.unavailable_mail_body', 'Hello, could you switch on {system} for me in Bee Flow, under Settings, Connections? Thank you.', { system: names[system] });
        if (address) {
            window.location.assign(`mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
        } else {
            try { await navigator.clipboard.writeText(`${subject}\n\n${body}`); } catch (err) { logger.debug('clipboard unavailable; the note still says who to ask', err); }
        }
        setAsked(system);
    };
    return (
        <section className="space-y-2" data-testid="connections-unavailable">
            <h3 className="m-0 text-sm font-medium text-[var(--ui-text)]">{t('member_settings.unavailable_title', 'Not available to you yet')}</h3>
            <p className="m-0 text-[13px] text-[var(--ui-text-muted)]">
                {contact
                    ? t('member_settings.unavailable_who_contact', 'Only {contact} can switch these on for you.', { contact })
                    : t('member_settings.unavailable_who_admin', 'Your organisation\'s administrator can switch these on for you.')}
            </p>
            <ul className="m-0 list-none space-y-2 p-0">
                {ORDER.filter((id) => systems.includes(id)).map((id) => (
                    <li key={id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ui-border)] px-4 py-3" data-testid={`connection-unavailable-${id}`}>
                        <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--ui-text)]">{names[id]}</div>
                            <div className="text-[13px] text-[var(--ui-text-muted)]">{does[id]}</div>
                            {asked === id && (
                                <div role="status" className="mt-1 flex items-center gap-1 text-[13px] text-[var(--ui-text-muted)]">
                                    <Check aria-hidden="true" className="size-3.5" />
                                    {address
                                        ? t('member_settings.unavailable_asked_mail', 'Your e-mail program has a message ready.')
                                        : t('member_settings.unavailable_asked_copied', 'The request is copied. Send it to your administrator.')}
                                </div>
                            )}
                        </div>
                        <Button variant="secondary" size="sm" icon={Mail} onClick={() => { void ask(id); }} data-testid={`connection-ask-${id}`}>
                            {t('member_settings.unavailable_ask', 'Ask my administrator')}
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

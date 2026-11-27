import { useHelpContact } from '@/api/queries/helpContact';
import { useTranslation } from '@/hooks/useTranslation';

interface UnavailableConnectionsProps {
    /** The systems this member cannot connect, by name ("Microsoft 365"). */
    systems: string[];
}

/**
 * The main systems the organisation has not switched on for this member, in
 * one line, with who can switch them on: the organisation's named help
 * contact, or its administrator when none is named.
 */
export default function UnavailableConnections({ systems }: UnavailableConnectionsProps) {
    const { t } = useTranslation();
    const contact = useHelpContact().data?.contact ?? null;
    if (systems.length === 0) return null;
    const list = systems.join(', ');
    return (
        <section className="rounded-xl bg-[var(--bg-secondary)] px-4 py-3" data-testid="connections-unavailable">
            <h3 className="m-0 text-sm font-medium text-[var(--text-primary)]">{t('member_settings.unavailable_title', 'Not available to you yet')}</h3>
            <p className="m-0 mt-0.5 text-[13px] text-[var(--text-muted)]">
                {contact
                    ? t('member_settings.unavailable_contact', '{systems}. Ask {contact} to switch this on for you.', { systems: list, contact })
                    : t('member_settings.unavailable_admin', '{systems}. Your organisation\'s administrator can switch this on for you.', { systems: list })}
            </p>
        </section>
    );
}

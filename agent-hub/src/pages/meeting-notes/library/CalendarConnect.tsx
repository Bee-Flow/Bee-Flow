import { CalendarPlus } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import type { CalendarConnectInfo } from '@/api/queries/meetingNotesConnections';

/**
 * Upcoming without a connected calendar (redesign 5.6): one way forward.
 * Connect your calendar (Microsoft or Google, whichever the installation has;
 * both buttons when it has both), or, when this installation has no app to connect with, a sentence
 * naming the administrator to ask. An organisation that imports the member's
 * Teams meetings itself says so instead.
 */
interface CalendarConnectProps {
    info: CalendarConnectInfo | null;
    busy?: boolean;
    onConnect: (provider: 'microsoft' | 'google') => void;
}

export default function CalendarConnect({ info, busy = false, onConnect }: CalendarConnectProps) {
    const { t } = useTranslation();
    if (info?.orgImport) {
        return <Banner message={t('meetings_page.org_imports', 'Your organisation turns your Teams meetings into notes for you. They appear under Past when the notes are ready.')} />;
    }
    if (info?.microsoft && info.google) {
        // Both apps on this installation: the member's calendar may be either, so both are one click.
        return (
            <Banner
                message={t('meetings_reach.connect_either', 'Get notes of your Teams or Google Meet meetings automatically.')}
                action={(
                    <span className="flex flex-wrap gap-2">
                        <Button size="sm" variant="primary" icon={CalendarPlus} busy={busy} onClick={() => onConnect('microsoft')}>{t('meetings_reach.connect_microsoft', 'Connect Microsoft calendar')}</Button>
                        <Button size="sm" icon={CalendarPlus} busy={busy} onClick={() => onConnect('google')}>{t('meetings_reach.connect_google', 'Connect Google calendar')}</Button>
                    </span>
                )}
            />
        );
    }
    if (info && (info.microsoft || info.google)) {
        const provider = info.microsoft ? 'microsoft' : 'google';
        return (
            <Banner
                message={provider === 'microsoft'
                    ? t('meetings_page.connect_teams', 'Get notes of your Teams meetings automatically.')
                    : t('meetings_page.connect_google', 'Get notes of your Google Meet meetings automatically.')}
                action={<Button size="sm" variant="primary" icon={CalendarPlus} busy={busy} onClick={() => onConnect(provider)}>{t('meetings_page.connect_calendar', 'Connect calendar')}</Button>}
            />
        );
    }
    return (
        <p className={cx('m-0 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-4 py-3 text-[var(--ui-text)]', TEXT_MD)} data-testid="upcoming-ask-admin">
            {info?.adminName
                ? t('meetings_page.ask_admin_named', 'To see your coming meetings here and get notes of them automatically, ask {name} (your administrator) to connect your organisation’s calendar.', { name: info.adminName })
                : t('meetings_page.ask_admin', 'To see your coming meetings here and get notes of them automatically, ask your administrator to connect your organisation’s calendar.')}
        </p>
    );
}

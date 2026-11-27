import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { openGoogleConsentPopup, openMicrosoftConsentPopup } from '@/api/oauthPopupLaunchers';
import { useCalendarConnectQuery, type CalendarConnectInfo } from '@/api/queries/meetingNotesConnections';
import useTranslation from '@/hooks/useTranslation';
import { logger } from '@/utils/logger';
import useMeetingSources from '../hooks/useMeetingSources';
import UpcomingMeetings from './UpcomingMeetings';

/**
 * The Upcoming tab (redesign 5.6). With a calendar connected: the coming
 * meetings, each with its "Make notes" switch. Without one: no explanation of
 * what would show up here, but the one thing to do about it: connect your
 * calendar, or (when this installation has no app to connect with) a sentence
 * naming the administrator to ask.
 */
export default function UpcomingPanel({ onOpenNote }: { onOpenNote: (id: string) => void }) {
    const sources = useMeetingSources();
    const connected = sources.talk || sources.gmeet || sources.teams;
    const connect = useCalendarConnectQuery(!sources.loading && !connected);

    if (sources.loading || (!connected && connect.loading)) return <Loading />;
    if (!connected) return <CalendarConnect info={connect.info} />;
    return <UpcomingMeetings onOpenNote={onOpenNote} talkConnected={sources.talk} />;
}

function Loading() {
    const { t } = useTranslation();
    return (
        <div className="flex justify-center py-12" role="status" aria-label={t('meetings_page.loading_upcoming', 'Loading your calendar…')}>
            <Loader2 className="size-5 animate-spin text-[var(--ui-text-subtle)]" aria-hidden="true" />
        </div>
    );
}

/** One way forward when no calendar feeds Meetings: connect one, or whom to ask. */
function CalendarConnect({ info }: { info: CalendarConnectInfo | null }) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [busy, setBusy] = useState(false);

    if (info?.orgImport) {
        return <Banner message={t('meetings_page.org_imports', 'Your organisation turns your Teams meetings into notes for you. They appear under Past when the notes are ready.')} />;
    }
    if (info && (info.microsoft || info.google)) {
        const connect = async () => {
            setBusy(true);
            try {
                await (info.microsoft ? openMicrosoftConsentPopup() : openGoogleConsentPopup());
                await qc.invalidateQueries({ queryKey: ['meetingNotes'] });
            } catch (err) {
                logger.debug('calendar consent closed or blocked; the banner stays so the member can try again', err);
            } finally {
                setBusy(false);
            }
        };
        return (
            <Banner
                message={info.microsoft
                    ? t('meetings_page.connect_teams', 'Get notes of your Teams meetings automatically.')
                    : t('meetings_page.connect_google', 'Get notes of your Google Meet meetings automatically.')}
                action={<Button size="sm" variant="primary" icon={CalendarPlus} busy={busy} onClick={() => { void connect(); }}>{t('meetings_page.connect_calendar', 'Connect calendar')}</Button>}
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

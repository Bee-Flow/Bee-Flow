import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { openGoogleConsentPopup, openMicrosoftConsentPopup } from '@/api/oauthPopupLaunchers';
import { useCalendarConnectQuery } from '@/api/queries/meetingNotesConnections';
import { useAvailableProviders } from '@/hooks/useAvailableProviders';
import useTranslation from '@/hooks/useTranslation';
import { logger } from '@/utils/logger';
import useMeetingSources from '../hooks/useMeetingSources';
import { calendarsToOffer } from '../lib/calendarOffer';
import CalendarConnect from './CalendarConnect';
import UpcomingMeetings from './UpcomingMeetings';

/**
 * The Upcoming tab (redesign 5.6). With a calendar connected: the coming
 * meetings, each with its "Make notes" switch. Without one: no explanation of
 * what would show up here, but the one thing to do about it: connect your
 * calendar, or (when this installation has no app to connect with) a sentence
 * naming the administrator to ask.
 */
export default function UpcomingPanel({ onOpenNote, onRowsChange }: {
    onOpenNote: (id: string) => void;
    /** How many coming meetings are listed (null: not known, or no calendar), for the tab's count. */
    onRowsChange?: (count: number | null) => void;
}) {
    const sources = useMeetingSources();
    const connected = sources.talk || sources.gmeet || sources.teams;
    const connect = useCalendarConnectQuery(!sources.loading && !connected);
    const providers = useAvailableProviders();
    const qc = useQueryClient();
    const [busy, setBusy] = useState(false);

    const onConnect = async (provider: 'microsoft' | 'google') => {
        setBusy(true);
        try {
            await (provider === 'microsoft' ? openMicrosoftConsentPopup() : openGoogleConsentPopup());
            await qc.invalidateQueries({ queryKey: ['meetingNotes'] });
        } catch (err) {
            logger.debug('calendar consent closed or blocked; the banner stays so the member can try again', err);
        } finally {
            setBusy(false);
        }
    };

    // Without a calendar there is nothing to count: the tab carries no number.
    useEffect(() => { if (!sources.loading && !connected) onRowsChange?.(null); }, [sources.loading, connected, onRowsChange]);

    if (sources.loading || (!connected && connect.loading)) return <Loading />;
    if (!connected) return <CalendarConnect info={calendarsToOffer(connect.info, providers)} busy={busy} onConnect={(p) => { void onConnect(p); }} />;
    return <UpcomingMeetings onOpenNote={onOpenNote} onRowsChange={onRowsChange} talkConnected={sources.talk} />;
}

function Loading() {
    const { t } = useTranslation();
    return (
        <div className="flex justify-center py-12" role="status" aria-label={t('meetings_page.loading_upcoming', 'Loading your calendar…')}>
            <Loader2 className="size-5 animate-spin text-[var(--ui-text-subtle)]" aria-hidden="true" />
        </div>
    );
}

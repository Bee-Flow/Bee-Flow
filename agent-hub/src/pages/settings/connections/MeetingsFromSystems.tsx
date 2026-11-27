import { useTranslation } from '@/hooks/useTranslation';
import GoogleMeetNotesSection from '../GoogleMeetNotesSection';
import MeetingNotesSection from '../MeetingNotesSection';
import TeamsMeetingNotesSection from '../TeamsMeetingNotesSection';

/**
 * Settings → Connections: what the connected systems do for Meetings
 * (Nextcloud Talk, Google Meet and Microsoft Teams recordings becoming meeting
 * notes). Each block has its own heading and hides itself where its feature
 * or connection is missing, so the group is labelled, not titled.
 */
export default function MeetingsFromSystems() {
    const { t } = useTranslation();
    return (
        <section className="space-y-4 empty:hidden" aria-label={t('member_settings.meetings_from_systems', 'Meetings from these systems')} data-testid="connections-meetings">
            <MeetingNotesSection />
            <GoogleMeetNotesSection />
            <TeamsMeetingNotesSection />
        </section>
    );
}

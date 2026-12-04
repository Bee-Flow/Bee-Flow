/**
 * Meeting Notes' live-meeting sources: the upcoming Talk and Meet meetings
 * with their record switches, and importing recordings from Nextcloud Talk,
 * Nextcloud files and Google Meet. Import from '@/features/meetingSources'.
 */

export { UpcomingMeetingsScreen } from './screens/UpcomingMeetingsScreen';
export { MeetingImportsScreen } from './screens/MeetingImportsScreen';
export { TeamsNotesScreen } from './screens/TeamsNotesScreen';

/** The upcoming meetings, read by My tasks' "My work" strip too. */
export { useMeetMeetings, useNextcloudConnected, useTalkMeetings } from './hooks/queries';

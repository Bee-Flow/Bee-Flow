import { makeCanUse } from '../components/admin/Studio/studioGates';
import { STUDIO_SECTIONS } from '../components/admin/Studio/studioSections';

interface MeetingsAccessArgs {
    user: Parameters<typeof makeCanUse>[0];
    hasLicenseFeature: (feature: string) => boolean;
    hasPermission: (permission: string) => boolean;
}

/**
 * May this person open Meetings (the sidebar row and /app/meetings)? The
 * licence, the organisation's programme (canUseFeature) and the role's
 * use_meeting_notes, read from the one gate the meeting section declares, so
 * the row, the page and the command palette cannot disagree.
 */
export function canOpenMeetings({ user, hasLicenseFeature, hasPermission }: MeetingsAccessArgs): boolean {
    const section = STUDIO_SECTIONS.find((s) => s.id === 'meetingNotes');
    const canUse = makeCanUse(user);
    return !!section?.gate({ user, hasLicenseFeature, hasPermission, canUse, can: canUse });
}

/**
 * The reads behind the My work strip: the meetings of the next week from the
 * calendars this person has connected (asked only by someone who has Meeting
 * Notes, and Talk only with Nextcloud connected) and the approvals that wait
 * for them. All are existing reads, cached with the screens they belong to.
 */

import { useAccess } from '@/core/access';
import { useApprovals } from '@/features/approvals';
import { useMeetMeetings, useNextcloudConnected, useTalkMeetings } from '@/features/meetingSources';
import { meetingsNextWeek, type StripMeeting } from '@/features/projectTasks';
import { passesGate, studioSection } from '@/features/studio';

export interface StripApproval {
    id: string;
    prompt: string;
}

export function useMeetingsNextWeek(): { meetings: StripMeeting[]; loading: boolean } {
    const open = passesGate(studioSection('meetingNotes'), useAccess());
    const nextcloud = useNextcloudConnected(open);
    const talk = useTalkMeetings(open && nextcloud.data === true);
    const meet = useMeetMeetings(open);
    const google = meet.data?.connection.googleConnected ? meet.data.meetings : null;
    return {
        meetings: meetingsNextWeek([talk.data?.meetings, google]),
        loading: open && (nextcloud.isLoading || talk.isLoading || meet.isLoading),
    };
}

export function useApprovalsWaiting(): { approvals: StripApproval[]; loading: boolean } {
    const list = useApprovals('pending', { staleTime: 15_000, retry: false });
    return {
        approvals: (list.data ?? []).map((a) => ({ id: a.id, prompt: a.prompt })),
        loading: list.isLoading,
    };
}

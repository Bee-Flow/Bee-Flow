// The reads behind the "My work" strip on Tasks: the meetings of the next week from the calendars this person has
// connected (asked only for those, and only by someone who has Meetings) and the approvals that wait for them (asked
// only when the sidebar's own count says one does). Both are existing reads, cached and shared with the pages they
// belong to; the strip adds no poll of its own.

import { useQuery } from '@tanstack/react-query';
import { useMeetingSourcesQuery } from '@/api/queries/meetingNotesConnections';
import { useApprovalsNavQuery } from '@/api/queries/shellReads';
import { useUpcomingGmeetMeetings, useUpcomingTalkMeetings, useUpcomingTeamsMeetings } from '@/api/queries/upcomingMeetings';
import { apiJson } from '@/api/typedRequest';
import useMeetingsOpen from '@/authedApp/useMeetingsOpen';
import { meetingsNextWeek, type RawMeeting, type StripMeeting } from './myWorkModel';

/** The parts of a waiting approval the strip shows. */
export interface StripApproval {
    id: string;
    prompt: string;
}

const NO_APPROVALS: StripApproval[] = [];
const APPROVALS_SHOWN = 20;

/** What the three calendars answer, as far as the strip reads it. */
interface CalendarData { meetings?: RawMeeting[] }

/** The meetings of the next seven days; empty for someone without Meetings or a connected calendar. */
export function useMeetingsNextWeek(): { meetings: StripMeeting[]; loading: boolean } {
    const open = useMeetingsOpen();
    const sources = useMeetingSourcesQuery(open);
    const [talk] = useUpcomingTalkMeetings<CalendarData>(open && sources.talk);
    const [gmeet] = useUpcomingGmeetMeetings<CalendarData>(open && sources.gmeet);
    const [teams] = useUpcomingTeamsMeetings<CalendarData>(open && sources.teams);
    return {
        meetings: meetingsNextWeek([talk.data?.meetings, gmeet.data?.meetings, teams.data?.meetings]),
        loading: open && (sources.loading || talk.loading || gmeet.loading || teams.loading),
    };
}

/** The approvals that wait for this person (newest first, as the server lists them). */
export function useApprovalsWaiting(): { approvals: StripApproval[]; loading: boolean } {
    const nav = useApprovalsNavQuery(true, false);
    const waiting = (nav.data?.pendingCount ?? 0) > 0;
    const list = useQuery<StripApproval[], Error>({
        // Under ['shell', 'approvals'], so a decision anywhere reads it again with the sidebar's count.
        queryKey: ['shell', 'approvals', 'waiting-list'],
        enabled: waiting,
        retry: false,
        staleTime: 15_000,
        queryFn: async () => {
            const body = await apiJson<'GET /api/automation/approvals', { approvals?: Array<{ id?: unknown; prompt?: unknown }> }>('GET /api/automation/approvals', {
                query: { scope: 'mine', status: 'pending', limit: APPROVALS_SHOWN },
            });
            return (body.approvals ?? []).flatMap((a) => (typeof a.id === 'string' && a.id ? [{ id: a.id, prompt: typeof a.prompt === 'string' ? a.prompt : '' }] : []));
        },
    });
    return { approvals: waiting ? list.data ?? NO_APPROVALS : NO_APPROVALS, loading: nav.isPending || (waiting && list.isPending) };
}

// Sharing a meeting note with specific colleagues (routes/transcriptions/sharing.js):
// the owner replaces the list of people, and searches colleagues of the note's
// organisation by name. Names only, never an e-mail address.

import { apiClient } from './client';

/** A colleague a meeting note is shared with by name. */
export interface MeetingPerson { id: string; name: string }

const enc = encodeURIComponent;

/** Replace the people a meeting note is shared with (owner only); answers their names. */
export async function setMeetingSharedWith(id: string, userIds: string[]): Promise<{ sharedWith: string[]; sharedWithPeople: MeetingPerson[] }> {
    const body = await apiClient.patch<{ sharedWith?: unknown; sharedWithPeople?: unknown }>(`/api/transcriptions/${enc(id)}/shared-with`, { userIds });
    return {
        sharedWith: Array.isArray(body?.sharedWith) ? body.sharedWith.map(String) : [],
        sharedWithPeople: Array.isArray(body?.sharedWithPeople) ? body.sharedWithPeople as MeetingPerson[] : [],
    };
}

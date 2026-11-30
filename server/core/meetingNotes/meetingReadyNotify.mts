/**
 * The bell that says a meeting note is ready (its transcript and summary are
 * saved), opening it in Meetings. It carries the `meeting_ready` event, so a
 * person who switched "Meeting note ready" off in Settings → Notifications gets
 * none (stores/notificationStore). Best effort: a bell that fails never fails
 * the import that saved the note.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { warn: (...args: unknown[]) => void };

type CreateNotification = (n: Record<string, unknown>) => Promise<unknown>;

interface MeetingReady { userId: string; transcriptionId: string; title?: string | null }

const defaultCreate: CreateNotification = (n) => (nodeRequire('../../stores/notificationStore.js') as { createNotification: CreateNotification }).createNotification(n);

export async function notifyMeetingReady(
    { userId, transcriptionId, title }: MeetingReady,
    { createNotification = defaultCreate }: { createNotification?: CreateNotification } = {},
): Promise<void> {
    if (!userId || !transcriptionId) return;
    try {
        await createNotification({
            userId,
            category: 'info',
            title: title ? `Meeting note ready: ${title}` : 'Meeting note ready',
            message: 'The transcript and summary are ready to read.',
            link: `/app/meetings/${encodeURIComponent(transcriptionId)}`,
            event: 'meeting_ready',
        });
    } catch (e) {
        log.warn(`[MeetingNotes] could not ring the bell for meeting ${transcriptionId}: ${(e as Error).message}`);
    }
}

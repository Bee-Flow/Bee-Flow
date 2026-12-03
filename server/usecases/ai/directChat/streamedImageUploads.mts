/**
 * The uploads of the images a model streams in a direct chat (./streamCallbacks.js persistStreamedImage), and what
 * the turn's end does with them (routes/ai/directChat/finalizeTurn.js).
 *
 * An upload runs while the turn goes on; when it is done, the image's entry carries its address and storage key,
 * and the stored answer names it (so a conversation delete finds the object: stores/agent/conversationFiles.mts).
 * The end of the turn waits at most WAIT_MS for the uploads still running. One that finishes later is recorded as a
 * file of the conversation when it does, so its object goes with the conversation all the same.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** How long the end of a turn waits for image uploads still running. */
export const WAIT_MS = 10_000;

/** An upload: its storage key once stored, null when it failed. */
export type ImageUpload = Promise<string | null>;

export interface SettleOptions {
    waitMs?: number;
    record?: (conversationId: string, key: string) => Promise<void>;
}

const recordForConversation = (conversationId: string, key: string): Promise<void> =>
    (nodeRequire('../../../stores/agent/conversationFiles.mts') as typeof import('../../../stores/agent/conversationFiles.mts')).laterFileRecords.record(conversationId, key);

/** Wait a short while for the turn's image uploads; record any that finish later for `conversationId`. */
export async function settleImageUploads(
    uploads: readonly ImageUpload[] | null | undefined, conversationId: string | null | undefined,
    { waitMs = WAIT_MS, record = recordForConversation }: SettleOptions = {},
): Promise<void> {
    if (!uploads?.length || !conversationId) return;
    const finished = new Set<ImageUpload>();
    const watched = uploads.map((upload) => upload.then(() => { finished.add(upload); }, () => { finished.add(upload); }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), waitMs); });
    const outcome = await Promise.race([Promise.all(watched).then(() => 'done' as const), timedOut]);
    clearTimeout(timer);
    if (outcome === 'done') return;
    const { bestEffort } = nodeRequire('../../../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };
    // The ones still running are not in the stored answer: each is recorded when it finishes.
    for (const upload of uploads.filter((u) => !finished.has(u))) {
        upload.then((key) => (key ? record(conversationId, key) : undefined))
            .catch((e: unknown) => bestEffort('usecases/ai/directChat/streamedImageUploads:late', e));
    }
}

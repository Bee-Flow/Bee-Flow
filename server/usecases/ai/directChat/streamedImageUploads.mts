/**
 * The uploads of the images a model streams in a direct chat (./streamCallbacks.js persistStreamedImage), and what
 * the turn's end does with them (routes/ai/directChat/finalizeTurn.js).
 *
 * An upload runs while the turn goes on; when it is done, the image's entry carries its address and storage key,
 * and the stored answer names it. The end of the turn does not wait for an upload still running: the answer is
 * stored with the image itself, `done` goes out, and every upload is recorded as a file of the conversation when it
 * finishes (stores/agent/conversationFiles.mts), so its object goes with the conversation all the same.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** An upload: its storage key once stored, null when it failed. */
export type ImageUpload = Promise<string | null>;

type Record = (conversationId: string, key: string) => Promise<void>;

const recordForConversation: Record = (conversationId, key) =>
    (nodeRequire('../../../stores/agent/conversationFiles.mts') as typeof import('../../../stores/agent/conversationFiles.mts')).laterFileRecords.record(conversationId, key);

/** Record each of the turn's image uploads for `conversationId` when it finishes. Returns at once. */
export function recordImageUploads(
    uploads: readonly ImageUpload[] | null | undefined, conversationId: string | null | undefined,
    record: Record = recordForConversation,
): void {
    if (!uploads?.length || !conversationId) return;
    const { bestEffort } = nodeRequire('../../../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };
    for (const upload of uploads) {
        upload.then((key) => (key ? record(conversationId, key) : undefined))
            .catch((e: unknown) => bestEffort('usecases/ai/directChat/streamedImageUploads:record', e));
    }
}

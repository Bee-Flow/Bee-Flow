/**
 * A rating's comment and attached conversation (message_feedback), stored under the organisation's encryption for
 * message content (./sealedText.mts) and opened again for the administrators' lists. The route hands in the
 * sealedText module it uses, so its tests can stand in for the key lookup.
 */

import { createRequire } from 'node:module';
import type { SealDeps, SealOwner } from './sealedText.mts';

const nodeRequire = createRequire(import.meta.url);

export interface Sealing {
    sealText: (text: string | null | undefined, owner: SealOwner, aad: string, deps?: SealDeps) => Promise<string | null>;
    openText: (stored: unknown, owner: SealOwner, aad: string, deps?: SealDeps) => Promise<string | null>;
    requestSealDeps: () => SealDeps;
    SealUnavailableError: new (...args: never[]) => Error;
}

/** The AAD of a sealed field of a rating row: bound to the row and the field. */
const feedbackAad = (id: string, field: 'comment' | 'snapshot') => `bffeedback:v1:${id}:${field}`;

type HttpErrorCtor = new (status: number, code: string, message: string) => Error;

/** Refused because nothing may be stored in the clear where the organisation encrypts. */
export function notSaved(): Error {
    const { HttpError } = nodeRequire('../http/errors.js') as { HttpError: HttpErrorCtor };
    return new HttpError(503, 'NOT_SAVED', 'This could not be saved right now because the encryption key could not be loaded. Nothing was sent. Try again in a moment.');
}

/** The comment and the conversation (JSON text) as they are stored. */
export async function sealFeedback(sealing: Sealing, id: string, owner: SealOwner, comment: string | null, snapshot: string | null): Promise<{ comment: string | null; snapshot: string | null }> {
    try {
        return {
            comment: await sealing.sealText(comment, owner, feedbackAad(id, 'comment')),
            snapshot: await sealing.sealText(snapshot, owner, feedbackAad(id, 'snapshot')),
        };
    } catch (err) {
        if (err instanceof sealing.SealUnavailableError) throw notSaved();
        throw err;
    }
}

type FeedbackRow = Record<string, unknown> & { id?: unknown; user_id?: unknown; organization_id?: unknown };

/** Rating rows with their comment and conversation opened (null where they cannot be). */
export async function openFeedbackRows<T extends FeedbackRow>(sealing: Sealing, rows: T[]): Promise<T[]> {
    const out: T[] = [];
    const keys = sealing.requestSealDeps();
    for (const r of rows) {
        const owner: SealOwner = { userId: (r.user_id as string | null) || null, orgId: (r.organization_id as string | null) || null };
        const id = String(r.id);
        out.push({
            ...r,
            comment: await sealing.openText(r.comment, owner, feedbackAad(id, 'comment'), keys),
            conversation_snapshot: await sealing.openText(r.conversation_snapshot, owner, feedbackAad(id, 'snapshot'), keys),
        });
    }
    return out;
}

/**
 * Talking to Bee about one task (POST /api/cowork/:id/conversation, server routes/coworkProposalRoutes.js and
 * usecases/coworkConversation): the message, what the task's screen shows (`view`) and the last six lines. As a
 * stream the server sends the answer as it is written (`answer`, the text so far), then the whole reply (`reply`), or
 * a sentence a person can read (`error`). A change Bee works out is asked for as a proposal in the background
 * (POST /:id/proposals {instruction, background:true}), and followed on the steps until it is ready.
 */

import { api } from '@/core/api/client';
import { field, pick, shapeOf } from '@/core/api/contract';
import { streamSse } from '@/core/api/sse';

import { getPlan } from './plan';
import type { CoworkMessage, CoworkReply } from '../model/conversation';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}`;

export const readReply: (raw: unknown) => CoworkReply = shapeOf({
    answer: field.str(''),
    action: field.str('answer'),
    instruction: field.str(''),
    responses: field.strArray,
});

export interface ConversationRequest {
    message: string;
    view: string;
    history: CoworkMessage[];
}

/** The stream ended before Bee's reply came. */
export class ReplyInterrupted extends Error {
    constructor() {
        super('The reply was cut off.');
        this.name = 'ReplyInterrupted';
    }
}

/** The answer streamed in, then Bee's whole reply. A stream that ends without one was cut off. */
export async function converse(id: string, body: ConversationRequest, onPartial: (text: string) => void, signal?: AbortSignal): Promise<CoworkReply> {
    for await (const { event, data } of streamSse(`${path(id)}/conversation`, { body, signal })) {
        if (event === 'answer' && typeof data === 'string') onPartial(data);
        if (event === 'reply' && pick(data, 'action')) return readReply(data);
        // The server's own sentence, for a person: said as it is.
        if (event === 'error' && typeof data === 'string') throw new Error(data);
    }
    throw new ReplyInterrupted();
}

const CHANGE_POLL_MS = 3_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ask for a change of approved steps, and wait until Bee has worked it out and tested it: it then waits as a proposal
 * ('ready'), or its owner stopped it ('stopped'). A change that failed throws with the server's sentence.
 */
export async function requestChange(id: string, instruction: string, pollMs = CHANGE_POLL_MS): Promise<'ready' | 'stopped'> {
    const started = pick(await api.post<unknown>(`${path(id)}/proposals`, { instruction, background: true }), 'job');
    if (!started) return 'ready';
    for (;;) {
        await wait(pollMs);
        const job = (await getPlan(id)).job;
        if (!job || job.kind !== 'change' || job.status === 'done') return 'ready';
        if (job.status === 'stopped') return 'stopped';
        if (job.status === 'failed') throw new Error(job.error ?? '');
    }
}

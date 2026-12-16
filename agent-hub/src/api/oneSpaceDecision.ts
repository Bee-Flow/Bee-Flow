import { apiJson, apiFetch, type ApiBody } from './typedRequest';

export interface OneSpaceDecision {
    id: string;
    pageId: string;
    conversationId: string;
    oneSpaceSessionId: string;
    approved: boolean;
}

// Only the one-use reference and the owner's decision travel back to Bee Flow.
// The server owns the action and its arguments, including the precise target.
export async function decideOneSpace(body: OneSpaceDecision): Promise<boolean> {
    try {
        const response: { ok: boolean; status: string } = await apiJson('POST /ai/chat/direct/onespace/decision', {
            body, init: { cache: 'no-store' },
        });
        return response.ok === true && response.status === (body.approved ? 'completed' : 'declined');
    } catch {
        // An expired or failed action is never replayed or shown as successful.
        return false;
    }
}

export type PageReceipt = ApiBody<'POST /ai/chat/direct/onespace/result'>;

export async function reportOneSpace(body: PageReceipt): Promise<boolean> {
    try {
        const response = await apiFetch('POST /ai/chat/direct/onespace/result', {
            body, init: { cache: 'no-store' },
        });
        if (response.status !== 200) return false;
        const ack: unknown = await response.json();
        return !!ack && typeof ack === 'object' && 'status' in ack && ack.status === 'accepted';
    } catch {
        // Receipt IDs are single use. Never retry a step on an uncertain reply.
        return false;
    }
}

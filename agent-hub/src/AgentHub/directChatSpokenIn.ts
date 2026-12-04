// Whether a direct chat holds a message of its person, as the server has it now: a chat this tab thinks untouched
// may have been spoken in from another tab.
import { apiRequest } from '@/api/typedRequest';

/** True when the chat on the server has a user message; a chat that cannot be read counts as spoken in. */
export async function spokenInOnServer(convId: string): Promise<boolean> {
    try {
        const res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id: convId } });
        const messages = ((await res.json()) as { messages?: unknown }).messages;
        return !Array.isArray(messages) || messages.some((m) => (m as { role?: unknown } | null)?.role === 'user');
    } catch {
        return true;
    }
}

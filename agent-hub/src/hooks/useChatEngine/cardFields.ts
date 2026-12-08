/**
 * The cards under an answer and the person's replies to them, as they travel on a chat message (./types.ts).
 */
export interface CardFields {
    /** The AI asked with buttons or a small form (`ask_user`, SSE `ask_form`, persisted on the answer). */
    askForm?: Record<string, unknown>;
    /** The answers of such a card this user message carries; the chat draws them in place of the text. */
    formAnswers?: Record<string, unknown>;
    /** The A2UI messages of this answer, in order (SSE `a2ui`, persisted on the answer; components/chat/a2ui). */
    a2ui?: unknown[];
    /** The web results of this answer's web searches, one card each (SSE `web_results`, persisted on the answer; components/chat/webResults). */
    webSearches?: unknown[];
    /** The A2UI action this user message carries; the chat draws it in place of the text. */
    a2uiAction?: Record<string, unknown>;
}

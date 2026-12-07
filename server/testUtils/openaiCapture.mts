/**
 * Stub an OpenAI or Azure adapter's SDK client and record the request bodies:
 * `captured.responses` (Responses API) and `captured.completions` (Chat
 * Completions), each the last one sent. Both answer a plain 'ok'.
 */

export type Captured = { responses?: Record<string, unknown>; completions?: Record<string, unknown> };

export function capture(provider: { createClient: unknown }): Captured {
    const captured: Captured = {};
    provider.createClient = () => ({
        responses: {
            create: async (params: Record<string, unknown>) => {
                captured.responses = params;
                return { id: 'r', output: [], output_text: 'ok', usage: {} };
            },
        },
        chat: {
            completions: {
                create: async (params: Record<string, unknown>) => {
                    captured.completions = params;
                    return { choices: [{ message: { content: 'ok' } }], usage: {} };
                },
            },
        },
    });
    return captured;
}

/**
 * The tools that reach the internet from a chat: the search, reading a page, photographing a page and
 * the browser. One list for both turn routes, so a new way out cannot be missed by one of them:
 *
 *   - the composer's Search the internet switch off takes all of them out of the turn
 *     (routes/ai/directChat/toolStackAssembly.js, core/agentRuntime/toolStackAssembly.js);
 *   - the organisation's "no web search once a file is in the conversation" policy does the same, so
 *     text from an uploaded file cannot leave in an address one of them opens
 *     (routes/ai/directChat/toolStackAssembly.js, core/agentRuntime/chatStream/preflightSteps.js).
 */

export const INTERNET_TOOLS: ReadonlySet<string> = new Set(['agent_search', 'read_url', 'web_screenshot', 'browse_web']);

/** The offered tools without the ones that reach the internet. */
export function withoutInternetTools<T extends { function?: { name?: string } }>(tools: T[]): T[] {
    return tools.filter((t) => !INTERNET_TOOLS.has(String(t?.function?.name)));
}

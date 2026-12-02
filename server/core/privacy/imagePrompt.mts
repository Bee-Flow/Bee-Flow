/**
 * The prompt the AI writes for `generate_image` goes to an image provider outside Bee Flow (Google, Azure OpenAI).
 * Under the Privacy Shield the model wrote it in placeholders ([person_1]); unlike a tool that writes into the
 * member's own mail or documents, an image provider has no use for the real values, so:
 *
 *   - the placeholders stay in the tool's arguments (`keepsTokensInArgs`: the tool rounds skip the usual restore);
 *   - just before the provider call, any real value the conversation already has a placeholder for is swapped back
 *     to that placeholder (`tokeniseImagePrompt`), whichever way it got into the prompt;
 *   - and then the placeholders themselves are taken out (`imagePromptForProvider`): an image model draws the text it
 *     is given, so `[organization_6]` ended up as the title of a picture. Nothing real goes out instead of it;
 *   - the tool is an outside tool for the organisation's "Outside tools" rules (core/privacy/orgShield.js
 *     classifyToolClass), which check what is left.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const TOKEN_KEEPING_TOOLS: ReadonlySet<string> = new Set(['generate_image']);

/** Does this tool get its arguments with the Privacy Shield's placeholders left in? */
export function keepsTokensInArgs(toolName: string | null | undefined): boolean {
    return typeof toolName === 'string' && TOKEN_KEEPING_TOOLS.has(toolName);
}

type TokenMap = Record<string, string>;
const conversationMap = (conversationId: string): TokenMap | null =>
    (nodeRequire('../dlp/dlpRunner.js') as { getConversationTokenMap: (id: string) => TokenMap | null }).getConversationTokenMap(conversationId);

/** The prompt with every real value the conversation has a placeholder for replaced by that placeholder. */
export function tokeniseImagePrompt(prompt: string, conversationId: string | null | undefined, getMap: (id: string) => TokenMap | null = conversationMap): string {
    if (typeof prompt !== 'string' || !prompt || !conversationId) return prompt;
    const map = getMap(conversationId);
    if (!map || Object.keys(map).length === 0) return prompt;
    const { buildReverseReplacer } = nodeRequire('../dlp/applyTokenMapToOutbound.js') as { buildReverseReplacer: (m: TokenMap) => ((t: string) => string) | null };
    const replace = buildReverseReplacer(map);
    return replace ? replace(prompt) : prompt;
}

/** What goes to the image provider: real values as placeholders first, then no placeholder at all (see the header). */
export function imagePromptForProvider(prompt: string, conversationId: string | null | undefined, getMap: (id: string) => TokenMap | null = conversationMap): string {
    const { withoutMaskedTokens } = nodeRequire('./maskedTokens.mts') as { withoutMaskedTokens: (t: string) => string };
    const tokenised = tokeniseImagePrompt(prompt, conversationId, getMap);
    return typeof tokenised === 'string' ? withoutMaskedTokens(tokenised) : tokenised;
}

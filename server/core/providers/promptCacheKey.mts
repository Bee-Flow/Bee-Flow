/**
 * Which prompt-cache keys may leave Bee Flow for a provider that asks for "a
 * stable application-level identifier, such as a conversation ID, session ID,
 * or workflow ID" with no sensitive data in it (Mistral's prompt caching
 * docs): only the opaque, server-generated session keys. A conversation
 * (`conv-`), a builder session (`bs_`, or `mcp_` from an editor), a swarm
 * worker (`swarm-`). The chat runtime falls back to the user id when there is
 * no conversation yet, and that never leaves.
 *
 * Checked with string operations, not a pattern (the key can come from a
 * request body): a known prefix, an id after it, and only id characters.
 */

const PREFIXES = ['conv-', 'bs_', 'mcp_', 'swarm-'];
const MAX_LENGTH = 160;
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';

export function opaqueSessionCacheKey(key: unknown): string | undefined {
    if (typeof key !== 'string' || key.length > MAX_LENGTH) return undefined;
    const prefix = PREFIXES.find(p => key.startsWith(p));
    if (!prefix || key.length === prefix.length) return undefined;
    for (const ch of key) if (!ID_CHARS.includes(ch)) return undefined;
    return key;
}

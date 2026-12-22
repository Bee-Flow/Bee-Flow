/**
 * The small panel for a reply with no new redaction. Its return value goes
 * BOTH to the live client and into saved assistant history. A conversation
 * vault is used for rendering and must never be attached to a reply.
 */
type Entry = { value: string; count?: number };
type Restoration = {
    shield?: { enabled?: boolean; showRawPayload?: boolean } | null;
    replaced?: ReadonlyMap<string, Entry> | null;
    getVault: () => Record<string, string> | null | undefined;
    provider: string | null;
};

function categories(tokens: Iterable<string>): string[] {
    const labels = new Set<string>();
    for (const token of tokens) {
        const match = /^\[([a-z0-9_]+)_\d+\]$/.exec(token);
        if (match) labels.add(match[1]);
    }
    return [...labels];
}

export function restorationInfo({ shield, replaced, getVault, provider }: Restoration) {
    // Historical placeholders can still be restored after deactivation,
    // but their presence does not say that the current turn is protected.
    if (!shield?.enabled) return null;
    if (replaced?.size) {
        // Even with the transparency setting on, limit the map to values
        // that actually appeared in the current answer.
        let count = 0;
        const tokenMap: Record<string, string> | undefined = shield.showRawPayload === true ? {} : undefined;
        for (const [token, entry] of replaced) {
            count += entry.count || 1;
            if (tokenMap) tokenMap[token] = entry.value;
        }
        return {
            source: 'restored', action: 'restore', count, categories: categories(replaced.keys()),
            provider, automatic: true, ...(tokenMap && { tokenMap }),
        };
    }
    const keys = Object.keys(getVault() || {});
    if (!keys.length) return null;
    return {
        source: 'conversation_vault', action: 'protected', count: keys.length,
        categories: categories(keys), provider, automatic: true,
    };
}

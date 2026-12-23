export const MARK_STYLE = 'background:color-mix(in srgb, var(--accent-primary) 25%, transparent);'
    + 'color:var(--text-primary);border-radius:3px;padding:0 2px;font-weight:600';

/** Odd entries are literal matches. The view renders every part as text, including markup. */
export function highlightSnippet(snippet: string | null | undefined, query?: string | null): string[] {
    const text = snippet ?? '';
    if (!query) return [text];
    const needle = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.split(new RegExp(`(${needle})`, 'gi'));
}

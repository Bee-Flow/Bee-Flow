// What a suggestion does, in one line and in the reader's language: from its
// blocks, not from the stored summary (which the model reads, in English).

import type { Suggestion } from '@/api/queries/suggestions';
import { hunkWords, type Hunk } from '@/editor/suggest';
import type { TranslateFn } from '@/hooks/useTranslation';

const SNIPPET = 60;

function snippet(text: string): string {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > SNIPPET ? `${line.slice(0, SNIPPET).trimEnd()}…` : line;
}

/** "Add: …", "Remove: …", "Rewrite: …": an empty paragraph that gets text is text added. */
export function suggestionTitle(t: TranslateFn, s: Suggestion): string {
    let words: { beforeText: string; afterText: string };
    try { words = hunkWords({ anchor: s.anchor, before: s.before, after: s.after, summary: s.summary } as unknown as Hunk); } catch { return s.summary; }
    const before = snippet(words.beforeText);
    const after = snippet(words.afterText);
    if (!before && !after) return s.summary;
    if (!before) return t('documents_editor.suggestion.add', 'Add: {text}', { text: after });
    if (!after) return t('documents_editor.suggestion.remove', 'Remove: {text}', { text: before });
    if (words.beforeText === words.afterText) return t('documents_editor.suggestion.format', 'Change the layout of: {text}', { text: before });
    return t('documents_editor.suggestion.rewrite', 'Rewrite: {text}', { text: before });
}

import type { TranslateFn } from '@/hooks/useTranslation';

/** The server's placeholder is also the assistant's cue to name a new draft. */
export function displayAutomationTitle(title: string | null | undefined, t: TranslateFn) {
    if (title === 'Untitled Step') return t('automation_library.untitled_block', 'Untitled building block');
    return !title || title === 'Untitled automation' ? t('automations.header.untitled', 'Untitled automation') : title;
}

/** Match names with or without accents in the library, templates and quick switcher. */
export function searchText(...fields: Array<string | null | undefined>) {
    return fields.filter(Boolean).join(' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export function matchesWords(query: string) {
    const words = searchText(query).split(/\s+/);
    return (text: string) => words.every(word => text.includes(word));
}

/** Match names with or without accents in the library, templates and quick switcher. */
export function searchText(...fields: Array<string | null | undefined>) {
    return fields.filter(Boolean).join(' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export function matchesWords(query: string) {
    const words = searchText(query).split(/\s+/);
    return (text: string) => words.every(word => text.includes(word));
}

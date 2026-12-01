/** One line of a message as a list shows it: its words, without the markdown that makes them bold, a link or a heading. */
export function plainExcerpt(text: string): string {
    return text
        .replace(/```\w*/g, ' ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(^|\s)(?:#{1,6}|[-+*])\s+(?=[^\s\d])/g, '$1')
        .replace(/\*\*|__|`|~~/g, '')
        .replace(/(^|[\s(])[*_]([^\s*_][^*_]*)[*_](?=$|[\s.,;:!?)])/g, '$1$2')
        .replace(/\s+/g, ' ')
        .trim();
}

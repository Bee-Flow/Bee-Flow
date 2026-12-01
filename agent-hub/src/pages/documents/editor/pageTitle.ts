/**
 * A name for a new page from what is written in it: its first line, once the
 * person has moved on past it (a second block exists), so the name is never a
 * half-typed word. Only while the page still has its "Untitled page" name: a
 * page somebody named keeps that name.
 */

const MAX_TITLE = 80;

/** The first line of the page as a name, or null while that line is not done (or there is none). */
export function firstLineTitle(html: string): string | null {
    if (typeof DOMParser === 'undefined') return null;
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const blocks = Array.from(body.children).filter((el) => (el.textContent || '').trim());
    if (blocks.length < 2 && body.children.length < 2) return null;
    const line = (blocks[0]?.textContent || '').split(/\s+/).filter(Boolean).join(' ');
    if (!line) return null;
    if (line.length <= MAX_TITLE) return line;
    const cut = line.slice(0, MAX_TITLE);
    const space = cut.lastIndexOf(' ');
    return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Whether `name` is still a new document's default name, in the language on screen or in English. */
export const isUntitled = (name: string | undefined, untitled: string, english = 'Untitled page'): boolean => {
    const n = (name || '').trim();
    return n === untitled || n === english;
};

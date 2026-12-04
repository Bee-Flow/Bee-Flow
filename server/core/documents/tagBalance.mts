/**
 * Whether a find/replace on a document body keeps the nesting of the rest of
 * the document.
 *
 * An edit replaces a snippet, not an element. When the snippet closes a
 * `<header>` and its replacement closes a `<div>` instead, the browser keeps
 * the header open to the end of the body, and everything after it (the whole
 * quote) becomes part of the header's layout: a flex letterhead lays the
 * pages out side by side. The guard: every tag the snippet opens or closes,
 * the replacement opens or closes as often. Inserting or removing whole
 * elements leaves the count as it was, so ordinary edits pass.
 */

/** Elements that never have a closing tag. */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** Comments (the editor keeps template blocks in them) hold no tags. */
const withoutComments = (html: string): string => html.replace(/<!--[\s\S]*?-->/g, '');

/** Per tag name: how many it opens minus how many it closes. */
export function openBalance(html: string): Map<string, number> {
    const out = new Map<string, number>();
    for (const m of withoutComments(String(html || '')).matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^<>]*?(\/?)>/g)) {
        const name = String(m[2]).toLowerCase();
        if (VOID.has(name) || (!m[1] && m[3])) continue;
        out.set(name, (out.get(name) || 0) + (m[1] ? -1 : 1));
    }
    return out;
}

/**
 * The first tag whose balance differs between the snippet and its
 * replacement, or null when the replacement nests like the snippet did.
 */
export function nestingChange(findText: string, replaceText: string): { tag: string; before: number; after: number } | null {
    const before = openBalance(findText);
    const after = openBalance(replaceText);
    for (const tag of new Set([...before.keys(), ...after.keys()])) {
        const b = before.get(tag) || 0;
        const a = after.get(tag) || 0;
        if (a !== b) return { tag, before: b, after: a };
    }
    return null;
}

/** The answer to the model when an edit would change the nesting, or null. */
export function nestingRefusal(findText: string, replaceText: string): string | null {
    const change = nestingChange(findText, replaceText);
    if (!change) return null;
    const say = (n: number) => (n === 0 ? 'opens and closes it equally' : n > 0 ? `leaves ${n} open` : `closes ${-n} more than it opens`);
    return `Not applied: this edit would change how the rest of the document nests. For <${change.tag}>, find_text ${say(change.before)} `
        + `but replace_text ${say(change.after)}, so the element would end in another place and the layout after it comes apart. `
        + 'Keep every opening and closing tag of find_text in replace_text, or widen find_text to the whole element and replace that.';
}

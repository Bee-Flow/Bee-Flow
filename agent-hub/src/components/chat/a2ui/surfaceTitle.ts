/**
 * A surface's title for the one-line stub an earlier answer keeps (./SurfaceVersions.tsx): the first heading in the
 * tree from `root` down (a Text with a heading variant, or Markdown that starts with `#`), else the title of a
 * Callout, HtmlFrame or McpApp. Null when there is none: the stub then says what it is in general words.
 */
import { a2uiComponentReferences, evaluateDynamic } from '@shared/a2ui/index.mjs';
import type { A2uiComponent, A2uiSurface } from '@shared/a2ui/index.mjs';

const HEADING_VARIANTS = new Set(['display', 'h1', 'h2', 'h3']);
const TITLED = new Set(['Callout', 'HtmlFrame', 'McpApp']);
const MAX_TITLE = 80;
/** Components looked at before giving up: a stub's title is not worth walking a huge surface. */
const MAX_VISITS = 200;

function textOf(surface: A2uiSurface, value: unknown): string {
    try {
        const v = evaluateDynamic(value, { dataModel: surface.dataModel, scope: '' });
        return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    } catch {
        return '';
    }
}

/** The first line without Markdown marks, shortened. */
function plainLine(text: string): string {
    const line = text.trim().split('\n')[0] ?? '';
    const plain = line.replace(/^#{1,6}\s+/, '').replaceAll('**', '').replaceAll('__', '').replaceAll('`', '').trim();
    return plain.length > MAX_TITLE ? `${plain.slice(0, MAX_TITLE - 1)}…` : plain;
}

function headingOf(surface: A2uiSurface, c: A2uiComponent): string {
    if (c.component === 'Text') {
        const text = textOf(surface, c.text);
        const heading = HEADING_VARIANTS.has(String(c.variant)) || text.trimStart().startsWith('#');
        return heading ? plainLine(text) : '';
    }
    return TITLED.has(c.component) ? plainLine(textOf(surface, c.title)) : '';
}

export function surfaceTitleOf(surface: A2uiSurface): string | null {
    const queue = ['root'];
    const seen = new Set<string>();
    let fallback = '';
    while (queue.length > 0 && seen.size < MAX_VISITS) {
        const id = queue.shift() as string;
        if (seen.has(id) || !Object.hasOwn(surface.components, id)) continue;
        seen.add(id);
        const c = surface.components[id];
        const title = headingOf(surface, c);
        if (title && c.component === 'Text') return title;
        if (title && !fallback) fallback = title;
        queue.push(...a2uiComponentReferences(c).map(r => r.id));
    }
    return fallback || null;
}

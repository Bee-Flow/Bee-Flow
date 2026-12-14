// The page's DOM written down as indented text, one line per element and text node, with the
// per-process counters renumbered and dates masked, so two runs of the same screen give the same
// text. Shared by the look regression test (src/test/appLookRegression.ts) and the screen
// tests' probe page (appRuntimeProbe.tsx), which keeps it as a test's baseline.

const REACT_ID = /«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/g;
/**
 * dnd-kit numbers its accessibility nodes (DndDescribedBy-<n>, DndLiveRegion-<n>) with a
 * counter per process, so the number depends on how many boards rendered earlier in the same
 * test file. They are renumbered per screen, per prefix, in order of appearance.
 */
const DND_KIT_ID = /\bDnd[A-Za-z]+-\d+\b/g;

/** `value` with every per-process counter in it renumbered through `ids` (one map per screen). */
function renumberIds(value: string, ids: Map<string, string>): string {
    const react = value.replace(REACT_ID, (m) => {
        if (!ids.has(m)) ids.set(m, `<id-${[...ids.keys()].filter((k) => !k.startsWith('dnd:')).length + 1}>`);
        return ids.get(m) as string;
    });
    return react.replace(DND_KIT_ID, (m) => {
        const key = `dnd:${m}`;
        if (!ids.has(key)) {
            const prefix = m.slice(0, m.lastIndexOf('-'));
            const taken = [...ids.keys()].filter((k) => k.startsWith(`dnd:${prefix}-`)).length;
            ids.set(key, `${prefix}-<${taken + 1}>`);
        }
        return ids.get(key) as string;
    });
}

/**
 * Dates and times as the runtime prints them depend on the time zone and locale of the
 * process running the test (a vitest worker cannot change either: worker threads never
 * re-run tzset, and the ICU locale is fixed at start), so they are masked. What is left
 * is where a date shows, not how the machine formats it.
 */
const DATE_TIME_PATTERNS: ReadonlyArray<[RegExp, string]> = [
    [/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?/g, '<datetime>'],
    [/\b\d{4}-\d{2}-\d{2}\b/g, '<date>'],
    [/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, '<date>'],
    [/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp]\.?[Mm]\.?)?/g, '<time>'],
];

function maskDates(text: string): string {
    let out = text;
    for (const [re, token] of DATE_TIME_PATTERNS) out = out.replace(re, token);
    return out;
}

function isDroppedClass(token: string): boolean {
    return token.startsWith('bfa-') || token.startsWith('u-');
}

/**
 * The inline declarations as the style attribute serialises them (the shorthands React
 * set, not jsdom's longhand expansion), one per property, sorted. A declaration never
 * holds a `;` outside a url() or a string here, and the runtime writes neither inline.
 */
function styleText(el: Element): string | null {
    const raw = el.getAttribute('style');
    if (!raw) return null;
    const decls = raw.split(';').map((d) => d.trim()).filter(Boolean).sort();
    return decls.length ? decls.join('; ') : null;
}

function attributeLines(el: Element, ids: Map<string, string>): string[] {
    const mapIds = (v: string) => renumberIds(v, ids);
    const out: string[] = [];
    const names = el.getAttributeNames().filter((n) => n !== 'class' && n !== 'style').sort();
    const classes = (el.getAttribute('class') || '').split(/\s+/).filter((t) => t && !isDroppedClass(t)).sort();
    if (classes.length) out.push(`class="${classes.join(' ')}"`);
    for (const n of names) out.push(`${n}="${maskDates(mapIds(el.getAttribute(n) ?? ''))}"`);
    const style = styleText(el);
    if (style) out.push(`style="${style}"`);
    return out;
}

function collapse(text: string): string {
    return maskDates(text.replace(/\s+/g, ' ').trim());
}

function walk(node: Node, depth: number, lines: string[], ids: Map<string, string>) {
    const pad = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
        const text = collapse(node.textContent || '');
        if (text) lines.push(`${pad}"${text}"`);
        return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const attrs = attributeLines(el, ids);
    lines.push(`${pad}<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`);
    if (tag === 'svg') return;
    for (const child of Array.from(el.childNodes)) walk(child, depth + 1, lines, ids);
}

/** The rendered DOM under `root` as indented text (see the header for what is normalised). */
export function describeDom(root: Element, ids: Map<string, string> = new Map()): string {
    const lines: string[] = [];
    for (const child of Array.from(root.childNodes)) walk(child, 0, lines, ids);
    return lines.join('\n');
}

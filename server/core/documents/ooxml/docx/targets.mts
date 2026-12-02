/**
 * Which paragraphs and tables a Word formatting operation changes, in the ref grammar of ./refs.mts:
 *
 *   refs: ["p:<id>", "p:<id>..p:<id>", "t2", "t2!A1:D1"]   paragraphs (a table or cells: their paragraphs)
 *   match: { style: "Normal" }       body paragraphs of that paragraph style (id or name)
 *   match: { heading: 2 | "any" }    body headings of that level, or all of them
 *   match: { all: true } | "all"     every body paragraph (tables and text boxes included)
 *
 * A `target` object holding these keys works too. The expansion is capped by
 * OFFICE_EDIT_MAX_TARGETS; a ref that names nothing refuses the operation.
 */
import type { DocxParagraph } from './model.mts';
import type { WordArgs } from './opArgs.mts';
import { cellParagraphs, resolveRefs } from './refs.mts';
import { headingLevel } from './styles.mts';
import { findStyle } from './styleSheet.mts';
import type { WordEditContext } from './formatContext.mts';
import { isInside, wChild } from './wordXml.mts';

type Source = Record<string, unknown>;

/** The keys that name targets: the operation's own, or those of its `target` object. */
export function targetSource(op: Record<string, unknown>): Source {
    const t = op.target;
    return t && typeof t === 'object' && !Array.isArray(t) ? { ...op, ...(t as Source) } : op;
}

const refsIn = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []);

function byRefs(ctx: WordEditContext, refs: unknown[], a: WordArgs): DocxParagraph[] | undefined {
    const r = resolveRefs(ctx.model, refs);
    if (r.unknown.length) return a.fail(`${r.problems[0] ?? `${r.unknown.join(', ')} names nothing in this document.`}`);
    const tables = r.tables.flatMap((n) => ctx.model.body.paragraphs.filter((p) => isInside(p.el, ctx.model.tables[n - 1])));
    return [...new Set([...r.paragraphs, ...cellParagraphs(ctx.model, r.cells), ...tables])];
}

function headingMatch(ctx: WordEditContext, level: unknown, a: WordArgs): DocxParagraph[] | undefined {
    const n = typeof level === 'string' && level !== 'any' ? Number(level) : level;
    if (n !== 'any' && !(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 9)) return a.fail('"match.heading" must be a level from 1 to 9, or "any".');
    return ctx.model.body.paragraphs.filter((p) => {
        const found = headingLevel(ctx.model.styles, p.styleId, wChild(p.el, 'pPr'));
        return found !== null && (n === 'any' || found === n);
    });
}

function styleMatch(ctx: WordEditContext, style: unknown, a: WordArgs): DocxParagraph[] | undefined {
    const entry = typeof style === 'string' ? findStyle(ctx.sheet, style, 'paragraph') : undefined;
    if (!entry) return a.fail(`there is no paragraph style ${JSON.stringify(style)}. Styles in use are in office_inspect view "styles".`);
    const fallback = ctx.model.styles.defaultParagraph;
    return ctx.model.body.paragraphs.filter((p) => (p.styleId ?? fallback) === entry.style.id);
}

function byMatch(ctx: WordEditContext, match: unknown, a: WordArgs): DocxParagraph[] | undefined {
    if (match === 'all') return ctx.model.body.paragraphs;
    const m = match && typeof match === 'object' && !Array.isArray(match) ? match as Source : null;
    if (!m) return a.fail('"match" must be {style}, {heading} or {all: true}.');
    if (m.all === true) return ctx.model.body.paragraphs;
    if (m.heading !== undefined) return headingMatch(ctx, m.heading, a);
    if (m.style !== undefined) return styleMatch(ctx, m.style, a);
    return a.fail('"match" must be {style}, {heading} or {all: true}.');
}

/**
 * The paragraphs an operation names; undefined after a refusal. With `all`, an operation that names
 * nothing changes every body paragraph.
 */
export function targetParagraphs(ctx: WordEditContext, a: WordArgs, options: { all?: boolean } = {}): DocxParagraph[] | undefined {
    const src = targetSource(a.op);
    let out: DocxParagraph[] | undefined;
    if (src.refs !== undefined && src.refs !== null) out = byRefs(ctx, refsIn(src.refs), a);
    else if (src.match !== undefined && src.match !== null) out = byMatch(ctx, src.match, a);
    else if (options.all) out = ctx.model.body.paragraphs;
    else return a.fail('name what to change: "refs" (["p:<id>"]) or "match" ({style}, {heading} or {all: true}).');
    const cap = ctx.limits.maxTargets;
    if (out && cap > 0 && out.length > cap) return a.fail(`it names ${out.length} paragraphs; one edit changes at most ${cap}. Narrow "refs" or "match".`);
    if (out && !out.length) return a.fail('it names no paragraph.');
    return out;
}

/** The 1-based body tables an operation names: refs ["t2", "t2!A1:B2"] (their tables) or tables: "all" | 2 | [1, 3]. */
export function targetTables(ctx: WordEditContext, a: WordArgs): number[] | undefined {
    const src = targetSource(a.op);
    const total = ctx.model.tables.length;
    if (!total) return a.fail('this document has no tables.');
    if (src.tables === 'all') return Array.from({ length: total }, (_, n) => n + 1);
    if (src.tables !== undefined && src.tables !== null) {
        const list = (Array.isArray(src.tables) ? src.tables : [src.tables]).map(Number);
        const bad = list.find((n) => !Number.isInteger(n) || n < 1 || n > total);
        return bad === undefined ? list : a.fail(`"tables" names table ${String(bad)}; this document has ${total}.`);
    }
    const r = resolveRefs(ctx.model, refsIn(src.refs));
    if (r.unknown.length) return a.fail(r.problems[0] ?? `${r.unknown.join(', ')} names no table.`);
    const out = [...new Set([...r.tables, ...r.cells.map((c) => c.table)])];
    return out.length ? out : a.fail('name the tables: refs:["t2"] or tables:"all".');
}

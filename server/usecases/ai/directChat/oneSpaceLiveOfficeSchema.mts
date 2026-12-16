/** Only narrow, declarative controls of the active editor can be addressed.
 * The operation schema validates a whole batch before its first receipt.
 * File handles, editor commands and the host's approval flag are never inputs. */
import { z } from 'zod';
import { pageLine } from '../../../core/conversation/oneSpacePage.mts';
import { reviewModes } from './oneSpaceExcelPlan.mts';
import { LIVE_TOOL_LIMIT } from './oneSpaceFlow.mts';

const unsafe = /[<>@\p{C}\u2028\u2029]|\/\/|\\\\|\b(?:https?:|ftp:|www\.|mailto:|data:|javascript:|vbscript:|blob:|file:|tel:)|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12,}|[A-Za-z0-9_-]{48,}/iu;
export const line = pageLine(500).refine(v => !unsafe.test(v.normalize('NFKC')));
const index = z.int().min(1).max(9999999);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const review = z.enum(reviewModes).optional().describe('Default direct. Request fresh review for an explicit human request or a specific risk of unintended loss.');
const query = line.max(100).optional();
const cell = z.union([z.string().max(500).refine(text => text === '' || line.safeParse(text).success), z.number()]);
function matrix(height: number, width: number, size: number) {
    return z.array(z.array(cell).min(1).max(width)).min(1).max(height)
        .refine(rows => !!rows.length && rows.length * rows[0].length <= size && rows.every(row => row.length === rows[0].length));
}

const ref = z.string().regex(/^[PT][1-9]\d{0,6}$/);
const paragraph = z.string().regex(/^P[1-9]\d{0,6}$/);
const table = z.string().regex(/^T[1-9]\d{0,6}$/);
const style = z.enum(['Normal', 'Title', 'Subtitle', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5',
    'Heading 6', 'Heading 7', 'Heading 8', 'Heading 9']);
const wordFormat = {
    bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional(),
    fontSize: z.int().min(6).max(72).optional(), color: color.optional(),
    align: z.enum(['left', 'center', 'right', 'justify']).optional(),
};
const list = { type: z.enum(['bullet', 'number']), items: z.array(line).min(1).max(20) };
const cells = { row: index, column: index, rows: matrix(600, 120, 3000) };
const series = { ref: paragraph, through: paragraph.optional() };
function withinRange({ ref, through }: { ref: string; through?: string }) {
    if (!through) return true;
    const distance = Number(through.slice(1)) - Number(ref.slice(1));
    return distance >= 0 && distance < 100;
}
const wordInspect = z.strictObject({
    mode: z.enum(['outline', 'read', 'find', 'table']).optional(),
    start: index.optional(), limit: z.int().min(1).max(20).optional(), query, ref: table.optional(),
    offset: z.int().min(0).max(32767).optional(),
}).refine(data => (data.mode === 'find') === !!data.query && (data.mode === 'table') === !!data.ref
    && (data.offset === undefined || (data.mode === 'read' && (data.limit ?? 1) === 1)));
const wordOperation = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('select'), review, ref, find: line.optional() }).refine(d => !d.find || d.ref.startsWith('P')),
    z.strictObject({ op: z.literal('selection'), review, text: line }),
    z.strictObject({ op: z.literal('replace'), review, ref: paragraph, find: line, text: line, all: z.boolean().optional() })
        .refine(d => d.find !== d.text),
    z.strictObject({ op: z.literal('write'), review, ref: paragraph, text: line }),
    z.strictObject({ op: z.literal('insert'), review, after: ref, text: line, style: style.optional() }),
    z.strictObject({ op: z.literal('append'), review, text: line, style: style.optional() }),
    z.strictObject({ op: z.literal('style'), review, ...series, style }).refine(withinRange),
    z.strictObject({ op: z.literal('format'), review, ...series, find: line.optional(), ...wordFormat })
        .refine(d => withinRange(d) && !(d.find && d.through) && Object.keys(d).some(k => Object.hasOwn(wordFormat, k))),
    z.strictObject({ op: z.literal('list'), review, after: ref.optional(), ...list }),
    z.strictObject({ op: z.literal('table'), review, after: ref.optional(), rows: matrix(20, 12, 100) }),
    z.strictObject({ op: z.literal('cells'), review, ref: table, ...cells })
        .refine(d => d.row + d.rows.length <= 10000000 && d.column + (d.rows[0]?.length ?? 0) <= 10000000),
]);
export const wordEdit = z.strictObject({ operations: z.array(wordOperation).min(1).max(LIVE_TOOL_LIMIT) });

const slide = index.optional();
const active = { slide, review };
const shapeTypes = ['text', 'rect', 'roundRect', 'ellipse', 'rightArrow', 'triangle', 'diamond'] as const;
const chartTypes = ['bar', 'column', 'line', 'pie'] as const;
const align = z.enum(['left', 'right', 'top', 'bottom', 'center', 'middle', 'distributeX', 'distributeY']);
const objects = z.array(index).min(2).max(24).refine(items => new Set(items).size === items.length);
const position = {
    x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(1).max(100), h: z.number().min(1).max(100),
};
const placement = z.strictObject(position).partial().shape;
const slideStyle = {
    bold: z.boolean().optional(), italic: z.boolean().optional(), size: z.int().min(8).max(96).optional(),
    color: color.optional(), fill: color.optional(), align: z.enum(['left', 'center', 'right']).optional(),
};
const multiline = z.string().max(500).refine(text => text.split('\n').length <= 16 && line.safeParse(text.replaceAll('\n', ' ')).success);
// Chart labels become literal cells in an embedded local workbook.
const chartLabel = line.max(80).refine(text => !/^\s*[=+\-@]/.test(text.normalize('NFKC')));
const chart = { labels: z.array(chartLabel).min(2).max(24), values: z.array(z.number().min(-1e12).max(1e12)).min(2).max(24), title: chartLabel.optional() };
const slideRows = matrix(12, 8, 96).refine(rows =>
    rows.some(row => row.some(v => String(v).trim())) && rows.every(row => row.every(v => typeof v === 'string' ? v.length <= 100 : Math.abs(v) <= 1e12)));
const add = { title: line.max(120).optional(), body: multiline.optional(), background: color.optional() };
function onSlide({ x = 8, y = 22, w = 84, h = 66 }: { x?: number; y?: number; w?: number; h?: number }, width = 1, height = 1) {
    return w >= width && h >= height && x + w <= 100 && y + h <= 100;
}
const powerpointInspect = z.strictObject({
    mode: z.enum(['slides', 'objects', 'text', 'find']).optional(), start: index.optional(), slide, object: index.optional(), query,
    offset: z.int().min(0).max(8192).optional(),
}).refine(({ mode, query, slide, object, offset }) => {
    if (offset !== undefined && (mode !== 'text' || !object)) return false;
    if (mode === 'find') return !!query && !slide;
    if (query) return false;
    return mode === 'text' || (!object && (mode === 'objects' || !slide));
});
const powerpointOperation = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('select'), review, slide: index, object: index.optional() }),
    z.strictObject({ op: z.literal('selection'), review, text: line }),
    z.strictObject({ op: z.literal('text'), ...active, object: index, text: multiline }),
    z.strictObject({ op: z.literal('replace'), ...active, object: index, find: line, replace: z.union([line, z.literal('')]) })
        .refine(d => d.find !== d.replace),
    z.strictObject({ op: z.literal('style'), ...active, object: index, ...slideStyle })
        .refine(d => Object.keys(d).some(k => Object.hasOwn(slideStyle, k))),
    z.strictObject({ op: z.literal('position'), ...active, object: index, ...position }).refine(onSlide),
    z.strictObject({ op: z.literal('arrange'), ...active, objects, align })
        .refine(d => !d.align.startsWith('distribute') || d.objects.length >= 3),
    z.strictObject({ op: z.literal('cells'), ...active, object: index, row: index, column: index, rows: slideRows }),
    z.strictObject({ op: z.literal('shape'), ...active, type: z.enum(shapeTypes), text: multiline.optional(), ...position, ...slideStyle })
        .refine(d => onSlide(d) && (!!d.text || (d.type !== 'text' && !Object.keys(d).some(k => k !== 'fill' && Object.hasOwn(slideStyle, k))))),
    z.strictObject({ op: z.literal('chart'), ...active, type: z.enum(chartTypes), ...chart, ...placement })
        .refine(d => d.labels.length === d.values.length && onSlide(d, 10, 8)
            && (d.type !== 'pie' || (d.values.every(n => n >= 0) && d.values.some(n => n > 0)))),
    z.strictObject({ op: z.literal('table'), ...active, rows: slideRows, ...placement })
        .refine(d => onSlide(d, 5 * (d.rows[0]?.length ?? 0), 3 * d.rows.length)),
    z.strictObject({ op: z.literal('background'), ...active, color }),
    z.strictObject({ op: z.literal('add'), ...active, ...add }),
]);
export const powerpointEdit = z.strictObject({ operations: z.array(powerpointOperation).min(1).max(LIVE_TOOL_LIMIT) });

export const editors = {
    word: {
        prefix: 'docx_', title: 'Word', inspect: wordInspect, ops: wordOperation.options.map(rule => rule.shape.op.value),
        fields: { ref, through: paragraph, after: ref, text: line, find: line, all: z.boolean(), style, ...wordFormat, ...list, ...cells },
    },
    powerpoint: {
        prefix: 'pptx_', title: 'PowerPoint', inspect: powerpointInspect, ops: powerpointOperation.options.map(rule => rule.shape.op.value),
        fields: { slide, object: index, text: multiline, find: line, replace: line, ...slideStyle, ...position, ...chart,
            type: z.enum([...shapeTypes, ...chartTypes]), rows: slideRows, ...add, objects, align, row: index, column: index },
    },
} as const;
export type Editor = keyof typeof editors;

/** Present a flat set of named operation fields, also for providers that
 * cannot render discriminated unions. Enforce each exact signature above. */
export function officeParameters(editor: Editor, inspect: boolean) {
    const config = editors[editor];
    const operation = z.strictObject(config.fields).partial().extend({ op: z.enum(config.ops), review });
    const batch = z.strictObject({ operations: z.array(operation).min(1).max(LIVE_TOOL_LIMIT) });
    const { $schema, ...schema } = z.toJSONSchema(inspect ? config.inspect : batch, { target: 'draft-7' });
    return schema;
}

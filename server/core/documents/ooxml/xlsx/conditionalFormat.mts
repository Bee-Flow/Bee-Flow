/**
 * add_conditional_format { sheet, range, kind, ... }: a rule Excel evaluates on every cell of
 * the range, added after the sheet's existing rules (their order and priorities stay):
 *
 *   dataBar     { color? }                          a bar in each cell, its length by value
 *   colorScale  { colors?: [low, high] | [low, mid, high] }   a fill from low to high values
 *   cellIs      { operator, value, value2?, fill?, fontColor?, bold? }   a look for matching
 *               cells, kept as a differential format (dxf) in styles.xml; without a look the
 *               light red fill with dark red text Excel offers first
 *
 * The rule gets the next priority after every rule already on the sheet.
 */
import { MAX_COL, MAX_ROW, rangeName, type CellRange } from './cellRef.mts';
import { XlsxArgError, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { rangeTarget } from './opTarget.mts';
import { prefixOf } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { sheetRef } from './sheetRef.mts';
import { argbOf } from './styleDerive.mts';
import { insertInOrder, WORKSHEET_ORDER } from './xmlOrder.mts';
import { attributeValue, descendants, escapeAttribute, escapeText } from '../xmlSpans.mts';

const KINDS = ['dataBar', 'colorScale', 'cellIs'];
const OPERATORS = ['greaterThan', 'lessThan', 'between', 'notBetween', 'equal', 'notEqual', 'greaterThanOrEqual', 'lessThanOrEqual'];

function color(value: unknown, fallback: string, what: string): string {
    if (value === undefined) return fallback;
    const argb = typeof value === 'string' ? argbOf(value) : null;
    if (!argb) throw new XlsxArgError(`The ${what} "${String(value)}" is not a colour I can use. Give it as #RRGGBB or a plain colour name.`);
    return argb;
}

/** A rule value as formula text: numbers as they are, "=…" as a formula, other text quoted. */
function operand(value: unknown, what: string): string {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && value.trim()) {
        const text = value.trim();
        if (text.startsWith('=')) return text.slice(1);
        return Number.isFinite(Number(text)) ? text : `"${text.split('"').join('""')}"`;
    }
    throw new XlsxArgError(`"${what}" must be a number, a text or a formula such as "=$B$1".`);
}

function dataBar(args: Record<string, unknown>, p: string): string {
    const c = color(args.color, 'FF638EC6', 'bar colour');
    return `<${p}dataBar><${p}cfvo type="min"/><${p}cfvo type="max"/><${p}color rgb="${c}"/></${p}dataBar>`;
}

function colorScale(args: Record<string, unknown>, p: string): string {
    const raw = args.colors === undefined ? ['#F8696B', '#FFEB84', '#63BE7B'] : args.colors;
    if (!Array.isArray(raw) || (raw.length !== 2 && raw.length !== 3)) throw new XlsxArgError('"colors" must be a list of two colours (low, high) or three (low, middle, high).');
    const colors = raw.map((c, k) => color(c, '', `colour ${k + 1}`));
    const cfvo = colors.length === 2 ? `<${p}cfvo type="min"/><${p}cfvo type="max"/>` : `<${p}cfvo type="min"/><${p}cfvo type="percentile" val="50"/><${p}cfvo type="max"/>`;
    return `<${p}colorScale>${cfvo}${colors.map((c) => `<${p}color rgb="${c}"/>`).join('')}</${p}colorScale>`;
}

function cellIsLook(ctx: XlsxEditContext, args: Record<string, unknown>): number {
    const book = ctx.requireStyles();
    const p = book.prefix;
    const plain = args.fill === undefined && args.fontColor === undefined && args.bold === undefined;
    const fontColor = plain ? 'FF9C0006' : args.fontColor === undefined ? '' : color(args.fontColor, '', 'font colour');
    const fill = plain ? 'FFFFC7CE' : args.fill === undefined ? '' : color(args.fill, '', 'fill colour');
    if (args.bold !== undefined && typeof args.bold !== 'boolean') throw new XlsxArgError('"bold" must be true or false.');
    const font = args.bold || fontColor ? `<${p}font>${args.bold ? `<${p}b/>` : ''}${fontColor ? `<${p}color rgb="${fontColor}"/>` : ''}</${p}font>` : '';
    const fillXml = fill ? `<${p}fill><${p}patternFill><${p}bgColor rgb="${fill}"/></${p}patternFill></${p}fill>` : '';
    return book.ensure('dxf', `<${p}dxf>${font}${fillXml}</${p}dxf>`);
}

function cellIsRule(ctx: XlsxEditContext, args: Record<string, unknown>, p: string, priority: number): { rule: string; words: string } {
    const operator = args.operator;
    if (typeof operator !== 'string' || !OPERATORS.includes(operator)) throw new XlsxArgError(`"operator" must be one of: ${OPERATORS.join(', ')}.`);
    const two = operator === 'between' || operator === 'notBetween';
    const values = [operand(args.value, 'value'), ...(two ? [operand(args.value2, 'value2')] : [])];
    const dxf = cellIsLook(ctx, args);
    const formulas = values.map((v) => `<${p}formula>${escapeText(v)}</${p}formula>`).join('');
    return { rule: `<${p}cfRule type="cellIs" dxfId="${dxf}" priority="${priority}" operator="${operator}">${formulas}</${p}cfRule>`, words: `${operator} ${values.join(' and ')}` };
}

/** The used part of a whole-column or whole-row range. */
function effective(range: CellRange, used: CellRange | null): CellRange {
    if (!used || (range.bottom !== MAX_ROW && range.right !== MAX_COL)) return range;
    return { ...range, bottom: Math.min(range.bottom, Math.max(used.bottom, range.top)), right: Math.min(range.right, Math.max(used.right, range.left)) };
}

export function addConditionalFormat(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const { entry, range: asked } = rangeTarget(ctx, args, 'add_conditional_format');
    const kind = args.kind;
    if (typeof kind !== 'string' || !KINDS.includes(kind)) throw new XlsxArgError(`"kind" must be one of: ${KINDS.join(', ')}.`);
    const head = sheetHead(ctx.draft.text(entry.part), entry.part);
    const scan = head.asScan();
    const p = prefixOf(scan);
    const priority = Math.max(0, ...[...descendants(scan.root, 'cfRule')].map((r) => Number(attributeValue(r, 'priority') ?? 0) || 0)) + 1;
    const whole = asked.bottom === MAX_ROW || asked.right === MAX_COL;
    const range = whole ? effective(asked, ctx.scan(entry.part, { shallow: true, wantRow: () => false }).used) : asked;
    let rule: string;
    let words: string = kind;
    if (kind === 'cellIs') ({ rule, words } = cellIsRule(ctx, args, p, priority));
    else rule = `<${p}cfRule type="${kind}" priority="${priority}">${kind === 'dataBar' ? dataBar(args, p) : colorScale(args, p)}</${p}cfRule>`;
    const xml = `<${p}conditionalFormatting sqref="${escapeAttribute(rangeName(range))}">${rule}</${p}conditionalFormatting>`;
    ctx.draft.splice(entry.part, head.toFull([insertInOrder(scan.source, scan.root, 'conditionalFormatting', xml, WORKSHEET_ORDER)]));
    const ref = sheetRef(entry.name, range);
    const what = kind === 'cellIs' ? `rule (${words})` : 'rule';
    return { summary: `Added a ${kind} ${what} to ${rangeName(range)} on "${entry.name}".`, refs: [ref], show: 'sheet', after: [`${ref} conditional ${words}`] };
}

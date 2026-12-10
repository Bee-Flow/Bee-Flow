/**
 * Table lookup (./tableLookup.mts), part three: how a table is described to a model.
 *
 * One line per table in the tool description (renderTableLine), its columns in the
 * order a model needs them: the key columns, the word-search columns, the derived
 * columns (values taken out of another column) and the details columns, then the
 * rest. Per column what the model cannot guess from a key: the label, the field's
 * own description, its unit, where a derived value comes from (and that an empty
 * one means "not found"), the table a relation points at, the options of a select
 * and, from a cached profile, the values of a yes/no column. Never a stored text
 * value: a description reaches the model without a Privacy Shield scan, so stored
 * values are only for `describe`, whose answer is scanned. Never a column the
 * reader may not read: the caller passes only the columns the reader may use.
 */

import {
    MAX_OPTION_CHARS, MAX_OPTIONS, MAX_TABLE_LINE_CHARS, SEARCH_FIELD_TYPES, columnField, fieldMapOf, hasColumn, isObj,
} from './tableLookupShape.mts';
import type { DerivedInfo, LookupField, LookupTableMeta, LookupTarget, TableProfile } from './tableLookupShape.mts';

export type ColumnDescription = {
    key: string; type: string; label?: string; flags: string[]; options?: string[];
    description?: string; unit?: string; derived?: string; points?: string;
};

/** What a description knows beyond the table itself. */
export type DescribeInfo = Pick<LookupTarget, 'related' | 'details' | 'derived'> & { profile?: TableProfile | null };

const MAX_FIELD_DESCRIPTION = 120;

/** How to use the ops and what derived values mean, one paragraph both lookup tools put in their prompt. */
export const LOOKUP_GUIDANCE = 'For a text value you are not sure is stored that way, search its words (an empty result lists the stored values that come closest) '
    + 'or call find_values and filter with the exact value it lists. For how many rows match, a count per group (group_by), or a sum, average, lowest or highest, '
    + 'use aggregate instead of reading rows; for the cheapest, largest or newest, sort with a limit. Ask only the fields the answer needs. '
    + 'describe tells what each column holds and its most common values. '
    + 'A column marked "derived" is taken out of other text by rules, and a row where the rules found nothing reads "null (not found)": '
    + 'an answer that rests only on a derived column may miss rows, so also search the words in the column it is taken from, and say so when it matters.';

export function optionValues(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    let chars = 0;
    for (const o of raw) {
        const v = isObj(o) ? (o.value ?? o.key ?? o.label) : o;
        if (v === null || v === undefined || typeof v === 'object') continue;
        const s = String(v).slice(0, 40);
        if (!s || out.includes(s)) continue;
        if (out.length >= MAX_OPTIONS || chars + s.length > MAX_OPTION_CHARS) break;
        out.push(s);
        chars += s.length + 1;
    }
    return out;
}

function indexedKeys(tableMeta: LookupTableMeta): Set<string> {
    const out = new Set<string>();
    const indexes = Array.isArray(tableMeta?.indexes) ? tableMeta.indexes : [];
    for (const idx of indexes) {
        const first = isObj(idx) && Array.isArray(idx.fields) ? idx.fields[0] : null;
        if (typeof first === 'string') out.add(first);
    }
    return out;
}

/** Where a derived value comes from, in a few words a model can act on. */
export function derivedText(info: DerivedInfo): string {
    const from = info.from ? ` ${info.from}` : ' other fields';
    switch (info.kind) {
        case 'regex': return `taken out of${from} by a pattern; empty = not found in the text`;
        case 'keywords': return `chosen from the words in${from}; empty = no word matched`;
        case 'split': return `a part of${from}; empty = no such part`;
        case 'map': return `the codes in${from} translated; empty = an unknown code`;
        case 'link': return `the row whose name is the value of${from}`;
        case 'code': return 'worked out by code from other fields; may be empty';
        case 'formula': return `split out of${from} by a formula; empty = not found in the text`;
        default: return 'worked out from other fields; may be empty';
    }
}

const textOf = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/** The few values a text column holds, when a cached profile knows them all. */
function profileValues(profile: TableProfile | null | undefined, key: string): string[] {
    const col = profile && profile.columns ? profile.columns[key] : undefined;
    if (!col || col.complete !== true || !Array.isArray(col.top)) return [];
    return optionValues(col.top.map((t) => t.value));
}

function flagsOf(field: LookupField, type: string, inIndex: boolean): string[] {
    const flags: string[] = [];
    if (field.fulltext === true && SEARCH_FIELD_TYPES.has(type)) flags.push('word search');
    if (field.indexed === true || field.unique === true || inIndex) flags.push('indexed');
    return flags;
}

/** The field's label when it says more than its key. */
function labelOf(key: string, field: LookupField): string {
    const named = typeof field.label === 'string' ? field.label : field.name;
    const raw = typeof named === 'string' ? named.trim() : '';
    return raw && raw !== key ? raw.slice(0, 60) : '';
}

/** A unit ("kg") or a currency ("EUR"): the field has one or the other, never both. */
function unitOf(field: LookupField): string {
    const d = field.display;
    return d ? textOf(d.unit || d.currency, 20) : '';
}

/** The table a relation points at, by name, when the target hands it over. */
function pointsOf(key: string, type: string, info: DescribeInfo): string {
    const related = type === 'relation' && info.related && Object.hasOwn(info.related, key) ? info.related[key] : null;
    if (!related) return '';
    const meta = related.tableMeta;
    return String(related.name || meta.name || meta['key'] || '').slice(0, 60);
}

function describeColumn(key: string, field: LookupField, inIndex: boolean, info: DescribeInfo): ColumnDescription {
    const type = typeof field.type === 'string' ? field.type : 'text';
    // Only values the author wrote (select options) or that hold nothing of a row (a
    // yes/no column). A stored text value never goes into a description: a description
    // reaches the model unscanned, and `describe` (whose answer is scanned) lists them.
    const options = (type === 'select' || type === 'multiselect') ? optionValues(field.options)
        : (type === 'bool' ? profileValues(info.profile, key) : []);
    const parts: Record<string, string> = {
        label: labelOf(key, field),
        description: textOf(field.description, MAX_FIELD_DESCRIPTION),
        unit: unitOf(field),
        derived: info.derived && Object.hasOwn(info.derived, key) ? derivedText(info.derived[key]) : '',
        points: pointsOf(key, type, info),
    };
    const kept = Object.fromEntries(Object.entries(parts).filter(([, v]) => v));
    return { key, type, ...kept, flags: flagsOf(field, type, inIndex), ...(options.length ? { options } : {}) };
}

/**
 * The order a model reads columns in: key columns, word-search columns, derived and
 * details columns, then the rest, each group in declared order.
 */
export function columnOrder(target: Pick<LookupTarget, 'tableMeta' | 'details' | 'derived'>, columns: string[]): string[] {
    const indexes = indexedKeys(target.tableMeta);
    const rank = (key: string): number => {
        const f = columnField(target, key);
        if (target.details && key.startsWith(`${target.details.prefix}.`)) return 2;
        if (!f) return 3;
        if (f.unique === true || f.indexed === true || indexes.has(key)) return 0;
        if (f.fulltext === true) return 1;
        if (target.derived && Object.hasOwn(target.derived, key)) return 2;
        return 3;
    };
    return columns.map((key, i) => ({ key, i, r: rank(key) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.key);
}

/** The readable columns of a table, as the model is told about them, in columnOrder. */
export function describeColumns(tableMeta: LookupTableMeta, columns: string[], info: DescribeInfo = {}): ColumnDescription[] {
    const fm = fieldMapOf(tableMeta);
    const indexes = indexedKeys(tableMeta);
    const target = { tableMeta, details: info.details, derived: info.derived };
    const out: ColumnDescription[] = [];
    for (const key of columnOrder(target, Array.isArray(columns) ? columns : [])) {
        const d = info.details;
        if (d && key.startsWith(`${d.prefix}.`)) {
            const f = fieldMapOf(d.tableMeta).get(key.slice(d.prefix.length + 1));
            if (hasColumn(f)) out.push(describeColumn(key, f as LookupField, false, { ...info, related: undefined, profile: null }));
            continue;
        }
        const f = fm.get(key);
        if (hasColumn(f)) out.push(describeColumn(key, f as LookupField, indexes.has(key), info));
    }
    return out;
}

export function columnText(c: ColumnDescription): string {
    const label = c.label ? ` "${c.label}"` : '';
    const bits = [c.points ? `relation to ${c.points}, filter with ${c.key}.<its column>` : c.type, ...(c.unit ? [`in ${c.unit}`] : []), ...c.flags].join(', ');
    const opts = c.options && c.options.length ? `: ${c.options.join('|')}` : '';
    const about = [c.description, c.derived ? `derived: ${c.derived}` : ''].filter(Boolean).join('; ');
    return `${c.key}${label} (${bits}${opts})${about ? ` — ${about}` : ''}`;
}

/**
 * One table in a tool description, at most MAX_TABLE_LINE_CHARS: its id and
 * name, then the columns until the budget runs out (`+N more columns`, which
 * `describe` lists), then the caller's own lines (whose rows it returns).
 */
export function renderTableLine(t: { id: string; name: string; description?: string; columns: ColumnDescription[]; lines?: string[] }): string {
    const head = `- id "${t.id}" — ${t.name}${t.description ? `: ${t.description}` : ''}`.slice(0, 300);
    const tail = (t.lines || []).map((l) => `\n  ${l}`).join('');
    const budget = MAX_TABLE_LINE_CHARS - head.length - tail.length - 60;
    const parts: string[] = [];
    let used = 0;
    for (const c of t.columns) {
        const text = columnText(c);
        if (used + text.length + 2 > budget) break;
        parts.push(text);
        used += text.length + 2;
    }
    const more = t.columns.length - parts.length;
    return `${head}\n  columns: ${parts.join(', ')}${more > 0 ? `, +${more} more columns (describe lists them all)` : ''}${tail}`;
}

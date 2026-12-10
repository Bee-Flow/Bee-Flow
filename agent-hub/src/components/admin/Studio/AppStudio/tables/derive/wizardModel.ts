/**
 * The "Split a column" wizard, the pure half: which fields can be split, the sample values with
 * how often each occurs, the proposal taken into the draft (its fields, with the options of a
 * choice field, and its rules), an "improve" answer taken as fallback rules, the columns of the
 * preview grid, where a found value sits in its text, and a rule said in plain words with the
 * fields' names instead of their keys.
 */
import type { DeriveProposal, SampleRow } from '@/api/studioDerive';
import type { TranslateFn } from '@/hooks/useTranslation';

import { hasColumn } from '../linkedFieldsModel';
import { addFieldToTable, deriveOf, ruleTargets, withFreshIds } from './deriveModel';
import type { DeriveKind, DeriveRule } from './deriveModel';
import type { ModelField, ModelTable } from '../tablesManagerModel';

/** The field types a column can be split from (what the proposal reads as text). */
const SPLITTABLE_TYPES = ['text', 'richtext', 'select'];
/** How many different values step 1 lists and the preview grid shows. */
const SAMPLE_VALUES = 20;
/** The most options a choice field takes (the data model's limit). */
const MAX_OPTIONS = 100;

/** Fields a person can split: stored text, long text and choice fields. */
export function splittableFields(table: ModelTable | null | undefined): ModelField[] {
    return (table?.fields || []).filter((f) => !!f.key && hasColumn(f) && SPLITTABLE_TYPES.includes(f.type || 'text'));
}

export interface SampleValue {
    value: string;
    count: number;
}

/**
 * Do the most frequent values each stand in one row (a description, a name)? A list of such
 * values would be as long as the table itself, so the wizard does not offer one.
 */
export function nearlyUnique(values: SampleValue[]): boolean {
    return values.length >= 10 && values.every((v) => v.count <= 1);
}

/** The `n` most frequent non-empty values of `from` in `rows`, with their counts (ties keep the order they came in). */
export function countValues(rows: SampleRow[], from: string, n = SAMPLE_VALUES): SampleValue[] {
    const counts = new Map<string, number>();
    for (const row of rows) {
        const v = row?.[from];
        if (v === null || v === undefined || typeof v === 'object') continue;
        const text = String(v);
        if (text.trim() === '') continue;
        counts.set(text, (counts.get(text) || 0) + 1);
    }
    return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, n);
}

/** The sample values as rows a try-out takes. */
export function rowsOfValues(values: SampleValue[], from: string): SampleRow[] {
    return values.map((v) => ({ [from]: v.value }));
}

// ── The proposal into the draft ──────────────────────────────────────────

const optionValue = (o: unknown): string => (o && typeof o === 'object' ? String((o as { value?: unknown }).value ?? '') : String(o ?? ''));

/** The fields of a proposal added to the table (with their options); keys the table has already are left alone. */
function addProposedFields(tables: ModelTable[], tableId: string, fields: DeriveProposal['fields']): ModelTable[] {
    let next = tables;
    for (const f of fields || []) {
        const table = next.find((tb) => tb.id === tableId);
        if ((table?.fields || []).some((x) => x.key === f.key)) continue;
        const added = addFieldToTable(next, tableId, { name: f.name || f.key, type: f.type, key: f.key });
        next = added.tables;
        if (added.field && Array.isArray(f.options) && (f.type === 'select' || f.type === 'multiselect')) {
            const id = added.field.id;
            next = next.map((tb) => (tb.id !== tableId ? tb : { ...tb, fields: (tb.fields || []).map((x) => (x.id === id ? { ...x, options: f.options?.slice(0, MAX_OPTIONS) } : x)) }));
        }
    }
    return next;
}

/**
 * A proposal taken: its fields join the table, its rules come after the wizard's (each with an id
 * of its own). A rule for a field the wizard's rules fill already runs only where they found
 * nothing, so a second answer never overwrites the first.
 */
export function takeProposal(tables: ModelTable[], tableId: string, rules: DeriveRule[], proposal: DeriveProposal): { tables: ModelTable[]; rules: DeriveRule[] } {
    const next = addProposedFields(tables, tableId, proposal.fields);
    const holder = next.find((tb) => tb.id === tableId);
    const filled = new Set(rules.flatMap(ruleTargets));
    const incoming = (proposal.rules || []).map((r) => {
        const key = r.target;
        return key && filled.has(key) && !r.when && r.kind !== 'code' ? { ...r, when: { field: key, op: 'isNull' as const } } : r;
    });
    return { tables: next, rules: [...rules, ...withFreshIds(incoming, [...deriveOf(holder), ...rules])] };
}

/**
 * An "improve" answer for the field `key`: its rules for that field run only where the rules
 * before them found nothing (`when` the field is empty), after the field's last rule. Rules for
 * other fields are not taken.
 */
export function takeRefinement(tables: ModelTable[], tableId: string, rules: DeriveRule[], key: string, proposal: DeriveProposal): { tables: ModelTable[]; rules: DeriveRule[] } {
    const extra = (proposal.rules || []).filter((r) => ruleTargets(r).includes(key) && r.kind !== 'code');
    if (!extra.length) return { tables, rules };
    const holder = tables.find((tb) => tb.id === tableId);
    const fallbacks = withFreshIds(extra.map((r) => ({ ...r, when: { field: key, op: 'isNull' as const } })), [...deriveOf(holder), ...rules]);
    const last = rules.reduce((at, r, i) => (ruleTargets(r).includes(key) ? i : at), rules.length - 1);
    return { tables, rules: [...rules.slice(0, last + 1), ...fallbacks, ...rules.slice(last + 1)] };
}

/** The values a keywords or map rule gives: each case's value, each label, and `otherwise`. */
function choicesOf(rule: DeriveRule): string[] {
    const out: string[] = [];
    const add = (v: unknown) => { if (v !== null && v !== undefined && String(v).trim() !== '') out.push(String(v)); };
    if (rule.kind === 'keywords') for (const c of rule.cases || []) add(c?.value);
    if (rule.kind === 'map') for (const label of Object.values(rule.values || {})) add(label);
    if (rule.kind === 'keywords' || rule.kind === 'map') add(rule.otherwise);
    return out;
}

/**
 * Choice fields filled by keywords or map rules get the values those rules give as options (a
 * value outside the options would not fit the field). Options already there stay, in their order.
 */
export function withChoiceOptions(table: ModelTable, rules: DeriveRule[]): ModelTable {
    const wanted = new Map<string, string[]>();
    for (const rule of rules) for (const key of ruleTargets(rule)) wanted.set(key, [...(wanted.get(key) || []), ...choicesOf(rule)]);
    let changed = false;
    const fields = (table.fields || []).map((f) => {
        if ((f.type !== 'select' && f.type !== 'multiselect') || !wanted.has(f.key as string)) return f;
        const options = Array.isArray(f.options) ? [...f.options] : [];
        const have = new Set(options.map(optionValue));
        for (const v of wanted.get(f.key as string) || []) {
            if (have.has(v) || options.length >= MAX_OPTIONS) continue;
            have.add(v);
            options.push(v);
        }
        if (options.length === (f.options || []).length) return f;
        changed = true;
        return { ...f, options };
    });
    return changed ? { ...table, fields } : table;
}

// ── The preview grid ──────────────────────────────────────────────────────

export interface FieldColumn {
    key: string;
    name: string;
    type: string;
    /** The wizard's rules that fill it, in order. */
    rules: DeriveRule[];
}

/** One column per field the wizard's rules fill, in the order of their first rule, by the field's name. */
export function fieldColumns(table: ModelTable | null | undefined, rules: DeriveRule[]): FieldColumn[] {
    const byKey = new Map((table?.fields || []).map((f) => [f.key, f]));
    const out: FieldColumn[] = [];
    for (const rule of rules) {
        for (const key of ruleTargets(rule)) {
            const have = out.find((c) => c.key === key);
            if (have) { have.rules.push(rule); continue; }
            const field = byKey.get(key);
            out.push({ key, name: field?.name || key, type: field?.type || 'text', rules: [rule] });
        }
    }
    return out;
}

export interface TextPart {
    text: string;
    hit: boolean;
}

/** `text` cut into parts, the first place each found value occurs in it marked (upper and lower case alike). */
const isDigitChar = (ch: string | undefined): boolean => !!ch && ch >= '0' && ch <= '9';
const isWordChar = (ch: string | undefined): boolean => !!ch && (isDigitChar(ch) || ch.toLowerCase() !== ch.toUpperCase());

/**
 * Where `needle` stands in `text` as a value of its own: not inside a longer number or word
 * ("2" in "2POL", not in "310.02"). A number may have a unit right after it. Else the first place.
 */
function bestAt(text: string, needle: string): number {
    const numeric = isDigitChar(needle[0]) && isDigitChar(needle[needle.length - 1]);
    let first = -1;
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
        if (first < 0) first = at;
        const before = text[at - 1];
        const after = text[at + needle.length];
        const startOk = !isWordChar(before) && !(numeric && (before === '.' || before === ','));
        const endOk = numeric ? !isDigitChar(after) && !((after === '.' || after === ',') && isDigitChar(text[at + needle.length + 1])) : !isWordChar(after);
        if (startOk && endOk) return at;
    }
    return first;
}

export function highlightParts(text: string, found: unknown[]): TextPart[] {
    const lower = text.toLowerCase();
    const spans: Array<[number, number]> = [];
    for (const v of found) {
        if (v === null || v === undefined || typeof v === 'object' || typeof v === 'boolean') continue;
        const needle = String(v).toLowerCase();
        if (!needle.trim()) continue;
        const at = bestAt(lower, needle);
        if (at >= 0) spans.push([at, at + needle.length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const parts: TextPart[] = [];
    let pos = 0;
    for (const [start, end] of spans) {
        if (start < pos) continue;
        if (start > pos) parts.push({ text: text.slice(pos, start), hit: false });
        parts.push({ text: text.slice(start, end), hit: true });
        pos = end;
    }
    if (pos < text.length) parts.push({ text: text.slice(pos), hit: false });
    return parts;
}

// ── Plain words ───────────────────────────────────────────────────────────

/** The kinds in the words a person picks them by. */
export function kindChoice(kind: DeriveKind, t: TranslateFn): string {
    switch (kind) {
        case 'regex': return t('studio_derive.choice_regex', 'Find a number or code in the text');
        case 'keywords': return t('studio_derive.choice_keywords', 'Choose a label when these words appear');
        case 'split': return t('studio_derive.choice_split', 'Take one part of the text');
        case 'map': return t('studio_derive.choice_map', 'Translate codes into labels');
        case 'expr': return t('studio_derive.choice_expr', 'Work it out with a formula');
        case 'code': return t('studio_derive.choice_code', 'Work it out with a script');
        case 'formula': return t('studio_derive.choice_formula', 'Split it with a formula');
        default: return t('studio_derive.choice_link', 'Link to a row of another table');
    }
}

/** The kinds offered first, and the ones behind "Advanced". */
export const PLAIN_KINDS: DeriveKind[] = ['regex', 'keywords', 'split', 'map'];
export const ADVANCED_KINDS: DeriveKind[] = ['expr', 'formula', 'code'];

const SAID_KINDS: string[] = [...PLAIN_KINDS, ...ADVANCED_KINDS, 'link'];

/**
 * A rule the proposal left out, in the UI's own words: "Speeds: Find a number or code in the
 * text". The server's reason is an English sentence, so it is not shown; the field (by its name,
 * from the table or the proposal's new fields) and the kind say which rule it was.
 */
export function droppedLine(d: NonNullable<DeriveProposal['dropped']>[number], table: ModelTable | null | undefined, proposed: DeriveProposal['fields'] | undefined, t: TranslateFn): string {
    if (!d.target) return t('studio_derive.dropped_no_field', 'A rule without a field to fill');
    const field = (table?.fields || []).find((x) => x.key === d.target)?.name || (proposed || []).find((x) => x.key === d.target)?.name || d.target;
    const how = d.kind && SAID_KINDS.includes(d.kind) ? kindChoice(d.kind as DeriveKind, t) : t('studio_derive.dropped_other_kind', 'a kind of rule the wizard does not make');
    return t('studio_derive.dropped_line', '{field}: {how}', { field, how });
}

/** "Size: a number or code found in Description", by the fields' names. */
export function ruleLine(rule: DeriveRule, table: ModelTable | null | undefined, t: TranslateFn): string {
    const nameOf = (key: string) => (table?.fields || []).find((f) => f.key === key)?.name || key;
    const fields = ruleTargets(rule).map(nameOf).join(', ') || '…';
    const from = rule.from ? nameOf(rule.from) : '';
    switch (rule.kind) {
        case 'regex': return t('studio_derive.line_regex', '{fields}: found in {from}', { fields, from });
        case 'keywords': return t('studio_derive.line_keywords', '{fields}: chosen by the words in {from}', { fields, from });
        case 'split': return t('studio_derive.line_split', '{fields}: one part of {from}', { fields, from });
        case 'map': return t('studio_derive.line_map', '{fields}: the codes in {from} translated', { fields, from });
        case 'link': return t('studio_derive.line_link', '{fields}: the row of the other table that holds {from}', { fields, from });
        case 'formula': return t('studio_derive.line_split_formula', '{fields}: split out of {from} by a formula', { fields, from });
        default: return from
            ? t('studio_derive.line_formula_from', '{fields}: worked out from {from}', { fields, from })
            : t('studio_derive.line_formula', '{fields}: worked out from the row', { fields });
    }
}

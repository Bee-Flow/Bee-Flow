/**
 * Derived fields of a table (`table.derive`), the pure half: the rule list on a
 * table, the one-line summary of a rule card, what an incomplete rule still
 * needs, the text forms the editors use, and the model changes the "Split a
 * column" wizard makes (a new field, a new linked table with its relation and
 * link rule). The server (appStudio/derive) has the last word on every rule.
 */
import type { DeriveKind, DeriveRule, SampleRow } from '@/api/studioDerive';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';

import { addRelation } from '../relationOps';
import { hasColumn } from '../linkedFieldsModel';
import { newFieldId, slugifyKey } from '../TableDesigner';
import { newTableId, uniqueTableKey } from '../tablesManagerModel';
import type { ModelField, ModelTable } from '../tablesManagerModel';

export type { DeriveRule, DeriveKind } from '@/api/studioDerive';

/** What opens the "Split a column" wizard. */
export interface SplitRequest {
    tableId: string;
    /** The field to split, when the caller knows it (the import's "Split…"). */
    from?: string;
    /** Rows from the import's file sample, by field key; else stored rows are read. */
    rows?: SampleRow[] | null;
}

/** Opens the wizard (threaded from the tables manager down to the import set-up). */
export type OpenSplit = (request: SplitRequest) => void;

export const MAX_DERIVE_RULES = 40;
/** How many distinct sample values the wizard shows and previews. */
export const SAMPLE_VALUES = 20;

/** The kinds a person adds by hand; 'link' is made by the wizard's last step. */
export const HAND_KINDS: DeriveKind[] = ['regex', 'keywords', 'split', 'map', 'expr', 'code'];

/** The field types a new target field may take. */
export const TARGET_TYPES = ['text', 'number', 'bool', 'date', 'select'] as const;

/** t() when the caller has one, the English default otherwise (tests, non-React callers). */
const tr = (t: TranslateFn | undefined, key: string, en: string, params?: TranslateParams) => (t
    ? t(key, en, params)
    : en.replace(/\{(\w+)\}/g, (m, name: string) => (params && name in params ? String(params[name]) : m)));

export function kindLabel(kind: DeriveKind, t?: TranslateFn): string {
    switch (kind) {
        case 'regex': return tr(t, 'studio_derive.kind_regex', 'pattern');
        case 'keywords': return tr(t, 'studio_derive.kind_keywords', 'keywords');
        case 'split': return tr(t, 'studio_derive.kind_split', 'split');
        case 'map': return tr(t, 'studio_derive.kind_map', 'code list');
        case 'expr': return tr(t, 'studio_derive.kind_expr', 'expression');
        case 'code': return tr(t, 'studio_derive.kind_code', 'code');
        default: return tr(t, 'studio_derive.kind_link', 'linked table');
    }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The table's rules, in order (an absent or broken value reads as none). */
export function deriveOf(table: ModelTable | null | undefined): DeriveRule[] {
    const list = table?.derive;
    return Array.isArray(list) ? list.filter((r): r is DeriveRule => isRecord(r) && typeof r.kind === 'string') : [];
}

/** The table with its rules replaced; an empty list removes the key, so the table stays as it was stored. */
export function withDerive(table: ModelTable, rules: DeriveRule[]): ModelTable {
    const { derive: _drop, ...rest } = table;
    return rules.length ? { ...rest, derive: rules } : rest;
}

/** Did the rules of a table change against its saved copy? */
export function deriveChanged(draft: ModelTable | null | undefined, saved: ModelTable | null | undefined): boolean {
    return JSON.stringify(deriveOf(draft)) !== JSON.stringify(deriveOf(saved));
}

/** The fields a rule writes. */
export function ruleTargets(rule: DeriveRule): string[] {
    if (rule.kind === 'code') return Array.isArray(rule.targets) ? rule.targets.filter(Boolean) : [];
    return rule.target ? [rule.target] : [];
}

/** Every field a table's rules write, in rule order, once each. */
export function derivedFieldKeys(rules: DeriveRule[]): string[] {
    const out: string[] = [];
    for (const r of rules) for (const k of ruleTargets(r)) if (!out.includes(k)) out.push(k);
    return out;
}

function randId(): string {
    let s = '';
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- a local id for a rule in the draft model, not a secret or a token
    while (s.length < 8) s += Math.floor(Math.random() * 36).toString(36);
    return s.slice(0, 8);
}
export function newRuleId(): string { return `dr_${randId()}`; }

/** A rule of `kind` with the inputs it needs, still empty. */
export function newRule(kind: DeriveKind, from: string, target = ''): DeriveRule {
    const base: DeriveRule = { id: newRuleId(), kind, from, ...(kind === 'code' ? {} : { target }) };
    switch (kind) {
        case 'regex': return { ...base, patterns: [''], group: 1 };
        case 'keywords': return { ...base, cases: [{ value: '', patterns: [''] }] };
        case 'split': return { ...base, separator: ' ', position: 0, trim: true };
        case 'map': return { ...base, values: {} };
        case 'expr': return { ...base, expr: '' };
        case 'code': return { ...base, code: 'function derive(row) {\n    return {};\n}', targets: target ? [target] : [] };
        default: return base;
    }
}

/** "category ← keywords from description": the one line of a rule card. */
export function ruleSummary(rule: DeriveRule, t?: TranslateFn): string {
    const targets = ruleTargets(rule).join(', ') || '…';
    const kind = kindLabel(rule.kind, t);
    return rule.from
        ? tr(t, 'studio_derive.summary_from', '{targets} ← {kind} from {from}', { targets, kind, from: rule.from })
        : tr(t, 'studio_derive.summary', '{targets} ← {kind}', { targets, kind });
}

const filled = (list: unknown): list is string[] => Array.isArray(list) && list.some((p) => typeof p === 'string' && p.trim() !== '');

type KindCheck = (rule: DeriveRule, t?: TranslateFn) => string[];

function keywordProblems(rule: DeriveRule, t?: TranslateFn): string[] {
    const cases = Array.isArray(rule.cases) ? rule.cases : [];
    if (!cases.length) return [tr(t, 'studio_derive.need_case', 'Add at least one value with its words.')];
    return cases.some((c) => String(c?.value ?? '').trim() === '' || !filled(c?.patterns))
        ? [tr(t, 'studio_derive.case_incomplete', 'Every value needs a name and at least one word or pattern.')]
        : [];
}

function splitProblems(rule: DeriveRule, t?: TranslateFn): string[] {
    const out: string[] = [];
    if (!rule.separator) out.push(tr(t, 'studio_derive.need_separator', 'Say what separates the parts.'));
    if (!Number.isInteger(rule.position)) out.push(tr(t, 'studio_derive.need_position', 'Say which part to take.'));
    return out;
}

const KIND_CHECKS: Record<DeriveKind, KindCheck> = {
    regex: (rule, t) => (filled(rule.patterns) ? [] : [tr(t, 'studio_derive.need_pattern', 'Add at least one pattern.')]),
    keywords: keywordProblems,
    split: splitProblems,
    map: (rule, t) => (isRecord(rule.values) && Object.keys(rule.values).length ? [] : [tr(t, 'studio_derive.need_values', 'Add at least one code with its label.')]),
    expr: (rule, t) => (rule.expr?.trim() ? [] : [tr(t, 'studio_derive.need_expr', 'Write the expression.')]),
    code: (rule, t) => (rule.code?.trim() ? [] : [tr(t, 'studio_derive.need_code', 'Write the code.')]),
    link: (rule, t) => (rule.table && rule.matchField ? [] : [tr(t, 'studio_derive.need_link', 'Pick the linked table and its field.')]),
};

/**
 * What an incomplete rule still needs, as sentences (empty when it can run).
 * `fields` are the table's fields, to check that the source and the targets exist.
 */
export function ruleProblems(rule: DeriveRule, fields: ModelField[], t?: TranslateFn): string[] {
    const keys = new Set(fields.map((f) => f.key));
    const out: string[] = [];
    const needsFrom = rule.kind !== 'expr' && rule.kind !== 'code';
    if (needsFrom && !rule.from) out.push(tr(t, 'studio_derive.need_from', 'Pick the field to read from.'));
    else if (rule.from && !keys.has(rule.from)) out.push(tr(t, 'studio_derive.from_missing', 'The field {key} is not on this table.', { key: rule.from }));
    const targets = ruleTargets(rule);
    if (!targets.length) out.push(tr(t, 'studio_derive.need_target', 'Pick the field to fill.'));
    for (const k of targets) if (!keys.has(k)) out.push(tr(t, 'studio_derive.target_missing', 'The field {key} is not on this table.', { key: k }));
    return [...out, ...(KIND_CHECKS[rule.kind]?.(rule, t) ?? [])];
}

/** Fields a rule may read (every field with a stored column). */
export function sourceFields(table: ModelTable | null | undefined): ModelField[] {
    return (table?.fields || []).filter((f) => !!f.key && hasColumn(f) && f.type !== 'relation');
}

/** Fields a rule may fill: stored, not computed, not an autonumber or a file. */
export function targetFields(table: ModelTable | null | undefined): ModelField[] {
    const skip = new Set(['computed', 'autonumber', 'file', 'json', 'user', 'multiselect']);
    return (table?.fields || []).filter((f) => !!f.key && hasColumn(f) && !skip.has(f.type || 'text'));
}

// ── Text forms of the list inputs ─────────────────────────────────────────

/** One pattern per line. */
export function patternsFromText(text: string): string[] {
    return text.split('\n').map((l) => l.trim()).filter(Boolean);
}
export function textFromPatterns(patterns: string[] | undefined): string {
    return (patterns || []).join('\n');
}

/** "code = label", one per line; a line without '=' maps the code to itself. */
export function mapFromText(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of text.split('\n')) {
        const at = line.indexOf('=');
        const code = (at < 0 ? line : line.slice(0, at)).trim();
        if (!code) continue;
        out[code] = (at < 0 ? code : line.slice(at + 1)).trim();
    }
    return out;
}
export function textFromMap(values: Record<string, string> | undefined): string {
    return Object.entries(values || {}).map(([k, v]) => `${k} = ${v}`).join('\n');
}

// ── Samples ───────────────────────────────────────────────────────────────

/** Up to `n` rows whose `from` value differs, empty values left out. */
export function distinctRows(rows: SampleRow[], from: string, n = SAMPLE_VALUES): SampleRow[] {
    const seen = new Set<string>();
    const out: SampleRow[] = [];
    for (const row of rows) {
        const v = row?.[from];
        if (v === null || v === undefined || String(v).trim() === '') continue;
        const k = String(v);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(row);
        if (out.length >= n) break;
    }
    return out;
}

/** Rows typed by hand: one value per line. */
export function rowsFromLines(text: string, from: string): SampleRow[] {
    return text.split('\n').map((l) => l.trim()).filter(Boolean).map((v) => ({ [from]: v }));
}

/** 0.873 → "87%". */
export function fillPercent(share: number | undefined): string {
    if (typeof share !== 'number' || !Number.isFinite(share)) return '–';
    return `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
}

// ── Model changes the wizard makes ───────────────────────────────────────

function freeFieldKey(table: ModelTable, name: string): string {
    const base = slugifyKey(name);
    const used = new Set((table.fields || []).map((f) => f.key));
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base}_${n}`)) n += 1;
    return `${base}_${n}`;
}

/** Adds a field (name + type) to a table; returns the new tables and the field. */
export function addFieldToTable(tables: ModelTable[], tableId: string, spec: { name: string; type: string; key?: string }): { tables: ModelTable[]; field: ModelField | null } {
    const table = tables.find((tb) => tb.id === tableId);
    if (!table || !spec.name.trim()) return { tables, field: null };
    const key = spec.key && !(table.fields || []).some((f) => f.key === spec.key) ? spec.key : freeFieldKey(table, spec.name);
    const field: ModelField = { id: newFieldId(), key, name: spec.name.trim(), type: spec.type || 'text', required: false, unique: false };
    if (field.type === 'select') field.options = [];
    return { tables: tables.map((tb) => (tb.id === tableId ? { ...tb, fields: [...(tb.fields || []), field] } : tb)), field };
}

export interface LinkedTablePlan {
    /** The table that holds the values now (gets the relation field and the rule). */
    tableId: string;
    /** The field whose distinct values become rows of the new table. */
    from: string;
    /** Name of the new table. */
    tableName: string;
}

export interface LinkedTableResult {
    tables: ModelTable[];
    table?: ModelTable;
    relationField?: ModelField;
    rule?: DeriveRule;
    error?: string;
}

/**
 * A new table for the distinct values of `from`: a table with one text field, a
 * single relation field on the table that holds `from`, and the link rule that
 * fills that relation from the value (creating the row when it is new). The
 * rule is NOT added to the table here: the caller puts it after the rules whose
 * target it reads.
 */
export function buildLinkedTable(tables: ModelTable[], plan: LinkedTablePlan, t?: TranslateFn): LinkedTableResult {
    const holder = tables.find((tb) => tb.id === plan.tableId);
    const name = plan.tableName.trim();
    if (!holder) return { tables, error: tr(t, 'studio_apps_tables.relations.table_gone', 'That table is gone — reopen the designer.') };
    if (!name) return { tables, error: tr(t, 'studio_derive.need_table_name', 'Give the new table a name.') };
    const source = (holder.fields || []).find((f) => f.key === plan.from);
    const textField: ModelField = { id: newFieldId(), key: 'name', name: source?.name || plan.from, type: 'text', required: true, unique: true };
    const table: ModelTable = { id: newTableId(), key: uniqueTableKey(name, tables), name, fields: [textField] };
    const linked = addRelation([...tables, table], { fromTableId: holder.id, toTableId: table.id }, t as TranslateFn);
    if (linked.error) return { tables, error: linked.error };
    const nextHolder = linked.tables.find((tb) => tb.id === holder.id);
    const relationField = nextHolder?.fields?.at(-1);
    if (!relationField?.key) return { tables, error: tr(t, 'studio_apps_tables.relations.table_gone', 'That table is gone — reopen the designer.') };
    const rule: DeriveRule = {
        id: newRuleId(), kind: 'link', from: plan.from, target: relationField.key,
        table: table.id, matchField: textField.key as string, create: true,
    };
    return { tables: linked.tables, table, relationField, rule };
}

// ── Review ────────────────────────────────────────────────────────────────

export interface ModelChanges {
    newTables: ModelTable[];
    newFields: Array<{ table: ModelTable; field: ModelField }>;
    newRelations: Array<{ table: ModelTable; field: ModelField; target: ModelTable | null }>;
    newRules: DeriveRule[];
}

/** What a wizard draft adds to the model: tables, fields, relations and rules. */
export function modelChanges(before: ModelTable[], after: ModelTable[], tableId: string): ModelChanges {
    const beforeById = new Map(before.map((tb) => [tb.id, tb]));
    const afterById = new Map(after.map((tb) => [tb.id, tb]));
    const out: ModelChanges = { newTables: [], newFields: [], newRelations: [], newRules: [] };
    for (const table of after) {
        const old = beforeById.get(table.id);
        if (!old) { out.newTables.push(table); continue; }
        const oldIds = new Set((old.fields || []).map((f) => f.id));
        for (const field of table.fields || []) {
            if (oldIds.has(field.id)) continue;
            if (field.type === 'relation') out.newRelations.push({ table, field, target: afterById.get(field.relation?.table as string) || null });
            else out.newFields.push({ table, field });
        }
    }
    const oldRuleIds = new Set(deriveOf(beforeById.get(tableId)).map((r) => r.id));
    out.newRules = deriveOf(afterById.get(tableId)).filter((r) => !oldRuleIds.has(r.id));
    return out;
}

/** Move the rule at `index` by `delta` places (a rule reads the targets of the rules before it). */
export function moveRule(rules: DeriveRule[], index: number, delta: number): DeriveRule[] {
    const to = index + delta;
    if (index < 0 || index >= rules.length || to < 0 || to >= rules.length) return rules;
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    next.splice(to, 0, rule);
    return next;
}

/** Fields whose values can become rows of a linked table: text and choice fields. */
export function linkableKeys(table: ModelTable | null | undefined, keys: string[]): string[] {
    const byKey = new Map((table?.fields || []).map((f) => [f.key, f]));
    return keys.filter((k, i) => keys.indexOf(k) === i && ['text', 'select'].includes(byKey.get(k)?.type || ''));
}

/** Rules whose id is already taken on the table get a fresh one. */
export function withFreshIds(rules: DeriveRule[], taken: DeriveRule[]): DeriveRule[] {
    const used = new Set(taken.map((r) => r.id));
    return rules.map((r) => {
        const id = r.id && !used.has(r.id) ? r.id : newRuleId();
        used.add(id);
        return { ...r, id };
    });
}

/**
 * The wizard's result: the draft tables (with the fields it made), the table's rules
 * followed by the new ones, and for every value ticked in "where the values go" a new
 * linked table with its relation and a link rule after the rules it reads.
 */
export function applyWizard(tables: ModelTable[], tableId: string, rules: DeriveRule[], links: Record<string, string>, t?: TranslateFn): { tables: ModelTable[]; error?: string } {
    let next = tables;
    const linkRules: DeriveRule[] = [];
    for (const [from, tableName] of Object.entries(links)) {
        const res = buildLinkedTable(next, { tableId, from, tableName }, t);
        if (res.error || !res.rule) return { tables, error: res.error };
        next = res.tables;
        linkRules.push(res.rule);
    }
    const holder = next.find((tb) => tb.id === tableId);
    if (!holder) return { tables, error: tr(t, 'studio_apps_tables.relations.table_gone', 'That table is gone — reopen the designer.') };
    const all = [...deriveOf(holder), ...withFreshIds([...rules, ...linkRules], deriveOf(holder))];
    if (all.length > MAX_DERIVE_RULES) return { tables, error: tr(t, 'studio_derive.too_many', 'A table holds at most {n} rules.', { n: MAX_DERIVE_RULES }) };
    return { tables: next.map((tb) => (tb.id === tableId ? withDerive(tb, all) : tb)) };
}

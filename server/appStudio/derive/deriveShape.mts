/**
 * DERIVE RULES of an app table (`model.tables[].derive`): the shape and its limits.
 *
 * An ordered list of rules that compute field values from other fields of the same row. They run
 * on every write of a row that sets a field they read (deriveSync.mts: the record API, steps,
 * imports, connector syncs), in the mailbox import's preview and dry run, and in a backfill over
 * the rows already stored (deriveBackfill.mts). The targets are ordinary stored fields.
 *
 *   { id: 'dr_ab12cd', target: 'speeds', from: 'description', kind: 'regex', patterns: ['(\\d+)\\s?SPD'] }
 *
 * A `formula` rule splits one field into several in one formula of the expression language
 * (shared/expr): `value` is the text of `from`, `row` the row, and the formula gives an object with
 * a value per target, e.g. `{ maker: word(value, 1), current: unit(value, "A") }` (deriveKinds.mts).
 *
 * RULE SETS. `derive` is the set for the fields of the row itself (FIELDS_SET_ID). A table may
 * also carry `deriveDetails`: sets whose targets are fields of a DETAILS TABLE, one row of it per
 * row (deriveDetails.mts), each `{ id: 'ds_…', destination: { kind: 'details', table, link }, rules }`.
 * ruleSetsOf gives them all in one shape, the fields set first.
 *
 * One rule set, three readers: the validator (deriveValidate.mts), the compiler and runtime
 * (deriveCompile.mts) and the AI proposal (derivePropose.mts). This file is what they share.
 */

import { createHash } from 'node:crypto';

export const DERIVE_KINDS =['regex', 'keywords', 'split', 'map', 'expr', 'code', 'link', 'formula'] as const;
export type DeriveKind = typeof DERIVE_KINDS[number];

export const WHEN_OPS = ['matches', 'eq', 'neq', 'in', 'isNull', 'isNotNull'] as const;
export type WhenOp = typeof WHEN_OPS[number];

export const REGEX_PICKS = ['first', 'max', 'min', 'sum', 'count', 'join'] as const;
export type RegexPick = typeof REGEX_PICKS[number];

/** Rules one table holds. */
export const MAX_DERIVE_RULES = 40;
/** Patterns of one regex rule, or of one case of a keywords rule. */
export const MAX_RULE_PATTERNS = 20;
/** Cases of one keywords rule. */
export const MAX_KEYWORD_CASES = 100;
/** Entries of one map rule. */
export const MAX_MAP_VALUES = 500;
/** Patterns of all rules of a table together. */
export const MAX_TABLE_PATTERNS = 400;
/** `code` rules of one table: each is a sandbox call per batch of rows. */
export const MAX_CODE_RULES = 5;
/** Fields one `code` rule writes. */
export const MAX_CODE_TARGETS = 20;
/** The longest formula of an `expr` rule. */
export const MAX_DERIVE_EXPR_CHARS = 2000;
/** The longest formula of a `formula` rule (it fills several fields), and the fields it fills. */
export const MAX_FORMULA_CHARS = 8000;
export const MAX_FORMULA_TARGETS = 20;
/** Values of a `when … in` list. */
export const MAX_WHEN_VALUES = 100;
/** A separator, a join text or a map code, at most. */
export const MAX_SHORT_TEXT = 100;
/** A value a rule writes as given (a case's value, `otherwise`, a map label), at most. */
export const MAX_VALUE_TEXT = 500;

/**
 * What a file column can fill is what a rule can fill, and a list of choices; a `link` rule fills a
 * single relation. A `multiselect` target takes every value a rule finds (deriveCompile.mts).
 */
export const DERIVE_TARGET_TYPES: readonly string[] = Object.freeze(['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect']);

/** Rule sets one table writes into details tables (`table.deriveDetails`). */
export const MAX_DETAILS_SETS = 5;

export type Scalar = string | number | boolean;

export type DeriveWhen = { field: string; op: WhenOp; value?: unknown };

type RuleBase = { id: string; target?: string; from?: string; when?: DeriveWhen };

export type RegexRule = RuleBase & {
    kind: 'regex'; target: string; from: string; patterns: string[];
    group?: number; flags?: string; pick?: RegexPick; range?: [number, number]; otherwise?: Scalar;
};
export type KeywordsRule = RuleBase & {
    kind: 'keywords'; target: string; from: string;
    cases: Array<{ value: Scalar; patterns: string[] }>; flags?: string; otherwise?: Scalar;
};
export type SplitRule = RuleBase & { kind: 'split'; target: string; from: string; separator: string; position: number; trim?: boolean };
export type MapRule = RuleBase & {
    kind: 'map'; target: string; from: string; values: Record<string, Scalar>;
    splitBy?: string; join?: string; otherwise?: Scalar;
};
/**
 * `onlyOnWrite`: a rule that copies one field (`expr` is that field's key) and runs only for a write
 * that names that field, never in a run over the whole table. The change route of a field sets it at
 * its switch (goLive/fieldChangeRoute.mts): the new version writes the target itself from then on,
 * while the version still live writes the source.
 */
export type ExprRule = RuleBase & { kind: 'expr'; target: string; expr: string; onlyOnWrite?: boolean };

/** Whether a rule runs only for a write that names its source (see ExprRule). */
export const isOnlyOnWrite = (rule: unknown): boolean => isObject(rule) && rule.kind === 'expr' && rule.onlyOnWrite === true;

/** The table without its onlyOnWrite rules: what a run over the whole table runs. */
export function tableForRun<T extends { derive?: unknown }>(table: T): T {
    return Array.isArray(table.derive) && table.derive.some(isOnlyOnWrite) ? { ...table, derive: table.derive.filter((r) => !isOnlyOnWrite(r)) } : table;
}

/**
 * A hash of the table's rules: what a job ran, so a later look can tell the rules changed since.
 * Without the onlyOnWrite flag: the switch of a field change that sets it changes no stored value.
 */
export function rulesHashOf(table: { derive?: unknown; deriveDetails?: unknown }): string {
    const strip = (r: unknown) => (isOnlyOnWrite(r) ? (({ onlyOnWrite: _flag, ...rest }) => rest)(r as Record<string, unknown>) : r);
    const derive = Array.isArray(table.derive) ? table.derive.map(strip) : (table.derive ?? null);
    return createHash('sha256').update(JSON.stringify([derive, table.deriveDetails ?? null])).digest('hex').slice(0, 24);
}
export type CodeRule = RuleBase & { kind: 'code'; code: string; targets: string[] };
export type LinkRule = RuleBase & { kind: 'link'; target: string; from: string; table: string; matchField: string; create?: boolean };
/** Several fields from one formula over the text of `from` (`value`) and the row (`row`). */
export type FormulaRule = RuleBase & { kind: 'formula'; from: string; formula: string; targets: string[] };

export type DeriveRule = RegexRule | KeywordsRule | SplitRule | MapRule | ExprRule | CodeRule | LinkRule | FormulaRule;

/** The kinds that fill several fields, named in `targets` instead of `target`. */
export const MULTI_TARGET_KINDS: readonly string[] = Object.freeze(['code', 'formula']);

export type DeriveField = {
    id?: string; key: string; name?: string; type?: string; subtype?: string; format?: string;
    required?: boolean; unique?: boolean; options?: unknown[];
    relation?: { table?: string; many?: boolean; onDelete?: string } | null;
    computed?: { stored?: boolean } | null;
};
export type DeriveTable = {
    id: string; key: string; name?: string; fields?: DeriveField[];
    source?: { kind?: string; mode?: string } | null;
    derive?: unknown;
    /** Rule sets whose targets are fields of a details table (deriveDetails.mts). */
    deriveDetails?: unknown;
};

/**
 * Where the values of a rule set go. `fields`: fields of the table itself (`table.derive`).
 * `details`: fields of a details table D of the table: one D row per row, found by D's relation
 * field `link` (its id) that points back at the row (deriveDetails.mts).
 */
export type DeriveDestination = { kind: 'fields' } | { kind: 'details'; table: string; link: string };
export type DetailsDestination = Extract<DeriveDestination, { kind: 'details' }>;
/** A rule set: the rules, in order, and where their values go. */
export type DeriveRuleSet = { id: string; destination: DeriveDestination; rules: DeriveRule[] };
export type DetailsRuleSet = { id: string; destination: DetailsDestination; rules: DeriveRule[] };

/** The id `ruleSetsOf` gives the rule set of `table.derive`. */
export const FIELDS_SET_ID = 'fields';

export type Obj = Record<string, unknown>;

export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isScalar = (v: unknown): v is Scalar => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** The rules of a table as stored, or an empty list. */
export function rulesOf(table: { derive?: unknown } | null | undefined): DeriveRule[] {
    return Array.isArray(table?.derive) ? (table.derive.filter(isObject) as unknown as DeriveRule[]) : [];
}

/** The rule sets of `table.deriveDetails` as stored (shape checked by deriveDetails.mts), or an empty list. */
export function detailsSetsOf(table: { deriveDetails?: unknown } | null | undefined): DetailsRuleSet[] {
    const list = Array.isArray(table?.deriveDetails) ? table.deriveDetails.filter(isObject) : [];
    return list.filter((s) => isObject(s.destination) && s.destination.kind === 'details' && Array.isArray(s.rules))
        .map((s) => ({ id: String(s.id), destination: s.destination as DetailsDestination, rules: (s.rules as unknown[]).filter(isObject) as unknown as DeriveRule[] }));
}

/**
 * Every rule set of a table, in the order they run: `table.derive` first (destination `fields`,
 * id FIELDS_SET_ID), then the sets of `table.deriveDetails`. A set without rules is left out.
 */
export function ruleSetsOf(table: { derive?: unknown; deriveDetails?: unknown } | null | undefined): DeriveRuleSet[] {
    const own = rulesOf(table);
    const sets: DeriveRuleSet[] = own.length ? [{ id: FIELDS_SET_ID, destination: { kind: 'fields' }, rules: own }] : [];
    return [...sets, ...detailsSetsOf(table).filter((s) => s.rules.length)];
}

/** The fields a rule as stored (not checked yet) writes: `targets` of a code or formula rule, else `target`. */
export function ruleTargetKeys(rule: unknown): string[] {
    if (!isObject(rule)) return [];
    const list = MULTI_TARGET_KINDS.includes(String(rule.kind)) ? rule.targets : [rule.target];
    return (Array.isArray(list) ? list : []).filter((t): t is string => typeof t === 'string');
}

/** The fields one rule writes. */
export function targetsOf(rule: DeriveRule): string[] {
    return ruleTargetKeys(rule);
}

/** Every field the rules of a table write, each once, in rule order. */
export function deriveTargets(rules: DeriveRule[]): string[] {
    return [...new Set(rules.flatMap(targetsOf))];
}

/** A field with a column of its own that holds a plain value (no lookup, rollup, many relation or read-time computed field). */
export function hasStoredColumn(f: DeriveField | undefined): boolean {
    if (!f) return false;
    if (f.type === 'lookup' || f.type === 'rollup') return false;
    if (f.type === 'relation' && f.relation?.many === true) return false;
    return f.type !== 'computed' || f.computed?.stored === true;
}

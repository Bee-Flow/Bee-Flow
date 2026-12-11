/**
 * What is wrong with a table's derive rules (`table.derive`, deriveShape.mts), as sentences for
 * validateDataModel. An absent or null `derive` is fine and says nothing.
 *
 * The rules that keep a derived field safe to write:
 *   - A target is an ordinary stored field a file column could fill (a `link` rule: a single
 *     relation to a table of the app itself), not required and not unique: a rule may leave a row
 *     empty, and two rows may get the same value.
 *   - A target is never a field the table's mailbox import matches rows on (the rule would change
 *     which stored row a file row is) and never a field that import fills from a column of the
 *     file (two writers for one value).
 *   - A rule reads stored fields, or the target of an EARLIER rule: rules run in order.
 *   - Patterns are the regular-expression subset of the expression language (shared/expr/regex.mjs,
 *     RE2: no look-around, no back-references); a formula is checked by its parser; code passes the
 *     checks of an app's code step (no syntax error, no blocking finding, no network or database).
 *   - A `formula` rule reads `value` (its source field) and `row`, nothing else, and names the
 *     fields it fills in `targets`; its source is not one of them.
 *
 * ruleListErrors checks one list of rules against a scope (the fields it may fill and what it may
 * read); the rule sets of a details table use it with the details table's fields as their targets
 * (deriveDetails.mts detailsSetErrors). A multiselect target takes regex, keywords and map rules.
 */

import { createRequire } from 'node:module';
import { regexProblem } from '../../shared/expr/regex.mjs';
import { compile as compileExpr, parseExpr } from '../../shared/expr/engine.mjs';
import { bridgeRefusal } from '../codeStepRules.mts';
import type { CodeAnalysisLike } from '../codeStepRules.mts';
import {
    DERIVE_KINDS, DERIVE_TARGET_TYPES, MAX_CODE_RULES, MAX_CODE_TARGETS, MAX_DERIVE_EXPR_CHARS, MAX_DERIVE_RULES, MAX_FORMULA_CHARS,
    MAX_FORMULA_TARGETS, MAX_KEYWORD_CASES, MAX_MAP_VALUES, MAX_RULE_PATTERNS, MAX_SHORT_TEXT, MAX_TABLE_PATTERNS, MAX_VALUE_TEXT, MAX_WHEN_VALUES,
    MULTI_TARGET_KINDS, REGEX_PICKS, WHEN_OPS, hasStoredColumn, isObject, isScalar, ruleTargetKeys,
    type DeriveField, type DeriveTable, type Obj,
} from './deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);

export type DeriveValidateCtx = {
    /** Every table of the model by id (a `link` rule names one). */
    tablesById?: Map<string, DeriveTable>;
    /** The model's connectors (a mailbox import of this table reserves fields). */
    connectors?: unknown;
};

/**
 * Which fields one list of rules reads and writes. The rules of `table.derive` read and write the
 * table's own fields (`targets` null). A details set (deriveDetails.mts) reads the table's fields
 * and writes fields of its details table: `table` then holds both, `targets` names the writable
 * ones and `targetsOf` says whose they are.
 */
export type RuleListScope = {
    table: DeriveTable;
    targets: Set<string> | null;
    targetsOf: string;
    /** Targets another writer keeps for itself, with the reason. */
    reserved: Map<string, string>;
    /** Patterns counted so far over the table's rule sets (one budget per table). */
    patterns: { count: number };
};

const RULE_ID = /^dr_[a-z0-9]{6,12}$/;
const COMMON_KEYS = ['id', 'kind', 'target', 'from', 'when'];
const KIND_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    regex: ['patterns', 'group', 'flags', 'pick', 'range', 'otherwise'],
    keywords: ['cases', 'flags', 'otherwise'],
    split: ['separator', 'position', 'trim'],
    map: ['values', 'splitBy', 'join', 'otherwise'],
    expr: ['expr', 'onlyOnWrite'],
    code: ['code', 'targets'],
    link: ['table', 'matchField', 'create'],
    formula: ['formula', 'targets'],
});

type Ctx = {
    table: DeriveTable;
    fields: Map<string, DeriveField>;
    /** The fields a rule may write (null: any field of the table), and whose fields they are. */
    targets: Set<string> | null;
    targetsOf: string;
    /** Targets of the rules before the one being checked. */
    earlier: Set<string>;
    /** field key → why the mailbox import keeps it for itself */
    reserved: Map<string, string>;
    tablesById: Map<string, DeriveTable>;
    patterns: { count: number };
};

const shortText = (v: unknown, max = MAX_SHORT_TEXT): v is string => typeof v === 'string' && v !== '' && v.length <= max;
const valueOk = (v: unknown): boolean => isScalar(v) && (typeof v !== 'string' || v.length <= MAX_VALUE_TEXT);
const ownStorage = (t: DeriveTable | undefined): boolean => !!t && (t.source === undefined || t.source === null);

/** The fields a mailbox import of this table keeps for itself, with the reason. */
function reservedByImport(table: DeriveTable, connectors: unknown): Map<string, string> {
    const out = new Map<string, string>();
    for (const c of Array.isArray(connectors) ? connectors : []) {
        const fi = isObject(c) && isObject(c.fileImport) ? c.fileImport : null;
        if (!fi || fi.tableId !== table.id) continue;
        for (const k of Array.isArray(fi.matchOn) ? fi.matchOn : []) {
            if (typeof k === 'string') out.set(k, 'is what the mailbox import matches rows on, and a rule that wrote it would change which stored row a file row belongs to');
        }
        const filled = [...Object.keys(isObject(fi.columns) ? fi.columns : {}), ...(typeof fi.fileNameField === 'string' ? [fi.fileNameField] : [])];
        for (const k of filled) if (!out.has(k)) out.set(k, 'is filled from the file by the mailbox import');
    }
    return out;
}

/** Why `key` cannot be a rule's target, or null. `link` rules take a single relation, the others a plain value. */
function targetProblem(key: unknown, ctx: Ctx, link: boolean): string | null {
    if (typeof key !== 'string' || !key) return 'needs a target field';
    const field = ctx.fields.get(key);
    if (!field || (ctx.targets && !ctx.targets.has(key))) return `target "${key}" is not a field of ${ctx.targetsOf}`;
    if (link) {
        if (field.type !== 'relation' || field.relation?.many === true) return `target "${key}" must be a single relation field`;
    } else if (!DERIVE_TARGET_TYPES.includes(String(field.type))) {
        return `target "${key}" (${field.type}) cannot be written by a rule: use a text, number, date, yes/no, choice or list-of-choices field`;
    }
    if (field.required === true || field.unique === true) return `target "${key}" is required or unique, and a rule may leave a row empty or give two rows the same value`;
    const reserved = ctx.reserved.get(key);
    return reserved ? `target "${key}" ${reserved}` : null;
}

/** Why a rule cannot read `key`, or null: a stored field, or the target of an earlier rule. */
function sourceProblem(key: unknown, ctx: Ctx, what: string): string | null {
    if (typeof key !== 'string' || !key) return `needs ${what}`;
    const field = ctx.fields.get(key);
    if (!field) return `${what} "${key}" is not a field of the table`;
    if (!hasStoredColumn(field)) return `${what} "${key}" has no stored value a rule can read`;
    // Rules run before the write; the database fills a stored computed field after it.
    if (field.type === 'computed') return `${what} "${key}" is computed by the database after the write; read its inputs instead`;
    return null;
}

function patternErrors(list: unknown, flags: unknown, what: string, ctx: Ctx): string[] {
    if (!Array.isArray(list) || !list.length || list.length > MAX_RULE_PATTERNS) return [`${what} must list 1 to ${MAX_RULE_PATTERNS} patterns`];
    ctx.patterns.count += list.length;
    const out: string[] = [];
    list.forEach((p, i) => {
        const problem = regexProblem(p, flags ?? 'i');
        if (problem) out.push(`${what}[${i}]: ${problem}`);
    });
    return out;
}

function flagErrors(flags: unknown): string[] {
    if (flags === undefined) return [];
    return typeof flags === 'string' && regexProblem('a', flags) === null ? [] : ['flags must be a text of i, m and s (an empty text matches upper and lower case exactly)'];
}

/** What is wrong with the value of a `when`, by its operator. */
function whenValueProblem(op: string, value: unknown): string | null {
    if (op === 'matches') {
        const problem = regexProblem(value, 'i');
        return problem ? `when.value: ${problem}` : null;
    }
    if (op === 'in') {
        const ok = Array.isArray(value) && value.length > 0 && value.length <= MAX_WHEN_VALUES && value.every(valueOk);
        return ok ? null : `when.value must list 1 to ${MAX_WHEN_VALUES} values`;
    }
    if ((op === 'eq' || op === 'neq') && !valueOk(value)) return 'when.value must be a text, a number or true/false';
    return null;
}

function whenErrors(when: unknown, ctx: Ctx): string[] {
    if (when === undefined) return [];
    if (!isObject(when) || Object.keys(when).some((k) => !['field', 'op', 'value'].includes(k))) return ['when must be { field, op, value? }'];
    const out: string[] = [];
    const source = sourceProblem(when.field, ctx, 'when.field');
    if (source) out.push(source);
    const op = when.op;
    if (typeof op !== 'string' || !(WHEN_OPS as readonly string[]).includes(op)) return [...out, `when.op must be one of ${WHEN_OPS.join(', ')}`];
    if (op === 'matches') ctx.patterns.count += 1;
    const problem = whenValueProblem(op, when.value);
    if (problem) out.push(problem);
    return out;
}

function otherwiseErrors(rule: Obj): string[] {
    return rule.otherwise === undefined || valueOk(rule.otherwise) ? [] : ['otherwise must be a text, a number or true/false'];
}

function regexErrors(rule: Obj, ctx: Ctx): string[] {
    const out = [...flagErrors(rule.flags), ...patternErrors(rule.patterns, rule.flags, 'patterns', ctx), ...otherwiseErrors(rule)];
    if (rule.group !== undefined && !(Number.isInteger(rule.group) && Number(rule.group) >= 0 && Number(rule.group) <= 99)) out.push('group must be a whole number from 0 (the whole match) to 99');
    if (rule.pick !== undefined && !(REGEX_PICKS as readonly unknown[]).includes(rule.pick)) out.push(`pick must be one of ${REGEX_PICKS.join(', ')}`);
    const r = rule.range;
    if (r !== undefined && !(Array.isArray(r) && r.length === 2 && r.every((n) => typeof n === 'number' && Number.isFinite(n)) && r[0] <= r[1])) out.push('range must be [min, max]');
    return out;
}

function keywordsErrors(rule: Obj, ctx: Ctx): string[] {
    const cases = rule.cases;
    if (!Array.isArray(cases) || !cases.length || cases.length > MAX_KEYWORD_CASES) return [`cases must list 1 to ${MAX_KEYWORD_CASES} { value, patterns } entries`];
    const out = [...flagErrors(rule.flags), ...otherwiseErrors(rule)];
    cases.forEach((c, i) => {
        if (!isObject(c) || !valueOk(c.value) || c.value === '' || Object.keys(c).some((k) => k !== 'value' && k !== 'patterns')) {
            out.push(`cases[${i}] must be { value, patterns }`);
            return;
        }
        out.push(...patternErrors(c.patterns, rule.flags, `cases[${i}].patterns`, ctx));
    });
    return out;
}

function splitErrors(rule: Obj): string[] {
    const out: string[] = [];
    if (!shortText(rule.separator)) out.push(`separator must be a text of at most ${MAX_SHORT_TEXT} characters`);
    if (!(Number.isInteger(rule.position) && Math.abs(Number(rule.position)) <= 1000)) out.push('position must be a whole number (0 is the first part, -1 the last)');
    if (rule.trim !== undefined && typeof rule.trim !== 'boolean') out.push('trim must be true or false');
    return out;
}

function mapErrors(rule: Obj): string[] {
    const values = rule.values;
    const entries = isObject(values) ? Object.entries(values) : [];
    const out: string[] = [];
    if (!entries.length || entries.length > MAX_MAP_VALUES || !entries.every(([k, v]) => shortText(k) && valueOk(v))) out.push(`values must map 1 to ${MAX_MAP_VALUES} codes to a value`);
    if (rule.splitBy !== undefined && !shortText(rule.splitBy)) out.push(`splitBy must be a text of at most ${MAX_SHORT_TEXT} characters`);
    if (rule.join !== undefined && !(typeof rule.join === 'string' && rule.join.length <= MAX_SHORT_TEXT)) out.push(`join must be a text of at most ${MAX_SHORT_TEXT} characters`);
    return [...out, ...otherwiseErrors(rule)];
}

function exprErrors(rule: Obj, ctx: Ctx): string[] {
    if (typeof rule.expr !== 'string' || !rule.expr.trim()) return ['expr must be a formula'];
    if (rule.expr.length > MAX_DERIVE_EXPR_CHARS) return [`expr is longer than ${MAX_DERIVE_EXPR_CHARS} characters`];
    let refs: string[];
    try { parseExpr(rule.expr); refs = compileExpr(rule.expr).refs; } catch (e) { return [`expr: ${e instanceof Error ? e.message : String(e)}`]; }
    const computed = refs.find((r) => ctx.fields.get(r)?.type === 'computed');
    if (computed) return [`expr reads "${computed}", which is computed by the database after the write; read its inputs instead`];
    // A rule kept current from writes of one field only (the change route of a field, deriveShape.mts ExprRule).
    if (rule.onlyOnWrite !== undefined && (rule.onlyOnWrite !== true || !ctx.fields.has(rule.expr.trim()))) {
        return ['onlyOnWrite is true, on a rule whose expr is the key of one field of the table'];
    }
    return [];
}

type Guard = { refusal: string | null; analysis: CodeAnalysisLike };

/** Why the source of a `code` rule may not run, or null: the checks of an app's code step. */
export function codeRefusal(code: unknown): string | null {
    const { LIMITS } = nodeRequire('../componentSpecs/limits.js') as { LIMITS: { MAX_CODE_STEP_CHARS: number } };
    if (typeof code !== 'string' || !code.trim()) return 'code must hold a function derive(row)';
    if (code.length > LIMITS.MAX_CODE_STEP_CHARS) return `code is ${code.length} characters; the most a rule holds is ${LIMITS.MAX_CODE_STEP_CHARS}`;
    const { prepareCodeRun } = nodeRequire('../../core/automationRunner/codeStepGuard.js') as { prepareCodeRun: (s: Obj, i: Obj) => Guard };
    const guard = prepareCodeRun({ code }, {});
    if (guard.refusal) return guard.refusal;
    const bridges = bridgeRefusal(guard.analysis);
    return bridges ? 'A derive rule\'s code has no network, integrations or database: it gets one row and returns the values of its targets.' : null;
}

/** The `targets` of a rule that fills several fields (code, formula). */
function targetListErrors(rule: Obj, ctx: Ctx, max: number): string[] {
    const out: string[] = [];
    const targets = rule.targets;
    if (!Array.isArray(targets) || !targets.length || targets.length > max || new Set(targets).size !== targets.length) {
        out.push(`targets must list 1 to ${max} different fields`);
    } else {
        for (const t of targets) { const p = targetProblem(t, ctx, false); if (p) out.push(p); }
    }
    if (rule.target !== undefined) out.push(`a ${String(rule.kind)} rule names its fields in targets, not target`);
    return out;
}

function codeErrors(rule: Obj, ctx: Ctx): string[] {
    const out = targetListErrors(rule, ctx, MAX_CODE_TARGETS);
    const refusal = codeRefusal(rule.code);
    return refusal ? [...out, refusal] : out;
}

/** The names a formula may start a path with: the text of its source, and the row. */
const FORMULA_ROOTS: readonly string[] = ['value', 'row'];
/** Trees that can never give an object (a formula gives one value per target in an object). */
const NOT_AN_OBJECT: readonly string[] = ['num', 'str', 'bool', 'null', 'list'];

/** Why the text of a `formula` rule cannot run, as a sentence, or null. */
export function formulaProblem(formula: unknown): string | null {
    if (typeof formula !== 'string' || !formula.trim()) return 'formula must be a formula that gives an object with a value per field, like { maker: word(value, 1) }';
    if (formula.length > MAX_FORMULA_CHARS) return `the formula is ${formula.length} characters; the most a rule holds is ${MAX_FORMULA_CHARS}`;
    let compiled: { ast: { kind?: string }; refs: string[] };
    try { compiled = compileExpr(formula) as typeof compiled; } catch (e) {
        const at = (e as { index?: unknown }).index;
        return `the formula cannot be read: ${e instanceof Error ? e.message : String(e)}${typeof at === 'number' ? ` (at character ${at + 1})` : ''}`;
    }
    const stray = compiled.refs.find((r) => !FORMULA_ROOTS.includes(r));
    if (stray) return `the formula reads "${stray}"; it reads value (the text of the source field) and row.<field> for another field of the row`;
    if (NOT_AN_OBJECT.includes(String(compiled.ast.kind))) return 'the formula must give an object with a value per field, like { maker: word(value, 1) }';
    return null;
}

function formulaErrors(rule: Obj, ctx: Ctx): string[] {
    const out = targetListErrors(rule, ctx, MAX_FORMULA_TARGETS);
    if (Array.isArray(rule.targets) && rule.targets.includes(rule.from)) out.push('a formula rule does not fill the field it reads (from)');
    const problem = formulaProblem(rule.formula);
    return problem ? [...out, problem] : out;
}

function linkErrors(rule: Obj, ctx: Ctx): string[] {
    const linked = typeof rule.table === 'string' ? ctx.tablesById.get(rule.table) : undefined;
    if (!linked) return ['table must be the id of a table of this app'];
    if (linked.id === ctx.table.id) return ['table must be another table than the one the rule is on'];
    if (!ownStorage(linked)) return [`table "${linked.key}" is a linked table; a rule can only add rows to a table of the app itself`];
    const out: string[] = [];
    const target = typeof rule.target === 'string' ? ctx.fields.get(rule.target) : undefined;
    if (target?.type === 'relation' && target.relation?.table !== linked.id) out.push(`target "${rule.target}" does not point at table "${linked.key}"`);
    const match = (linked.fields || []).find((f) => f.key === rule.matchField);
    if (!match || match.type !== 'text') out.push(`matchField must be a text field of table "${linked.key}"`);
    if (rule.create !== undefined && typeof rule.create !== 'boolean') out.push('create must be true or false');
    return out;
}

const KIND_CHECKS: Readonly<Record<string, (rule: Obj, ctx: Ctx) => string[]>> = Object.freeze({
    regex: regexErrors, keywords: keywordsErrors, split: splitErrors, map: mapErrors, expr: exprErrors, code: codeErrors, link: linkErrors,
    formula: formulaErrors,
});

/** A rule's `from` and `target`: which kinds need them, and what they may name. */
function endsErrors(rule: Obj, kind: string, ctx: Ctx): string[] {
    const out: string[] = [];
    const reads = kind !== 'expr' && kind !== 'code';
    if (reads || rule.from !== undefined) {
        const p = sourceProblem(rule.from, ctx, 'from');
        if (p) out.push(p);
    }
    if (!MULTI_TARGET_KINDS.includes(kind)) {
        const p = targetProblem(rule.target, ctx, kind === 'link');
        if (p) out.push(p);
        else if (rule.from === rule.target) out.push('from and target are the same field');
    }
    return out;
}

/** A source that is the target of this rule or a later one always reads empty: rules run in order. */
function orderErrors(rule: Obj, laterTargets: Set<string>): string[] {
    const reads = [rule.from, isObject(rule.when) ? rule.when.field : undefined].filter((k): k is string => typeof k === 'string');
    const late = reads.filter((k) => laterTargets.has(k));
    return late.length ? [`reads "${late[0]}", which this rule or a later one fills: put the rule that fills it first`] : [];
}

function ruleErrors(rule: unknown, ctx: Ctx, seenIds: Set<string>, laterTargets: Set<string>): string[] {
    if (!isObject(rule)) return ['must be an object'];
    const out: string[] = [];
    if (typeof rule.id !== 'string' || !RULE_ID.test(rule.id)) out.push('id must be dr_ followed by 6 to 12 lower-case letters or digits');
    else if (seenIds.has(rule.id)) out.push(`id "${rule.id}" is used twice`);
    else seenIds.add(rule.id);
    const kind = rule.kind;
    if (typeof kind !== 'string' || !(DERIVE_KINDS as readonly string[]).includes(kind)) return [...out, `kind must be one of ${DERIVE_KINDS.join(', ')}`];
    const unknown = Object.keys(rule).filter((k) => !COMMON_KEYS.includes(k) && !KIND_KEYS[kind].includes(k));
    if (unknown.length) out.push(`unknown keys for a ${kind} rule: ${unknown.join(', ')}`);
    return [...out, ...endsErrors(rule, kind, ctx), ...orderErrors(rule, laterTargets), ...whenErrors(rule.when, ctx), ...KIND_CHECKS[kind](rule, ctx)];
}

const targetKeys = ruleTargetKeys;

/** What is wrong with one list of rules, as sentences prefixed with `at[i]`; `scope` says what they read and write. */
export function ruleListErrors(rules: unknown[], at: string, scope: RuleListScope, context: DeriveValidateCtx = {}): string[] {
    const ctx: Ctx = {
        table: scope.table,
        fields: new Map((Array.isArray(scope.table.fields) ? scope.table.fields : []).filter(isObject).map((f) => [f.key, f])),
        targets: scope.targets,
        targetsOf: scope.targetsOf,
        earlier: new Set(),
        reserved: scope.reserved,
        tablesById: context.tablesById || new Map(),
        patterns: scope.patterns,
    };
    const errors: string[] = [];
    const seenIds = new Set<string>();
    rules.forEach((rule, i) => {
        const later = new Set(rules.slice(i).flatMap(targetKeys));
        for (const t of ctx.earlier) later.delete(t);
        errors.push(...ruleErrors(rule, ctx, seenIds, later).map((m) => `${at}[${i}]: ${m}`));
        for (const t of targetKeys(rule)) ctx.earlier.add(t);
    });
    return errors;
}

/** The `code` rules among `rules`. */
export const codeRuleCount = (rules: unknown[]): number => rules.filter((r) => isObject(r) && r.kind === 'code').length;

/** The fields a mailbox import of `table` keeps for itself (a rule never writes them), with the reason. */
export function importReserved(table: DeriveTable, connectors: unknown): Map<string, string> {
    return reservedByImport(table, connectors);
}

/** A table with rows of its own (not linked to a Studio datatable). */
export const hasOwnStorage = ownStorage;

/** Everything wrong with a table's derive rules, as sentences. An absent or null `derive` is fine. */
export function deriveRuleErrors(table: DeriveTable, where: string, context: DeriveValidateCtx = {}): string[] {
    const rules = table.derive;
    if (rules === undefined || rules === null) return [];
    const at = `${where}.derive`;
    if (!ownStorage(table)) return [`${at}: only a table with its own rows takes derive rules`];
    if (!Array.isArray(rules) || rules.length > MAX_DERIVE_RULES) return [`${at} must be a list of at most ${MAX_DERIVE_RULES} rules`];
    const patterns = { count: 0 };
    const scope: RuleListScope = { table, targets: null, targetsOf: 'the table', reserved: reservedByImport(table, context.connectors), patterns };
    const errors = ruleListErrors(rules, at, scope, context);
    if (patterns.count > MAX_TABLE_PATTERNS) errors.push(`${at} holds ${patterns.count} patterns; the most one table takes is ${MAX_TABLE_PATTERNS}`);
    if (codeRuleCount(rules) > MAX_CODE_RULES) errors.push(`${at} holds more than ${MAX_CODE_RULES} code rules`);
    return errors;
}

// @typecheck strict
/**
 * A2UI: `calculate`, the one function that does arithmetic on a surface. A calculator card binds its inputs to the
 * data model and shows each outcome as `formatNumber(calculate(formula, values))`, so the outcome follows every
 * change of an input in the browser, without a new turn of the AI.
 *
 * The formula is read by the shared expression engine (../expr/engine.mjs, the one App Studio formulas use): a
 * small recursive-descent parser with a closed list of functions, no eval and no Function. Inside a formula the
 * names are the keys of `values`: `price * qty`, `round(amount * rate / 12, 2)`, `min(a, b) ^ 2`.
 *
 * Nothing here throws, and nothing gives NaN or Infinity: a formula that does not parse, a name that is not a key,
 * an input that is not a number, a division by zero or a result that is not a finite number gives undefined, which
 * the formatters write as an empty value and a Stat as a dash.
 */

import { compile, tryEvaluate } from '../expr/engine.mjs';
import { isPlainObject } from './util.mjs';

/** The longest formula read. */
export const MAX_FORMULA_CHARS = 500;
/** How many parsed formulas are kept: a surface re-evaluates its outcomes on every change of an input. */
const CACHE_SIZE = 256;
/** A name a formula can read: a plain identifier, not one of the engine's literals. */
const VALUE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const LITERALS = new Set(['true', 'false', 'null']);
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** @typedef {{ ok: true, ast: unknown, refs: string[] } | { ok: false, error: string }} Parsed */

/** @type {Map<string, Parsed>} */
const parsed = new Map();

/**
 * The formula parsed once, with the names it reads.
 * @param {string} formula
 * @returns {Parsed}
 */
function parseFormula(formula) {
    let hit = parsed.get(formula);
    if (!hit) {
        try {
            if (formula.length > MAX_FORMULA_CHARS) throw new Error(`a formula is at most ${MAX_FORMULA_CHARS} characters`);
            const { ast, refs } = compile(formula);
            hit = { ok: true, ast, refs };
        } catch (err) {
            hit = { ok: false, error: err instanceof Error ? err.message : 'the formula cannot be read' };
        }
        if (parsed.size >= CACHE_SIZE) parsed.clear();
        parsed.set(formula, hit);
    }
    return hit;
}

/**
 * Whether a key can be a name in a formula.
 * @param {unknown} key
 * @returns {key is string}
 */
export function isFormulaName(key) {
    return typeof key === 'string' && VALUE_NAME.test(key) && !LITERALS.has(key);
}

/**
 * The number an input holds: a number, a numeric string (a text field), or the one value of a single choice
 * (a ChoicePicker writes a list of strings). Undefined for anything else.
 * @param {unknown} value
 * @returns {number | undefined}
 */
function inputNumber(value) {
    const one = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
    if (one === '' || one === null || one === undefined) return undefined;
    const n = typeof one === 'number' ? one : typeof one === 'string' && NUMERIC.test(one.trim()) ? Number(one.trim()) : NaN;
    return Number.isFinite(n) ? n : undefined;
}

/**
 * The outcome of a formula over named values, or undefined when there is none (see the header).
 * @param {unknown} formula
 * @param {unknown} values  an object of named inputs
 * @returns {number | undefined}
 */
export function calculateFormula(formula, values) {
    if (typeof formula !== 'string' || !formula.trim()) return undefined;
    const hit = parseFormula(formula);
    if (!hit.ok) return undefined;
    /** @type {Record<string, number>} */
    const scope = {};
    if (isPlainObject(values)) {
        for (const [key, raw] of Object.entries(values)) {
            const n = isFormulaName(key) ? inputNumber(raw) : undefined;
            if (n !== undefined) Object.defineProperty(scope, key, { value: n, enumerable: true });
        }
    }
    for (const name of hit.refs) if (!Object.hasOwn(scope, name)) return undefined;
    const { value } = tryEvaluate(/** @type {any} */ (hit.ast), scope);
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Why a formula cannot be used with these names, in one sentence the AI can act on; null when it parses and reads
 * only these names.
 * @param {unknown} formula
 * @param {readonly string[]} names
 * @returns {string | null}
 */
export function formulaProblem(formula, names) {
    if (typeof formula !== 'string' || !formula.trim()) return 'the formula is empty';
    const hit = parseFormula(formula);
    if (!hit.ok) return `the formula cannot be read (${hit.error}); write arithmetic over the input keys with + - * / ^, parentheses and functions such as round, min, max, pow, sqrt, abs`;
    const unknown = hit.refs.filter((name) => !names.includes(name));
    if (unknown.length > 0) return `the formula names ${unknown.map((n) => `"${n}"`).join(', ')}, which ${unknown.length === 1 ? 'is not an input key' : 'are not input keys'}; the keys are: ${names.join(', ') || 'none'}`;
    return null;
}

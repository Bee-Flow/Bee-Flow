// @typecheck strict
/**
 * A2UI Express: the `$/path = value` statements. A surface being created gets them folded into its dataModel in
 * statement order (a list is made where the next segment is an index, 0 to 10000, and padded with null; a map
 * otherwise); a surface being updated gets one updateDataModel per statement (expressCompile.mjs).
 */

import { ExpressError } from './expressLex.mjs';
import { compileData } from './expressValues.mjs';
import { isPlainObject, isUnsafeKey } from './util.mjs';

/** @typedef {import('./expressParse.mjs').Statement} Statement */
/** @typedef {import('./expressValues.mjs').ScopeContext} ScopeContext */
/** @typedef {{ line: number, col: number }} Pos */

const MAX_INDEX = 10000;

/**
 * The segments of a data statement's absolute path ([] for the root).
 * @param {Extract<Statement, { type: 'data' }>} st
 * @returns {string[]}
 */
export function segmentsOf(st) {
    if (st.path === '' || st.path === '/') return [];
    if (!st.path.startsWith('/')) throw new ExpressError(st.line, st.col, `Assign to an absolute path: $/${st.path} = ...`);
    const segments = st.path.slice(1).split('/');
    if (segments.some((s) => !s || isUnsafeKey(s))) throw new ExpressError(st.line, st.col, `The path $${st.path} has an empty or reserved segment.`);
    return segments;
}

/**
 * A canonical list index (0 to MAX_INDEX), or -1.
 * @param {string} segment
 */
function indexOf(segment) {
    if (!segment || segment.length > 5 || (segment.length > 1 && segment[0] === '0')) return -1;
    for (const ch of segment) if (ch < '0' || ch > '9') return -1;
    const n = Number(segment);
    return n <= MAX_INDEX ? n : -1;
}

/**
 * Sets `value` at `segments` inside `model`, making a list where the next segment is an index and a map otherwise;
 * a list grown past its end is padded with null.
 * @param {Record<string, unknown>} model
 * @param {string[]} segments
 * @param {unknown} value
 * @param {Extract<Statement, { type: 'data' }>} st
 */
function setIn(model, segments, value, st) {
    /** @type {Record<string, unknown> | unknown[]} */
    let node = model;
    segments.forEach((seg, i) => {
        const last = i === segments.length - 1;
        const fresh = () => (indexOf(segments[i + 1]) >= 0 ? [] : {});
        if (Array.isArray(node)) {
            const index = indexOf(seg);
            if (index === -1) throw new ExpressError(st.line, st.col, `"${seg}" in $${st.path} is not a list index (0 to ${MAX_INDEX}).`);
            while (node.length < index) node.push(null);
            if (last) node[index] = value;
            else if (node[index] === null || typeof node[index] !== 'object') node[index] = fresh();
            node = /** @type {Record<string, unknown> | unknown[]} */ (node[index]);
            return;
        }
        if (last) node[seg] = value;
        else if (node[seg] === null || typeof node[seg] !== 'object') node[seg] = fresh();
        node = /** @type {Record<string, unknown> | unknown[]} */ (node[seg]);
    });
}

/**
 * The data model of a new surface: every $/path assignment in order, lists made where an index follows.
 * @param {Array<Extract<Statement, { type: 'data' }>>} data
 * @param {ScopeContext} ctx
 * @param {(pos: Pos, message: string) => void} fail
 * @returns {Record<string, unknown>}
 */
export function foldData(data, ctx, fail) {
    /** @type {Record<string, unknown>} */
    let model = {};
    for (const st of data) {
        try {
            const segments = segmentsOf(st);
            const value = compileData(st.value, ctx);
            if (!segments.length) {
                if (!isPlainObject(value)) throw new ExpressError(st.line, st.col, 'The whole data model ($/) is a map: $/ = {key: value}.');
                model = value;
                continue;
            }
            setIn(model, segments, value, st);
        } catch (err) {
            if (!(err instanceof ExpressError)) throw err;
            fail(err, err.message);
        }
    }
    return model;
}

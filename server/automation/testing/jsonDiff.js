// @typecheck strict
'use strict';
/**
 * A structural diff of two JSON values, for comparing what two runs of an
 * automation produced (automation/testing/runCompare.js).
 *
 *   diffJson(a, b, { ignorePaths, maxChanges, differs, ctx })
 *     → Promise<{ changes: Change[], truncated: boolean }>
 *
 * Change = { path, change: 'added'|'removed'|'changed'|'type_changed', before?, after? }
 * `before` is the value in `a`, `after` the value in `b`; both are JSON text
 * cut to 200 characters, so a change never carries more than a glance of data.
 *
 *  - Paths use the value-path grammar of shared/expr (`a.b[2].c`, `a["x y"]`),
 *    so a path from here can be pasted into a binding. The root is ''.
 *  - Arrays are compared by index; a length difference is ONE extra change at
 *    `<path>.length`.
 *  - The meta keys a dry run stamps on an output (_dryRun and friends) and the
 *    truncation sentinel's full-output reference are skipped at any depth: they
 *    describe HOW the run went, not what it produced.
 *  - `ignorePaths` skips an exact path and everything under it.
 *  - An object with a string `kind` is first offered to the output-differ
 *    registry (outputDiffers.js): a handle to a file or table is compared by
 *    what it stands for, not by its id.
 *  - At most `maxChanges` changes (0 = no limit); then `truncated` is true.
 *  - A depth guard of 64 stops self-similar junk.
 */

const { appendKey } = require('../../shared/expr/index.mjs');
const outputDiffers = require('./outputDiffers');
const { FULL_OUTPUT_REF } = require('../../stores/automationStore/payloadTruncation');

const { cutValue } = outputDiffers;

const MAX_DEPTH = 64;

/** Keys a run stamps on an output that say how it ran, not what it made. */
const META_KEYS = Object.freeze(new Set([
    '_dryRun', '_dryRunSyntheticInputs', '_dryRunSynthesised', '_dryRunFallback',
    'wouldHaveCalled', '_fromScenario', 'httpCalls', FULL_OUTPUT_REF,
    // A dry run's preview of a pause and the flag of a missing saved answer.
    '_preview', '_scenarioMissing',
]));

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The JSON kind of a value.
 * @param {unknown} v
 */
function kindOf(v) {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    return Array.isArray(v) ? 'array' : typeof v;
}

/**
 * Exact JSON equality; null when a side cannot be serialised.
 * @param {unknown} x
 * @param {unknown} y
 */
function sameJson(x, y) {
    try { return JSON.stringify(x) === JSON.stringify(y); } catch { return null; }
}

/**
 * A path relative to a handle, put under the handle's own path.
 * @param {string} base
 * @param {string} rel
 */
function joinPath(base, rel) {
    if (!base) return rel;
    if (!rel) return base;
    return rel.startsWith('[') ? `${base}${rel}` : `${base}.${rel}`;
}

/** @param {string[]} ignorePaths */
function makeIgnore(ignorePaths) {
    const list = (Array.isArray(ignorePaths) ? ignorePaths : []).filter((/** @type {unknown} */ p) => typeof p === 'string' && p);
    if (!list.length) return () => false;
    return (/** @type {string} */ path) => list.some(p => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`));
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @param {{ ignorePaths?: string[], maxChanges?: number, differs?: { differFor: (v: any) => any }, ctx?: object }} [opts]
 * @returns {Promise<{ changes: import('./outputDiffers').Change[], truncated: boolean, unavailable?: boolean }>}
 */
async function diffJson(a, b, opts = {}) {
    const { ignorePaths = [], maxChanges = 200, differs = outputDiffers, ctx = {} } = opts;
    const ignored = makeIgnore(ignorePaths);
    /** @type {import('./outputDiffers').Change[]} */
    const changes = [];
    let truncated = false;
    let unavailable = false;

    /**
     * Record one change; false once the cap is reached.
     * @param {import('./outputDiffers').Change} change
     */
    const push = (change) => {
        if (maxChanges > 0 && changes.length >= maxChanges) { truncated = true; return false; }
        changes.push(change);
        return true;
    };
    const full = () => truncated;

    /**
     * @param {import('./outputDiffers').OutputDiffer} da
     * @param {unknown} va
     * @param {unknown} vb
     * @param {string} path
     */
    async function viaDiffer(da, va, vb, path) {
        let out;
        try {
            out = await da.diff(va, vb, { ...ctx, path });
        } catch {
            return false; // the generic walk still gives an honest answer
        }
        if (out.summary && 'unavailable' in out.summary && out.summary.unavailable) unavailable = true;
        for (const c of out?.changes || []) {
            const p = joinPath(path, c.path);
            if (ignored(p)) continue;
            if (!push({ ...c, path: p })) break;
        }
        return true;
    }

    /**
     * @param {Record<string, any>} va
     * @param {Record<string, any>} vb
     * @param {string} path
     * @param {number} depth
     */
    async function walkObjects(va, vb, path, depth) {
        for (const k of comparableKeys(va, vb)) {
            if (full()) return;
            const p = appendKey(path, k);
            if (ignored(p)) continue;
            const inA = Object.prototype.hasOwnProperty.call(va, k);
            const inB = Object.prototype.hasOwnProperty.call(vb, k);
            if (inA && !inB) push({ path: p, change: 'removed', before: cutValue(va[k]) });
            else if (!inA && inB) push({ path: p, change: 'added', after: cutValue(vb[k]) });
            else await walk(va[k], vb[k], p, depth + 1);
        }
    }

    /**
     * @param {any[]} va
     * @param {any[]} vb
     * @param {string} path
     * @param {number} depth
     */
    async function walkArrays(va, vb, path, depth) {
        const common = Math.min(va.length, vb.length);
        for (let i = 0; i < common && !full(); i++) {
            const p = appendKey(path, i);
            if (!ignored(p)) await walk(va[i], vb[i], p, depth + 1);
        }
        if (va.length !== vb.length && !full()) {
            const p = appendKey(path, 'length');
            if (!ignored(p)) push({ path: p, change: 'changed', before: cutValue(va.length), after: cutValue(vb.length) });
        }
    }

    /**
     * @param {unknown} va
     * @param {unknown} vb
     * @param {string} path
     * @param {number} depth
     * @returns {Promise<void>}
     */
    async function walk(va, vb, path, depth) {
        if (full()) return;
        const ka = kindOf(va);
        const kb = kindOf(vb);
        if (ka !== kb) {
            push({ path, change: 'type_changed', before: cutValue(va), after: cutValue(vb) });
            return;
        }
        if (ka !== 'object' && ka !== 'array') {
            if (va !== vb && !(Number.isNaN(va) && Number.isNaN(vb))) {
                push({ path, change: 'changed', before: cutValue(va), after: cutValue(vb) });
            }
            return;
        }
        if (depth >= MAX_DEPTH) {
            if (sameJson(va, vb) === false) push({ path, change: 'changed', before: cutValue(va), after: cutValue(vb) });
            return;
        }
        // Both sides are of the same kind here, so isObject(vb) holds whenever isObject(va) does.
        if (isObject(va) && isObject(vb) && typeof va.kind === 'string' && typeof vb.kind === 'string') {
            const da = differs.differFor(va);
            if (da && da === differs.differFor(vb) && await viaDiffer(da, va, vb, path)) return;
        }
        // ka === kb, and both are 'array' or both 'object': exactly one branch runs.
        if (Array.isArray(va) && Array.isArray(vb)) await walkArrays(va, vb, path, depth);
        else if (isObject(va) && isObject(vb)) await walkObjects(va, vb, path, depth);
    }

    await walk(a, b, '', 0);
    return unavailable ? { changes, truncated, unavailable } : { changes, truncated };
}

/** @param {Record<string, any>} a @param {Record<string, any>} b */
function comparableKeys(a, b) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of META_KEYS) keys.delete(key);
    if (mirrorsHandle(a) && mirrorsHandle(b)) keys.delete('fileId');
    return keys;
}

/** A generated presentation repeats its sourceHandle id at the top level.
 * Only ignore this exact alias. A business field called fileId still counts.
 * @param {Record<string, any>} value
 */
function mirrorsHandle(value) {
    return value.sourceHandle?.kind === 'generated_file' && typeof value.fileId === 'string'
        && !!value.fileId && value.fileId === value.sourceHandle.fileId;
}

module.exports = { diffJson, META_KEYS, MAX_DEPTH };

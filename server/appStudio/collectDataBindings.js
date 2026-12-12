// @typecheck
/**
 * App Studio — SHARED server-side data-binding collector.
 *
 * Walks a definition's screens → sections → nodes and returns every data
 * binding (kinds record / records / dataset) a component reads, tagged with
 * the node id and the top-level prop it hangs off:
 *
 *   collectDataBindings(def, screenId?) → [{ nodeId, prop, binding }]
 *
 * This mirrors the CLIENT collector (agent-hub runtime AppDataScope.collectDataBindings,
 * which returns { cacheKey, binding }) but is the single SERVER-side
 * implementation — the same "one engine, two runtimes" precedent as @shared/expr.
 * The server dry-run (appDryRun.js) consumes it; a future wave can converge the
 * client onto it too. Keeping it in its own module means appDryRun does NOT
 * re-implement a third copy of the walk.
 *
 * A code_component reads through `props.values`: its bindings are tagged `values.<prop>`, the
 * name the component's code declares, and its queries `queries.<name>`. A query's placeholders
 * (`{ "param": "<name>" }`, filled by the broker from the code) come out filled with a neutral value
 * of their declared type, so every reader of this list gets a binding it can read as it stands.
 * collectAppDataBindings walks the draft and the published snapshot of an app.
 *
 * Pure and defensive: malformed nodes are skipped, never thrown on. A data
 * binding's own fields are not descended into (a filter's formula value is not
 * itself a fetched data binding).
 */

'use strict';

const { withSampleParams } = require('./code/queryPlaceholders.mts');

const DATA_BINDING_KINDS = new Set(['record', 'records', 'aggregate', 'dataset']);

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The declared params of the query `name` of the code component `component` ({} when undeclared).
 * @param {unknown} def
 * @param {unknown} component
 * @param {string} name
 */
function queryParams(def, component, name) {
    /** @type {(o: unknown, k: string) => unknown} an own member of a plain object, else undefined */
    const member = (o, k) => {
        const rec = /** @type {Record<string, unknown>} */ (o);
        return isPlainObject(o) && Object.hasOwn(rec, k) ? rec[k] : undefined;
    };
    if (typeof component !== 'string') return {};
    const params = member(member(member(member(def, 'codeComponents'), component), 'queries'), name);
    return isPlainObject(member(params, 'params')) ? member(params, 'params') : {};
}

/** A stable-ish fingerprint of a binding for de-duplication within one (node, prop). */
function bindingFingerprint(binding) {
    try { return JSON.stringify(binding); } catch { return String(binding && binding.kind); }
}

/**
 * Collect every record/records/dataset binding on the target screen(s).
 *
 * @param {{ screens?: unknown } | null | undefined} def — a canonical app definition (walked defensively)
 * @param {string} [screenId] - when given, only that screen is walked; otherwise
 *                             every screen. An unknown id yields no bindings.
 * @returns {Array<{nodeId:string|null, prop:string, binding:any}>}
 */
function collectDataBindings(def, screenId = null) {
    const screens = (def && Array.isArray(def.screens)) ? def.screens : [];
    const targetScreens = screenId
        ? screens.filter((s) => isPlainObject(s) && s.id === screenId)
        : screens;

    const out = [];
    const seen = new Set();

    /**
     * @param {string} prop
     */
    const pushBinding = (nodeId, prop, binding) => {
        const key = `${nodeId}\u0000${prop}\u0000${bindingFingerprint(binding)}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ nodeId, prop, binding });
    };

    // Deep-scan one prop value for data bindings (a binding can sit directly on
    // the prop, or nested inside an array/object the prop holds — e.g. a stat's
    // value, a list item source).
    /**
     * @param {string} prop
     */
    const visitValue = (nodeId, prop, value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            for (const v of value) visitValue(nodeId, prop, v);
            return;
        }
        if (typeof value.kind === 'string' && DATA_BINDING_KINDS.has(value.kind)) {
            pushBinding(nodeId, prop, value);
            return; // a binding's own fields never hold nested fetched bindings
        }
        for (const v of Object.values(value)) visitValue(nodeId, prop, v);
    };

    const visitNode = (node) => {
        if (!isPlainObject(node)) return;
        const nodeId = typeof node.id === 'string' ? node.id : null;
        const props = isPlainObject(node.props) ? node.props : {};
        for (const [prop, value] of Object.entries(props)) {
            // A code component's bindings are named by the prop its code declares: `values.<prop>`.
            // Its queries are named the same way: `queries.<name>`.
            if (node.type === 'code_component' && (prop === 'values' || prop === 'queries') && isPlainObject(value)) {
                for (const [name, v] of Object.entries(value)) {
                    visitValue(nodeId, `${prop}.${name}`, prop === 'queries' ? withSampleParams(v, queryParams(def, props.component, name)) : v);
                }
            } else visitValue(nodeId, prop, value);
        }
        for (const child of Array.isArray(node.children) ? node.children : []) visitNode(child);
    };

    for (const screen of targetScreens) {
        if (!isPlainObject(screen)) continue;
        for (const section of Array.isArray(screen.sections) ? screen.sections : []) {
            if (!isPlainObject(section)) continue;
            for (const node of Array.isArray(section.children) ? section.children : []) visitNode(node);
        }
    }
    return out;
}

/**
 * The bindings of an app in both of its states: the working draft and the published snapshot,
 * each entry tagged with `snapshot`. What a published app reads keeps counting while the draft
 * moves on, so a reader of "what reads this table" sees both.
 *
 * @param {{ definition?: unknown, publishedDefinition?: unknown } | null | undefined} app
 * @returns {Array<ReturnType<typeof collectDataBindings>[number] & { snapshot: 'draft'|'published' }>}
 */
function collectAppDataBindings(app) {
    /** @param {unknown} def */
    const of = (def) => collectDataBindings(def && typeof def === 'object' ? /** @type {{ screens?: unknown }} */ (def) : null);
    const draft = of(app && app.definition).map((b) => ({ ...b, snapshot: /** @type {'draft'} */ ('draft') }));
    const published = of(app && app.publishedDefinition).map((b) => ({ ...b, snapshot: /** @type {'published'} */ ('published') }));
    return [...draft, ...published];
}

module.exports = { collectDataBindings, collectAppDataBindings, DATA_BINDING_KINDS };

/** @typedef {string | number | boolean | null | undefined | JsonValue[] | { [k: string]: JsonValue }} JsonValue */

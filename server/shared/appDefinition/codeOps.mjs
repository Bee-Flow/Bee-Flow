// @typecheck strict
/**
 * App Studio: definition ops for code components (`codeComponents` and the placed
 * `code_component` nodes). Re-exported by definitionOps.mjs; same rules: pure, structural
 * sharing, the same definition back when nothing changes.
 */

import { mapAllNodes } from './tree.mjs';

/** @typedef {Record<string, unknown>} Obj */

/** @param {unknown} v @returns {v is Obj} */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * A frame's props define the reviewed module, inputs and capability wiring.
 * Bind data inside those inputs. An outer formula must never replace them.
 * @param {unknown} type
 */
export function hasFixedFrameProps(type) {
    return type === 'code_component' || type === 'react_block' || type === 'custom_block';
}

/**
 * `obj` with the key `from` renamed to `to`, keeping the key order; the same object when there is
 * nothing to move.
 * @param {unknown} obj @param {string} from @param {string} to
 */
function renameKey(obj, from, to) {
    if (!isObj(obj) || !Object.hasOwn(obj, from) || Object.hasOwn(obj, to)) return obj;
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k === from ? to : k, v]));
}

/**
 * Rename the prop `from` of the code component `component` to `to`: in its declaration
 * (codeComponents.<component>.props) and in the values of every instance of that component.
 * Each side moves only where `from` is there and `to` is not, so the op also carries instances
 * over after the declaration was renamed by hand. Returns the same definition when nothing moves.
 * @param {any} def
 * @param {string} component
 * @param {string} from
 * @param {string} to
 * @returns {any}
 */
export function renameCodeProp(def, component, from, to) {
    if (!isObj(def) || typeof from !== 'string' || typeof to !== 'string' || !from || !to || from === to) return def;
    let next = def;
    const all = isObj(def.codeComponents) ? def.codeComponents : null;
    const decl = all ? all[component] : null;
    if (all && isObj(decl)) {
        const props = renameKey(decl.props, from, to);
        if (props !== decl.props) next = { ...def, codeComponents: { ...all, [component]: { ...decl, props } } };
    }
    return mapAllNodes(next, (/** @type {any} */ node) => {
        if (node.type !== 'code_component' || !isObj(node.props) || node.props.component !== component) return node;
        const values = renameKey(node.props.values, from, to);
        return values === node.props.values ? node : { ...node, props: { ...node.props, values } };
    });
}

/** A public entry and its extra pages are never eligible for a full code screen.
 * @param {Obj} def
 * @returns {Set<string>}
 */
export function publicScreenIds(def) {
    const access = isObj(def.publicAccess) ? def.publicAccess : {};
    const ids = Array.isArray(access.screenIds) ? access.screenIds.filter(s => typeof s === 'string') : [];
    if (typeof access.entryScreenId === 'string') ids.push(access.entryScreenId);
    return new Set(ids);
}

/** Match a whole page, never a component nested inside a layout or sitting alongside another control.
 * @param {unknown} screen
 * @returns {Obj | null}
 */
export function singleCodeNode(screen) {
    if (!isObj(screen) || !Array.isArray(screen.sections) || screen.sections.length !== 1) return null;
    const section = screen.sections[0];
    const children = isObj(section) ? section.children : undefined;
    if (!Array.isArray(children) || children.length !== 1) return null;
    return isObj(children[0]) && children[0].type === 'code_component' ? children[0] : null;
}

/** Keep all ids, visibility rules, wiring and custom styles. The caller checks the app's code and public-page gates.
 * @param {Obj} screen
 * @param {string} component
 * @returns {Obj | null}
 */
export function fillCodeScreen(screen, component) {
    if (screen.kind && screen.kind !== 'page') return null;
    const node = singleCodeNode(screen);
    if (!node || !isObj(node.props) || node.props.component !== component) return null;
    const section = /** @type {Obj[]} */ (screen.sections)[0];
    const child = { ...node, style: { ...(isObj(node.style) ? node.style : {}), span: 12, height: 'fill' } };
    const style = { ...(isObj(section.style) ? section.style : {}), height: 'fill' };
    return { ...screen, kind: 'code', maxWidth: 'full', sections: [{ ...section, style, children: [child] }] };
}

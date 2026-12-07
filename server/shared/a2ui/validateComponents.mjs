// @typecheck strict
/**
 * A2UI validation of components: one component against its catalogue entry, and a surface's whole component tree
 * once the call is applied (a `root`, every reference resolving, no loops, not too deep, not too many, and not
 * drawing too many once shared children and templates are expanded).
 */

import { BASIC_COMPONENTS } from './catalog.mjs';
import { BEEFLOW_COMPONENTS, HTML_COMPONENT_NAMES } from './catalogBeeflow.mjs';
import { A2UI_LIMITS, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID } from './limits.mjs';
import { hasOwn, isA2uiIdentifier, isPlainObject } from './util.mjs';
import { getPointer, resolvePath } from './pointer.mjs';
import { checkDynamic, checkLiteralNumber, child, isBindingPath, onlyKeys, typeName } from './validateValues.mjs';
import { checkAccessibility, checkAction, checkCheckRules, checkIcon, checkMetadata, checkSpecialString } from './validateProps.mjs';
import { BEEFLOW_PROP_CHECKS, checkHtmlComponent } from './validateBeeflow.mjs';

/** @typedef {import('./catalog.mjs').A2uiPropSpec} A2uiPropSpec */
/** @typedef {import('./index.mjs').A2uiSurface} A2uiSurface */
/** @typedef {import('./index.mjs').A2uiComponent} A2uiComponent */
/** @typedef {import('./validateValues.mjs').ValueChecker} ValueChecker */
/** @typedef {import('./catalog.mjs').A2uiPropKind} A2uiPropKind */
/** @typedef {import('./validateBeeflow.mjs').PropCheck} PropCheck */

const RESERVED_KEY = /^@([^@]|$)/;
const LEGACY_KEYS = { checks: '@checks', accessibility: '@accessibility', metadata: '@metadata', catalogId: '@catalogId' };
const ID_HINT = 'use letters, digits and _ (not starting with a digit, no - or spaces), at most 64 characters, such as "submit_button"';

/**
 * One component of a components list. Ids seen earlier in the same list are in `seen`.
 * @param {unknown} comp
 * @param {string} path
 * @param {ValueChecker} c
 * @param {Set<string>} seen
 */
export function checkComponent(comp, path, c, seen) {
    if (!isPlainObject(comp)) {
        c.fail(path, `A component is an object with "id" and "component", got ${typeName(comp)}.`);
        return;
    }
    const id = comp.id;
    if (!isA2uiIdentifier(id)) {
        c.fail(child(path, 'id'), `Component id ${JSON.stringify(id)} is not valid: ${ID_HINT}.`);
    } else if (seen.has(id)) {
        c.fail(child(path, 'id'), `The id "${id}" appears twice in this components list; ids are unique per surface.`);
    } else {
        seen.add(id);
    }
    const type = comp.component;
    if (type === 'Surface') {
        c.fail(child(path, 'component'), '"Surface" is the reserved container createSurface makes; give the top component the id "root" instead.');
        return;
    }
    if (typeof type !== 'string' || !hasOwn(c.catalog.components, type)) {
        unknownComponent(type, child(path, 'component'), c);
        return;
    }
    if (!checkHtmlComponent(type, comp, path, c)) return;
    const spec = c.catalog.components[type];
    for (const [key, value] of Object.entries(comp)) checkKey(type, key, value, child(path, key), c);
    for (const [prop, propSpec] of Object.entries(spec.props)) {
        if (propSpec.required && !hasOwn(comp, prop)) c.fail(path, `${type} needs the property "${prop}" (${propSpec.description}).`);
    }
}

/**
 * @param {unknown} type
 * @param {string} path
 * @param {ValueChecker} c
 */
function unknownComponent(type, path, c) {
    const names = c.catalog.names.filter((n) => c.allowHtml || !HTML_COMPONENT_NAMES.includes(n));
    const elsewhere = typeof type === 'string' && hasOwn(BEEFLOW_COMPONENTS, type) && !HTML_COMPONENT_NAMES.includes(type)
        ? ` ${type} is in the Bee Flow catalogue: create the surface with "catalogId": "${BEEFLOW_CATALOG_ID}".` : '';
    c.fail(path, `Unknown component ${JSON.stringify(type)}; use one of: ${names.join(', ')}.${elsewhere}`);
}

/**
 * @param {string} type
 * @param {string} key
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkKey(type, key, value, path, c) {
    const spec = c.catalog.components[type];
    if (key === 'id' || key === 'component') return;
    if (key === '@catalogId') {
        const basic = value === BASIC_CATALOG_ID && hasOwn(BASIC_COMPONENTS, type);
        if (value !== c.catalog.id && !basic) c.fail(path, `This surface uses the catalogue "${c.catalog.id}"; leave @catalogId out or use that id.`, 'UNSUPPORTED');
    } else if (key === '@accessibility') {
        checkAccessibility(value, path, c);
    } else if (key === '@metadata') {
        checkMetadata(value, path, c);
    } else if (key === '@checks') {
        if (spec.checkable) checkCheckRules(value, path, c);
        else c.fail(path, `${type} does not take @checks; only ${c.catalog.names.filter((n) => c.catalog.components[n].checkable).join(', ')} do.`);
    } else if (RESERVED_KEY.test(key)) {
        c.fail(path, `"${key}" is not a component directive; the @ keys of a component are @checks, @accessibility, @metadata and @catalogId.`);
    } else if (hasOwn(spec.props, key)) {
        checkProp(spec.props[key], value, path, c);
    } else if (hasOwn(LEGACY_KEYS, key)) {
        c.fail(path, `Write "${LEGACY_KEYS[/** @type {keyof typeof LEGACY_KEYS} */ (key)]}" instead of "${key}" (A2UI v1.0).`);
    } else {
        c.fail(path, `${type} has no property "${key}"; its properties: ${Object.keys(spec.props).join(', ')}.`);
    }
}

/** @type {Record<A2uiPropKind, PropCheck>} */
const PROP_CHECKS = /** @type {Record<A2uiPropKind, PropCheck>} */ ({
    ...BEEFLOW_PROP_CHECKS,
    string: (s, v, p, c) => checkDynamic(v, 'string', p, c, 1),
    number: (s, v, p, c) => checkDynamic(v, 'number', p, c, 1),
    boolean: (s, v, p, c) => checkDynamic(v, 'boolean', p, c, 1),
    stringList: (s, v, p, c) => checkDynamic(v, 'stringList', p, c, 1),
    value: (s, v, p, c) => checkDynamic(v, 'value', p, c, 1),
    mediaUrl: (s, v, p, c) => checkSpecialString(v, 'mediaUrl', p, c),
    dateTime: (s, v, p, c) => checkSpecialString(v, 'dateTime', p, c),
    componentId: (s, v, p, c) => {
        if (!isA2uiIdentifier(v)) c.fail(p, `Expected the id of another component, got ${typeName(v)}.`);
    },
    childList: (s, v, p, c) => checkChildList(v, p, c),
    enum: (s, v, p, c) => {
        const values = s.values || [];
        if (!values.includes(/** @type {string} */ (v))) c.fail(p, `Expected one of ${values.join(', ')}, got ${typeName(v)}.`);
    },
    literalNumber: (s, v, p, c) => checkLiteralNumber(v, null, p, c),
    literalInteger: (s, v, p, c) => checkLiteralNumber(v, s.min ?? 0, p, c),
    literalBoolean: (s, v, p, c) => {
        if (typeof v !== 'boolean') c.fail(p, `Expected true or false, got ${typeName(v)}.`);
    },
    action: (s, v, p, c) => checkAction(v, p, c),
    tabs: (s, v, p, c) => checkTabs(v, p, c),
    options: (s, v, p, c) => checkOptions(v, p, c),
    icon: (s, v, p, c) => checkIcon(v, p, c),
});

/**
 * @param {A2uiPropSpec} spec
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkProp(spec, value, path, c) {
    PROP_CHECKS[spec.kind](spec, value, path, c);
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkChildList(value, path, c) {
    if (Array.isArray(value)) {
        if (value.length > A2UI_LIMITS.componentsPerSurface) c.fail(path, `A component may have at most ${A2UI_LIMITS.componentsPerSurface} children.`);
        value.forEach((id, i) => {
            if (!isA2uiIdentifier(id)) c.fail(child(path, i), `Expected a child component id, got ${typeName(id)}; children are referenced by id, never written inline.`);
        });
        return;
    }
    if (!isPlainObject(value)) {
        c.fail(path, 'children is an array of component ids or a template {"componentId": "item", "path": "/items"}.');
        return;
    }
    onlyKeys(value, ['componentId', 'path'], path, c, 'A template');
    if (!isA2uiIdentifier(value.componentId)) c.fail(child(path, 'componentId'), 'A template needs "componentId": the id of the component drawn for each item.');
    if (!isBindingPath(value.path)) c.fail(child(path, 'path'), 'A template needs "path": a JSON Pointer to an array in the data model, such as "/items".');
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkTabs(value, path, c) {
    if (!Array.isArray(value) || value.length < 1 || value.length > A2UI_LIMITS.options) {
        c.fail(path, `tabs is an array of 1 to ${A2UI_LIMITS.options} {"title": ..., "child": "id"} objects.`);
        return;
    }
    value.forEach((tab, i) => {
        const p = child(path, i);
        if (!isPlainObject(tab)) {
            c.fail(p, 'A tab is {"title": "...", "child": "id"}.');
            return;
        }
        onlyKeys(tab, ['title', 'child'], p, c, 'A tab');
        if (!hasOwn(tab, 'title')) c.fail(p, 'A tab needs a title.');
        else checkDynamic(tab.title, 'string', child(p, 'title'), c, 1);
        if (!isA2uiIdentifier(tab.child)) c.fail(child(p, 'child'), 'A tab needs "child": the id of the component it shows.');
    });
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkOptions(value, path, c) {
    if (!Array.isArray(value) || value.length > A2UI_LIMITS.options) {
        c.fail(path, `options is an array of at most ${A2UI_LIMITS.options} {"label": ..., "value": "..."} objects.`);
        return;
    }
    const values = new Set();
    value.forEach((option, i) => {
        const p = child(path, i);
        if (!isPlainObject(option)) {
            c.fail(p, 'An option is {"label": "...", "value": "..."}.');
            return;
        }
        onlyKeys(option, ['label', 'value'], p, c, 'An option');
        if (!hasOwn(option, 'label')) c.fail(p, 'An option needs a label.');
        else checkDynamic(option.label, 'string', child(p, 'label'), c, 1);
        if (typeof option.value !== 'string') c.fail(child(p, 'value'), 'An option value is a literal string.');
        else if (values.has(option.value)) c.fail(child(p, 'value'), `The option value "${option.value}" appears twice.`);
        else values.add(option.value);
    });
}

/**
 * The components a component refers to, with the pointer suffix of each reference.
 * @param {A2uiComponent} comp
 * @returns {Array<{ id: string, suffix: string }>}
 */
export function referencesOf(comp) {
    const spec = hasOwn(BEEFLOW_COMPONENTS, comp.component) ? BEEFLOW_COMPONENTS[comp.component] : null;
    if (!spec) return [];
    /** @type {Array<{ id: string, suffix: string }>} */
    const out = [];
    for (const [prop, propSpec] of Object.entries(spec.props)) {
        const value = hasOwn(comp, prop) ? comp[prop] : undefined;
        const base = child('', prop);
        if (propSpec.kind === 'componentId' && typeof value === 'string') out.push({ id: value, suffix: base });
        if (propSpec.kind === 'childList' && Array.isArray(value)) value.forEach((id, i) => typeof id === 'string' && out.push({ id, suffix: child(base, i) }));
        if (propSpec.kind === 'childList' && isPlainObject(value) && typeof value.componentId === 'string') out.push({ id: value.componentId, suffix: child(base, 'componentId') });
        if (propSpec.kind === 'tabs' && Array.isArray(value)) value.forEach((tab, i) => isPlainObject(tab) && typeof tab.child === 'string' && out.push({ id: tab.child, suffix: child(child(base, i), 'child') }));
    }
    return out;
}

/**
 * A surface's component tree after the call: at most componentsPerSurface components, a `root`, every reference
 * to a component that exists, no loop, at most A2UI_LIMITS.depth levels.
 * @param {A2uiSurface} surface
 * @param {{ path: string, comps: Map<string, string> }} source  where the call last touched the surface, and where
 *   it defined each component
 * @param {ValueChecker} c
 */
export function checkComponentTree(surface, source, c) {
    const components = surface.components;
    const ids = Object.keys(components);
    if (!ids.length) return;
    if (ids.length > A2UI_LIMITS.componentsPerSurface) {
        c.fail(source.path, `Surface "${surface.surfaceId}" would hold ${ids.length} components; at most ${A2UI_LIMITS.componentsPerSurface} are allowed.`);
        return;
    }
    if (!hasOwn(components, 'root')) {
        c.fail(source.path, `Surface "${surface.surfaceId}" has no component with id "root"; the top component of the tree must have the id "root".`);
    }
    let missing = false;
    for (const id of ids) {
        for (const ref of referencesOf(components[id])) {
            if (hasOwn(components, ref.id)) continue;
            missing = true;
            const at = source.comps.get(id);
            c.fail(at ? at + ref.suffix : source.path, `Component "${id}" refers to "${ref.id}", which this surface does not have; add a component with that id or refer to an existing one.`);
        }
    }
    if (!missing) checkLoopsAndDepth(surface, source, c);
}

/**
 * @param {A2uiSurface} surface
 * @param {{ path: string, comps: Map<string, string> }} source
 * @param {ValueChecker} c
 */
function checkLoopsAndDepth(surface, source, c) {
    const components = surface.components;
    /** @type {Map<string, number>} height of a finished component */
    const height = new Map();
    const visiting = new Set();
    /** @type {string | null} */
    let loop = null;
    /** @param {string} id @returns {number} */
    const visit = (id) => {
        const known = height.get(id);
        if (known !== undefined) return known;
        if (visiting.has(id)) {
            loop = loop || id;
            return 0;
        }
        visiting.add(id);
        let h = 1;
        for (const ref of referencesOf(components[id])) h = Math.max(h, 1 + visit(ref.id));
        visiting.delete(id);
        height.set(id, h);
        return h;
    };
    for (const id of Object.keys(components)) visit(id);
    if (loop) {
        c.fail(source.comps.get(loop) || source.path, `Component "${loop}" contains itself through its children; a component tree cannot loop.`);
        return;
    }
    const depth = height.get('root') ?? 0;
    if (depth > A2UI_LIMITS.depth) {
        c.fail(source.path, `Surface "${surface.surfaceId}" is ${depth} levels deep; at most ${A2UI_LIMITS.depth} are allowed.`);
        return;
    }
    if (countA2uiNodes(surface.components, surface.dataModel, A2UI_LIMITS.renderedNodes) > A2UI_LIMITS.renderedNodes) {
        c.fail(source.path, `Surface "${surface.surfaceId}" would draw more than ${A2UI_LIMITS.renderedNodes} components: a child listed several times, or a template inside a template, multiplies them. Share fewer children, and give a template inside a template a relative path.`);
    }
}

/**
 * A template's items as the chat draws them: the list it repeats over, from the scope it sits in, and how many items
 * (at most A2UI_LIMITS.templateItems). Null when the value is not a template.
 * @param {unknown} value  a childList value
 * @param {string} scope
 * @param {unknown} model
 * @returns {{ id: string, list: string, items: number } | null}
 */
function templateItems(value, scope, model) {
    if (!isPlainObject(value) || typeof value.componentId !== 'string' || typeof value.path !== 'string') return null;
    const list = resolvePath(value.path, scope);
    const items = getPointer(model, list);
    return { id: value.componentId, list, items: Array.isArray(items) ? Math.min(items.length, A2UI_LIMITS.templateItems) : 0 };
}

/**
 * Where a component's children are drawn: each listed child (a child, a tab, a list of ids) in the component's own
 * scope, and each template with its items. Null for a component the catalogue does not have (nothing is drawn).
 * @param {A2uiComponent} comp
 * @param {string} scope
 * @param {unknown} model
 * @returns {{ listed: string[], templates: Array<{ id: string, list: string, items: number }> } | null}
 */
function childrenDrawn(comp, scope, model) {
    if (!hasOwn(BEEFLOW_COMPONENTS, comp.component)) return null;
    /** @type {Array<{ id: string, list: string, items: number }>} */
    const templates = [];
    for (const [prop, propSpec] of Object.entries(BEEFLOW_COMPONENTS[comp.component].props)) {
        const template = propSpec.kind === 'childList' && hasOwn(comp, prop) ? templateItems(comp[prop], scope, model) : null;
        if (template) templates.push(template);
    }
    const isTemplate = (/** @type {string} */ suffix) => suffix.endsWith('/componentId');
    return { listed: referencesOf(comp).filter((r) => !isTemplate(r.suffix)).map((r) => r.id), templates };
}

/**
 * How many components a surface draws from `root`, walked the way the chat draws it: every listed child, every
 * template item (at most A2UI_LIMITS.templateItems per template, in the scope of its item), a node that would
 * contain itself or lies deeper than A2UI_LIMITS.depth stops there. A component listed twice is counted twice.
 * Stops counting once past `cap`, so the walk costs at most about `cap` steps whatever the tree.
 * @param {Record<string, A2uiComponent>} components
 * @param {unknown} model  the surface's data model
 * @param {number} cap
 * @returns {number}  the count, or a number above `cap`
 */
export function countA2uiNodes(components, model, cap) {
    let count = 0;
    /** @param {string} id @param {string} scope @param {string[]} trail */
    const walk = (id, scope, trail) => {
        if (count > cap || trail.includes(id) || trail.length >= A2UI_LIMITS.depth || !hasOwn(components, id)) return;
        const drawn = childrenDrawn(components[id], scope, model);
        if (!drawn) return;
        count += 1;
        const below = [...trail, id];
        for (const childId of drawn.listed) walk(childId, scope, below);
        for (const t of drawn.templates) {
            for (let i = 0; i < t.items && count <= cap; i++) walk(t.id, `${t.list}/${i}`, below);
        }
    };
    walk('root', '', []);
    return count;
}

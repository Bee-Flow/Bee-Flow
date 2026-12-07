// @typecheck strict
/**
 * A2UI: the data model through JSON Pointers (RFC 6901).
 *
 * A binding's path is absolute (`/user/name`, from the root of the data model) or, inside a template item,
 * relative (`name`, from the item's scope such as `/users/0`). `/` alone means the whole model, like '' does.
 *
 * setPointer never changes its input: it copies the objects and arrays along the path. Setting null or undefined
 * deletes the key (an array element is removed); missing intermediate objects are created. `__proto__`,
 * `constructor` and `prototype` are never read or written.
 */

import { hasOwn, isPlainObject, isUnsafeKey, withKey } from './util.mjs';

/**
 * Whether `value` is an absolute JSON Pointer: '' or `/`-separated tokens where `~` is only `~0` or `~1`.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isJsonPointer(value) {
    if (typeof value !== 'string') return false;
    if (value === '') return true;
    if (!value.startsWith('/')) return false;
    return !/~(?![01])/.test(value);
}

/**
 * The tokens of a pointer ('' and `/` have none).
 * @param {string} pointer
 * @returns {string[]}
 */
export function pointerTokens(pointer) {
    if (pointer === '' || pointer === '/') return [];
    return pointer.slice(1).split('/').map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * A binding path made absolute: an absolute path stays (`/` becomes ''), a relative one is appended to the scope.
 * @param {string} path
 * @param {string} [scope] the absolute pointer of the template item, '' at the root
 * @returns {string}
 */
export function resolvePath(path, scope = '') {
    if (path.startsWith('/')) return path === '/' ? '' : path;
    const base = scope === '/' ? '' : scope;
    if (path === '' || path === '.') return base;
    return `${base}/${path}`;
}

/**
 * The value at `pointer`, or undefined when any step is missing.
 * @param {unknown} model
 * @param {string} pointer
 * @returns {unknown}
 */
export function getPointer(model, pointer) {
    let current = model;
    for (const token of pointerTokens(pointer)) {
        if (isUnsafeKey(token)) return undefined;
        if (Array.isArray(current)) {
            if (!/^(0|[1-9]\d*)$/.test(token)) return undefined;
            current = current[Number(token)];
        } else if (current !== null && typeof current === 'object') {
            if (!hasOwn(current, token)) return undefined;
            current = /** @type {Record<string, unknown>} */ (current)[token];
        } else {
            return undefined;
        }
    }
    return current;
}

/**
 * A copy of `model` with `value` at `pointer` (null or undefined deletes). The root takes a plain object only;
 * anything else there gives an empty model.
 * @param {Record<string, unknown>} model
 * @param {string} pointer
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
export function setPointer(model, pointer, value) {
    const tokens = pointerTokens(pointer);
    if (tokens.length === 0) return isPlainObject(value) ? value : {};
    if (tokens.some(isUnsafeKey)) return model;
    const next = setIn(model, tokens, 0, value);
    return isPlainObject(next) ? next : model;
}

/**
 * @param {unknown} node
 * @param {string[]} tokens
 * @param {number} i
 * @param {unknown} value
 * @returns {unknown}
 */
function setIn(node, tokens, i, value) {
    if (Array.isArray(node)) return setInArray(node, tokens, i, value);
    /** @type {Record<string, unknown>} */
    const obj = node !== null && typeof node === 'object' ? /** @type {Record<string, unknown>} */ (node) : {};
    return setInObject(obj, tokens, i, value);
}

/**
 * @param {unknown[]} node
 * @param {string[]} tokens
 * @param {number} i
 * @param {unknown} value
 * @returns {unknown[]}
 */
function setInArray(node, tokens, i, value) {
    const token = tokens[i];
    const remove = value === null || value === undefined;
    const index = token === '-' ? node.length : /^(0|[1-9]\d*)$/.test(token) ? Number(token) : -1;
    if (index < 0 || index > node.length || (remove && index >= node.length)) return node;
    const copy = node.slice();
    if (i < tokens.length - 1) {
        copy[index] = setIn(node[index], tokens, i + 1, value);
    } else if (remove) {
        copy.splice(index, 1);
    } else {
        copy[index] = value;
    }
    return copy;
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string[]} tokens
 * @param {number} i
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function setInObject(obj, tokens, i, value) {
    const token = tokens[i];
    const remove = value === null || value === undefined;
    if (i === tokens.length - 1) {
        if (!remove) return withKey(obj, token, value);
        if (!hasOwn(obj, token)) return obj;
        const copy = { ...obj };
        delete copy[token];
        return copy;
    }
    const child = hasOwn(obj, token) ? obj[token] : undefined;
    if (remove && (child === null || typeof child !== 'object')) return obj;
    return withKey(obj, token, setIn(child, tokens, i + 1, value));
}

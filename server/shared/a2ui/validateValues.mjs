// @typecheck strict
/**
 * A2UI validation, the inside of a component: every property against its kind in the basic catalogue, dynamic
 * values (`{"@path"}`, `{"@call"}`), function calls and their arguments, formatString templates and regex
 * patterns. The component-level properties built on these (actions, @checks, @accessibility, @metadata, icons, media
 * URLs, dates) are in validateProps.mjs.
 *
 * Every problem goes to the Report as one error in the protocol's standard format, with a JSON Pointer into the
 * submitted messages and one sentence the AI can act on. Component references are collected here and resolved
 * by validate.mjs once the whole call is applied.
 */

import { BASIC_FUNCTIONS } from './catalog.mjs';
import { parseTemplate } from './expression.mjs';
import { A2UI_LIMITS, BASIC_CATALOG_ID } from './limits.mjs';
import { isJsonPointer } from './pointer.mjs';
import { checkA2uiRegex } from './regex.mjs';
import { hasOwn, isPlainObject, isUnsafeKey } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiError} A2uiError */
/** @typedef {import('./catalog.mjs').A2uiPropSpec} A2uiPropSpec */
/** @typedef {import('./catalog.mjs').A2uiArgSpec} A2uiArgSpec */
/** @typedef {import('./catalog.mjs').A2uiReturnType} A2uiReturnType */
/** @typedef {'string' | 'number' | 'boolean' | 'stringList' | 'value'} DynamicKind */
/** @typedef {{ expected: readonly A2uiReturnType[] | null, allowOpenUrl: boolean, depth: number, where?: string }} CallOptions */

/** Errors reported per call at most; the AI fixes these first and sends the call again. */
const MAX_ERRORS = 25;
const RESERVED_KEY = /^@([^@]|$)/;
const OPEN_URL_LITERAL = /^(?:https?:\/\/[^\s]+|mailto:[^\s]+)$/i;

/** @type {Record<DynamicKind, readonly A2uiReturnType[]>} */
export const RETURNS_FOR = {
    string: ['string', 'any'], number: ['number', 'any'], boolean: ['boolean', 'validationResult', 'any'], stringList: ['array', 'any'],
    value: ['string', 'number', 'boolean', 'array', 'object', 'validationResult', 'any'],
};

/** @type {Record<DynamicKind, string>} */
const KIND_TEXT = { string: 'a string', number: 'a number', boolean: 'true or false', stringList: 'an array of strings', value: 'a value' };

/** The errors of one validation call, capped. */
export class Report {
    constructor() {
        /** @type {A2uiError[]} */
        this.errors = [];
    }

    /**
     * @param {A2uiError['code']} code
     * @param {string} surfaceId
     * @param {string} path
     * @param {string} message
     */
    add(code, surfaceId, path, message) {
        if (this.errors.length < MAX_ERRORS) this.errors.push({ code, surfaceId, path, message });
    }

    get full() { return this.errors.length >= MAX_ERRORS; }
}

/**
 * Where values are checked: the report, the surface the errors belong to, and the component references found.
 */
export class ValueChecker {
    /**
     * @param {Report} report
     * @param {string} surfaceId
     */
    constructor(report, surfaceId) {
        this.report = report;
        this.surfaceId = surfaceId;
    }

    /**
     * @param {string} path
     * @param {string} message
     * @param {A2uiError['code']} [code]
     */
    fail(path, message, code = 'VALIDATION_FAILED') {
        this.report.add(code, this.surfaceId, path, message);
    }
}

/**
 * The JSON type of a value, for messages.
 * @param {unknown} value
 */
export function typeName(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    if (typeof value === 'object') return 'an object';
    if (typeof value === 'string') return `the string ${JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value)}`;
    return `${typeof value} ${String(value)}`;
}

/**
 * @param {string} base
 * @param {string | number} token
 */
export function child(base, token) {
    return `${base}/${String(token).replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

/**
 * Keys an object may not have beyond `allowed`; each extra key is an error.
 * @param {Record<string, unknown>} obj
 * @param {readonly string[]} allowed
 * @param {string} path
 * @param {ValueChecker} c
 * @param {string} what
 */
export function onlyKeys(obj, allowed, path, c, what) {
    let ok = true;
    for (const key of Object.keys(obj)) {
        if (!allowed.includes(key)) {
            c.fail(child(path, key), `${what} has no property "${key}"; allowed: ${allowed.join(', ')}.`);
            ok = false;
        }
    }
    return ok;
}

/**
 * A binding path: absolute (a JSON Pointer) or relative (no leading slash).
 * @param {unknown} path
 */
export function isBindingPath(path) {
    if (typeof path !== 'string') return false;
    return path.startsWith('/') ? isJsonPointer(path) : isJsonPointer(`/${path}`);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isDirective(value) {
    return isPlainObject(value) && (hasOwn(value, '@path') || hasOwn(value, '@call'));
}

/**
 * A Dynamic* value: a literal of the kind, a binding, or a function call returning the kind.
 * @param {unknown} value
 * @param {DynamicKind} kind
 * @param {string} path
 * @param {ValueChecker} c
 * @param {number} depth
 */
export function checkDynamic(value, kind, path, c, depth) {
    if (isDirective(value)) {
        checkDirective(value, path, c, { expected: RETURNS_FOR[kind], allowOpenUrl: false, depth });
        return;
    }
    const ok = kind === 'string' ? typeof value === 'string'
        : kind === 'number' ? typeof value === 'number' && Number.isFinite(value)
            : kind === 'boolean' ? typeof value === 'boolean'
                : kind === 'stringList' ? Array.isArray(value) && value.every((v) => typeof v === 'string')
                    : true;
    if (!ok) {
        c.fail(path, `Expected ${KIND_TEXT[kind]}, a {"@path": ...} binding or a {"@call": ...} function call, got ${typeName(value)}.`);
        return;
    }
    if (kind === 'value') checkLiteral(value, path, c, depth);
}

/**
 * A binding or a function call.
 * @param {Record<string, unknown>} obj
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
export function checkDirective(obj, path, c, opts) {
    if (!hasOwn(obj, '@path')) {
        checkCall(obj, path, c, opts);
        return;
    }
    if (Object.keys(obj).length !== 1) {
        c.fail(path, 'A binding is {"@path": "/some/path"} with no other keys.');
    } else if (!isBindingPath(obj['@path'])) {
        c.fail(child(path, '@path'), 'A @path is a JSON Pointer such as "/user/name" (or "name" inside a template); "~" must be written ~0 and "/" in a key ~1.');
    }
}

/**
 * A literal value of a DynamicValue position: nested bindings and calls are checked, and keys with a single
 * leading `@` are refused (a literal `@` key is written `@@`).
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {number} depth
 */
export function checkLiteral(value, path, c, depth) {
    if (depth > A2UI_LIMITS.jsonDepth) {
        c.fail(path, `The value is nested more than ${A2UI_LIMITS.jsonDepth} levels deep.`);
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((v, i) => checkNested(v, child(path, i), c, depth + 1));
        return;
    }
    if (!isPlainObject(value)) return;
    for (const [key, v] of Object.entries(value)) {
        if (RESERVED_KEY.test(key)) {
            c.fail(child(path, key), `The key "${key}" is reserved for protocol directives; write "@${key}" for a literal key starting with @.`);
        } else if (isUnsafeKey(key)) {
            c.fail(child(path, key), `The key "${key}" is not allowed.`);
        } else {
            checkNested(v, child(path, key), c, depth + 1);
        }
    }
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {number} depth
 */
function checkNested(value, path, c, depth) {
    if (isDirective(value)) checkDirective(value, path, c, { expected: RETURNS_FOR.value, allowOpenUrl: false, depth });
    else checkLiteral(value, path, c, depth);
}

/**
 * A function call: a known function, from the basic catalogue, with valid arguments and a fitting return type.
 * @param {Record<string, unknown>} obj
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
export function checkCall(obj, path, c, opts) {
    if (opts.depth > A2UI_LIMITS.jsonDepth) {
        c.fail(path, `Function calls are nested more than ${A2UI_LIMITS.jsonDepth} levels deep.`);
        return;
    }
    if (!onlyKeys(obj, ['@call', 'args', 'catalogId'], path, c, 'A function call')) return;
    const name = obj['@call'];
    const where = opts.where ? ` ${opts.where}` : '';
    const spec = typeof name === 'string' && hasOwn(BASIC_FUNCTIONS, name) ? BASIC_FUNCTIONS[name] : undefined;
    if (!spec) {
        c.fail(child(path, '@call'), `Unknown function ${JSON.stringify(name)}${where}; use one of: ${Object.keys(BASIC_FUNCTIONS).join(', ')}.`);
        return;
    }
    checkCallCatalog(obj.catalogId, path, c);
    if (spec.requiresUserActivation && !opts.allowOpenUrl) {
        c.fail(path, `${name} needs a press by the person${where}: use it only as a Button's action.functionCall.`);
        return;
    }
    if (opts.expected && !opts.expected.includes(spec.returns)) {
        c.fail(path, `${name} returns ${spec.returns}, which does not fit here${where}.`);
    }
    if (obj.args !== undefined && !isPlainObject(obj.args)) {
        c.fail(child(path, 'args'), `The args of ${name} must be an object of named arguments.`);
        return;
    }
    checkArgs(/** @type {string} */ (name), isPlainObject(obj.args) ? obj.args : {}, child(path, 'args'), c, opts);
}

/**
 * @param {unknown} catalogId
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkCallCatalog(catalogId, path, c) {
    if (catalogId !== undefined && catalogId !== BASIC_CATALOG_ID) {
        c.fail(child(path, 'catalogId'), `Only the basic catalogue is supported; leave catalogId out or use "${BASIC_CATALOG_ID}".`, 'UNSUPPORTED');
    }
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
function checkArgs(name, args, path, c, opts) {
    const spec = BASIC_FUNCTIONS[name];
    const where = opts.where ? ` ${opts.where}` : '';
    for (const key of Object.keys(args)) {
        if (!hasOwn(spec.args, key)) c.fail(child(path, key), `${name} has no argument "${key}"${where}; its arguments: ${Object.keys(spec.args).join(', ') || 'none'}.`);
    }
    for (const [argName, argSpec] of Object.entries(spec.args)) {
        if (hasOwn(args, argName)) checkArg(argSpec, args[argName], child(path, argName), c, { ...opts, depth: opts.depth + 1 });
        else if (argSpec.required) c.fail(path, `${name} needs the argument "${argName}"${where}.`);
    }
    if (spec.oneOfRequired && !spec.oneOfRequired.some((a) => hasOwn(args, a))) {
        c.fail(path, `${name} needs ${spec.oneOfRequired.join(' or ')}${where}.`);
    }
    if (name === 'formatString' && typeof args.value === 'string') checkTemplate(args.value, child(path, 'value'), c, opts.depth + 1);
}

/**
 * @param {A2uiArgSpec} spec
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
function checkArg(spec, value, path, c, opts) {
    switch (spec.kind) {
        case 'value': case 'string': case 'number': case 'boolean':
            checkDynamic(value, spec.kind, path, c, opts.depth);
            return;
        case 'literalNumber': case 'literalInteger':
            checkLiteralNumber(value, spec.kind === 'literalInteger' ? 0 : null, path, c);
            return;
        case 'pattern':
            checkPattern(value, path, c);
            return;
        case 'url':
            checkUrlArg(value, path, c, opts);
            return;
        default:
            checkBooleanList(value, path, c, opts);
    }
}

/**
 * @param {unknown} value
 * @param {number | null} integerMin  null: any finite number; a number: an integer at least this
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkLiteralNumber(value, integerMin, path, c) {
    if (integerMin === null) {
        if (typeof value !== 'number' || !Number.isFinite(value)) c.fail(path, `Expected a literal number, got ${typeName(value)}.`);
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < integerMin) {
        c.fail(path, `Expected a literal whole number of at least ${integerMin}, got ${typeName(value)}.`);
    }
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkPattern(value, path, c) {
    if (typeof value !== 'string') {
        c.fail(path, 'The regex pattern must be a literal string.');
        return;
    }
    const problem = checkA2uiRegex(value);
    if (problem) c.fail(path, `The regex pattern is refused: ${problem}.`);
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
function checkUrlArg(value, path, c, opts) {
    if (isDirective(value)) {
        checkDirective(value, path, c, { ...opts, expected: RETURNS_FOR.string, allowOpenUrl: false });
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- OPEN_URL_LITERAL is anchored, one [^\s]+ per branch after a fixed prefix, no nesting: linear
    } else if (typeof value !== 'string' || !OPEN_URL_LITERAL.test(value.trim())) {
        c.fail(path, 'openUrl opens an https://, http:// or mailto: URL.');
    }
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallOptions} opts
 */
function checkBooleanList(value, path, c, opts) {
    if (!Array.isArray(value) || value.length < 2 || value.length > A2UI_LIMITS.options) {
        c.fail(path, `Expected an array of 2 to ${A2UI_LIMITS.options} boolean values (literals, bindings or calls).`);
        return;
    }
    value.forEach((v, i) => checkDynamic(v, 'boolean', child(path, i), c, opts.depth + 1));
}

/**
 * A formatString template: readable, and every call in it known, with valid arguments.
 * @param {string} template
 * @param {string} path
 * @param {ValueChecker} c
 * @param {number} depth
 */
export function checkTemplate(template, path, c, depth) {
    const { parts, error } = parseTemplate(template);
    if (error) {
        c.fail(path, `formatString cannot read its template: ${error}; write a literal \${ as \\\${.`);
        return;
    }
    for (const part of parts) {
        if (!isPlainObject(part)) continue;
        /** @type {Record<string, unknown>} */
        const node = part;
        if (hasOwn(node, '@call')) {
            checkCall(node, path, c, { expected: null, allowOpenUrl: false, depth: depth + 1, where: 'inside the formatString template' });
        } else if (!isBindingPath(node['@path'])) {
            c.fail(path, `formatString has an invalid path ${JSON.stringify(node['@path'])} in its template.`);
        }
    }
}

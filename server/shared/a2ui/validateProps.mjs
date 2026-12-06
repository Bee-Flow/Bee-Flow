// @typecheck strict
/**
 * A2UI validation of the component-level properties built on validateValues.mjs: a Button's action (an event for
 * the AI or an openUrl call), @checks, @accessibility, @metadata, an Icon's name, and strings that must be an
 * allowed media URL or an ISO date/time.
 */

import { A2UI_ICON_NAMES } from './catalog.mjs';
import { A2UI_LIMITS } from './limits.mjs';
import { hasOwn, isA2uiIdentifier, isAllowedA2uiMediaUrl, isPlainObject } from './util.mjs';
import { RETURNS_FOR, checkCall, checkDirective, checkDynamic, checkLiteral, child, isDirective, onlyKeys } from './validateValues.mjs';

/** @typedef {import('./validateValues.mjs').ValueChecker} ValueChecker */

const ISO_DATE_TIME = /^(?:\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;

/**
 * A Button's action: an event for the AI, or an openUrl call.
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkAction(value, path, c) {
    const hint = 'An action is {"event": {"name": "...", "context": {...}}} or {"functionCall": {"@call": "openUrl", "args": {"url": "..."}}}.';
    if (!isPlainObject(value) || Object.keys(value).length !== 1 || !(hasOwn(value, 'event') || hasOwn(value, 'functionCall'))) {
        c.fail(path, hint);
        return;
    }
    if (hasOwn(value, 'functionCall')) {
        const call = value.functionCall;
        if (!isPlainObject(call) || call['@call'] !== 'openUrl') {
            c.fail(child(path, 'functionCall'), 'action.functionCall can only call openUrl; to send something to the AI use action.event.');
            return;
        }
        checkCall(call, child(path, 'functionCall'), c, { expected: null, allowOpenUrl: true, depth: 1 });
        return;
    }
    checkEvent(value.event, child(path, 'event'), c);
}

/**
 * @param {unknown} event
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkEvent(event, path, c) {
    if (!isPlainObject(event)) {
        c.fail(path, 'action.event must be an object with a name.');
        return;
    }
    onlyKeys(event, ['name', 'userMessage', 'context'], path, c, 'action.event');
    if (typeof event.name !== 'string' || !event.name.trim() || event.name.length > A2UI_LIMITS.idLength) {
        c.fail(child(path, 'name'), `action.event.name must be a non-empty string of at most ${A2UI_LIMITS.idLength} characters.`);
    }
    if (hasOwn(event, 'userMessage')) checkDynamic(event.userMessage, 'string', child(path, 'userMessage'), c, 1);
    if (!hasOwn(event, 'context')) return;
    if (!isPlainObject(event.context)) {
        c.fail(child(path, 'context'), 'action.event.context must be an object of named values.');
        return;
    }
    checkLiteral(event.context, child(path, 'context'), c, 1);
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkCheckRules(value, path, c) {
    if (!Array.isArray(value)) {
        c.fail(path, '@checks must be an array of {"condition": ..., "message": "..."}.');
        return;
    }
    value.forEach((rule, i) => {
        const p = child(path, i);
        if (!isPlainObject(rule)) {
            c.fail(p, 'A check is {"condition": {"@call": ...}, "message": "..."}.');
            return;
        }
        onlyKeys(rule, ['condition', 'message'], p, c, 'A check');
        if (rule.message !== undefined && typeof rule.message !== 'string') c.fail(child(p, 'message'), 'A check message must be a string.');
        if (!isDirective(rule.condition)) {
            c.fail(child(p, 'condition'), 'A check condition is a {"@call": ...} function call or a {"@path": ...} binding.');
            return;
        }
        checkDirective(rule.condition, child(p, 'condition'), c, { expected: RETURNS_FOR.boolean, allowOpenUrl: false, depth: 1 });
    });
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkAccessibility(value, path, c) {
    if (!isPlainObject(value)) {
        c.fail(path, '@accessibility must be an object with label, description, live or hidden.');
        return;
    }
    onlyKeys(value, ['label', 'description', 'live', 'hidden'], path, c, '@accessibility');
    if (hasOwn(value, 'label')) checkDynamic(value.label, 'string', child(path, 'label'), c, 1);
    if (hasOwn(value, 'description')) checkDynamic(value.description, 'string', child(path, 'description'), c, 1);
    if (hasOwn(value, 'hidden')) checkDynamic(value.hidden, 'boolean', child(path, 'hidden'), c, 1);
    if (hasOwn(value, 'live') && !['off', 'polite', 'assertive'].includes(/** @type {string} */ (value.live))) {
        c.fail(child(path, 'live'), 'live is "off", "polite" or "assertive".');
    }
}

/**
 * `metadata` / `@metadata`: { extensions?: { <identifier>: any } }.
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkMetadata(value, path, c) {
    if (!isPlainObject(value)) {
        c.fail(path, 'metadata must be an object such as {"extensions": {...}}.');
        return;
    }
    onlyKeys(value, ['extensions'], path, c, 'metadata');
    if (!hasOwn(value, 'extensions')) return;
    if (!isPlainObject(value.extensions)) {
        c.fail(child(path, 'extensions'), 'metadata.extensions must be an object.');
        return;
    }
    for (const key of Object.keys(value.extensions)) {
        if (!isA2uiIdentifier(key)) c.fail(child(child(path, 'extensions'), key), 'An extension name is an identifier (letters, digits and _).');
    }
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkIcon(value, path, c) {
    if (typeof value === 'string') {
        if (!A2UI_ICON_NAMES.includes(value)) c.fail(path, `Unknown icon ${JSON.stringify(value)}; use one of the icon names of the catalogue, such as info, check, warning.`);
        return;
    }
    if (isPlainObject(value) && hasOwn(value, '@path')) {
        checkDirective(value, path, c, { expected: null, allowOpenUrl: false, depth: 1 });
        return;
    }
    if (!isPlainObject(value) || !hasOwn(value, 'svgPath') || Object.keys(value).length !== 1) {
        c.fail(path, 'An Icon name is an icon name, {"svgPath": "M0 0L10 10"} or a {"@path": ...} binding.');
        return;
    }
    const svg = value.svgPath;
    checkDynamic(svg, 'string', child(path, 'svgPath'), c, 1);
    if (typeof svg === 'string' && !SVG_PATH.test(svg)) c.fail(child(path, 'svgPath'), 'svgPath holds SVG path data only (commands, numbers, commas and spaces).');
}

/**
 * A DynamicString that, as a literal, must be an allowed media URL or an ISO date/time.
 * @param {unknown} value
 * @param {'mediaUrl' | 'dateTime'} kind
 * @param {string} path
 * @param {ValueChecker} c
 */
export function checkSpecialString(value, kind, path, c) {
    checkDynamic(value, 'string', path, c, 1);
    if (typeof value !== 'string') return;
    if (kind === 'mediaUrl' && !isAllowedA2uiMediaUrl(value)) {
        c.fail(path, 'A media URL must be an https:// URL or a Bee Flow path under /api/ (such as /api/storage/file/...), used exactly as given.');
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- ISO_DATE_TIME is anchored with fixed-width digit groups and one \d+ fraction, no nesting: linear
    } else if (kind === 'dateTime' && value !== '' && !ISO_DATE_TIME.test(value)) {
        c.fail(path, 'Expected an ISO 8601 date, time or date-time such as "2026-03-01" or "2026-03-01T09:30:00Z".');
    }
}

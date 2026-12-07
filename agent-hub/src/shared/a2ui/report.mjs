// @typecheck strict
/**
 * A2UI validation: where the errors of one call go (Report, capped) and what a check knows while it runs
 * (ValueChecker: the surface the errors belong to, the catalogue that surface uses, and whether HTML components
 * are allowed in this run).
 */

import { BASIC_CATALOG } from './catalog.mjs';

/** @typedef {import('./index.mjs').A2uiError} A2uiError */
/** @typedef {import('./catalog.mjs').A2uiCatalog} A2uiCatalog */

/** Errors reported per call at most; the AI fixes these first and sends the call again. */
const MAX_ERRORS = 25;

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
 * Where values are checked: the report, the surface the errors belong to, its catalogue, and whether HtmlFrame and
 * McpApp may appear (only surfaces the server builds itself).
 */
export class ValueChecker {
    /**
     * @param {Report} report
     * @param {string} surfaceId
     * @param {A2uiCatalog} [catalog]
     * @param {boolean} [allowHtml]
     */
    constructor(report, surfaceId, catalog = BASIC_CATALOG, allowHtml = false) {
        this.report = report;
        this.surfaceId = surfaceId;
        this.catalog = catalog;
        this.allowHtml = allowHtml;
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

// @typecheck
'use strict';

/**
 * Fields of a data model for a test, keyed by their own key: the id is the key without its
 * underscores (`brand_norm` is `fld_brandnorm0`), so two models of one test name the same field.
 *
 *   const BASE = [plain('brand', 'text'), plain('qty', 'number', { subtype: 'integer' })];
 *   const NORM = stored('brand_norm', 'upper(trim(brand))');        // a stored computed field
 *   const TOTAL = stored('total', 'price * qty', 'number');         // with its result type
 */

const idOf = (/** @type {string} */ key) => `fld_${key.replace(/_/g, '')}0`;

/**
 * @param {string} key
 * @param {string} type
 * @param {Record<string, unknown>} [extra]
 */
const plain = (key, type, extra = {}) => ({ id: idOf(key), key, name: key, type, ...extra });

/**
 * @param {string} key
 * @param {string} expr
 * @param {string} [type]  the result type; text when left out
 */
const stored = (key, expr, type) => ({
    id: idOf(key), key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) },
});

module.exports = { plain, stored };

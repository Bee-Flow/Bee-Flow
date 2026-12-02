// @typecheck strict
'use strict';
/**
 * Schema order of the children in an Office XML part, for tests. Office offers to repair a
 * file whose children are out of their schema order (an a:ln before an a:xfrm in a p:spPr),
 * and a more forgiving suite opens it anyway, so the order is checked here, without one.
 *
 *   orderIssuesIn(text, partName)            every child that follows a sibling the schema puts
 *                                            after it: "path: <early> after <late>", over every
 *                                            element with an order table (core/documents/ooxml/
 *                                            xmlOrder.mts SCHEMA_ORDERS, and the SpreadsheetML ones)
 *   newOrderIssues(before, after, partName)  the issues of `after` that `before` (null for a new
 *                                            part) did not have already, counted per path
 *   assertSchemaOrder(text, partName, before?)
 *
 * assertPackageDiff (./ooxmlPackageDiff.js) runs newOrderIssues on every part an edit touched or
 * added, so a file a generator wrote out of order does not fail an edit that kept it as it was.
 */

const assert = require('node:assert/strict');

/** @type {Map<string, import('../core/documents/ooxml/xmlOrder.mts').OrderTable> | null} */
let tables = null;

function allTables() {
    if (tables) return tables;
    const order = /** @type {typeof import('../core/documents/ooxml/xmlOrder.mts')} */ (require('../core/documents/ooxml/xmlOrder.mts'));
    const xlsx = /** @type {typeof import('../core/documents/ooxml/xlsx/xmlOrder.mts')} */ (require('../core/documents/ooxml/xlsx/xmlOrder.mts'));
    tables = order.tablesByParent([...order.SCHEMA_ORDERS, ...xlsx.XLSX_ORDERS]);
    return tables;
}

/**
 * @param {string} text @param {string} [partName]
 * @returns {string[]}
 */
function orderIssuesIn(text, partName = 'part') {
    const { parseXml } = /** @type {typeof import('../core/documents/ooxml/xmlSpans.mts')} */ (require('../core/documents/ooxml/xmlSpans.mts'));
    const { orderIssues } = /** @type {typeof import('../core/documents/ooxml/xmlOrder.mts')} */ (require('../core/documents/ooxml/xmlOrder.mts'));
    const { root } = parseXml(text, { partName });
    return orderIssues(root, allTables()).map((issue) => `${issue.path}: <${issue.early}> after <${issue.late}>`);
}

/**
 * @param {string | null} before @param {string} after @param {string} [partName]
 * @returns {string[]}
 */
function newOrderIssues(before, after, partName = 'part') {
    /** @type {Map<string, number>} */
    const known = new Map();
    for (const issue of before === null ? [] : orderIssuesIn(before, partName)) known.set(issue, (known.get(issue) ?? 0) + 1);
    /** @type {string[]} */
    const fresh = [];
    for (const issue of orderIssuesIn(after, partName)) {
        const left = known.get(issue) ?? 0;
        if (left > 0) known.set(issue, left - 1);
        else fresh.push(issue);
    }
    return fresh;
}

/** @param {string} text @param {string} [partName] @param {string | null} [before] */
function assertSchemaOrder(text, partName = 'part', before = null) {
    assert.deepEqual(newOrderIssues(before, text, partName), [], `${partName}: children out of schema order`);
}

module.exports = { orderIssuesIn, newOrderIssues, assertSchemaOrder };

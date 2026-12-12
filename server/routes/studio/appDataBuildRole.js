// @typecheck strict
/**
 * What a builder of an app (not its owner) does with its data in the designer (routes/studio/
 * appDataContext.js resolveDataContext): reads the rows of the app's tables as the owner does, on the
 * routes the decision table gives the right `rows` (appStudio/buildRights.mts), and works on a data
 * model without the tables a source loads, which the owner alone reads.
 */

'use strict';

const { HttpError } = require('../../core/http/errors');
// Which tables a builder does not read at all: the one rule, appStudio/layerReadRole.mts.
const { ownerOnlyTable } = require('../../appStudio/layerReadRole.mts');

/**
 * A builder's read of the rows in the designer: the right `rows` of the decision table on this route.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function designerRead(req, res) {
    if (res.locals?.buildRole !== 'builder') return false;
    const route = /** @type {{ path?: unknown } | undefined} */ (req.route);
    const { rightOfRoute } = /** @type {typeof import('../../appStudio/buildRights.mts')} */ (require('../../appStudio/buildRights.mts'));
    return rightOfRoute(req.method, typeof route?.path === 'string' ? route.path : null) === 'rows';
}

/**
 * The data model a request works on. The rows a source loads (a raw table) are read by the app's
 * owner alone: a builder works on the model without them, so no records, query or batch read of
 * theirs can name one, and a route on one by id answers that it is the owner's. A model table stays:
 * a builder reads it under their own app role (appStudio/layerReadRole.mts roleFor).
 * @param {import('express').Response} res
 * @param {DataModel} model  a model whose `tables` is a list (the caller checked)
 * @param {string | undefined} tableId
 * @returns {DataModel & { tables: DataTable[] }}
 */
function modelFor(res, model, tableId) {
    const tables = /** @type {DataTable[]} */ (model.tables || []);
    if (res.locals?.buildRole !== 'builder') return /** @type {DataModel & { tables: DataTable[] }} */ (model);
    const isLoaded = (/** @type {DataTable} */ t) => !!t && ownerOnlyTable(t);
    if (tableId && tables.some((t) => isLoaded(t) && (t.id === tableId || t.key === tableId))) {
        throw new HttpError(403, 'owner_only', 'Only the owner of the app reads the rows a source loaded.');
    }
    return { ...model, tables: tables.filter((t) => !isLoaded(t)) };
}

module.exports = { designerRead, modelFor };

/**
 * @typedef {import('../../appStudio/builderTools/dataTools').DataModel} DataModel
 * @typedef {import('../../appStudio/builderTools/dataTools').DataTable} DataTable
 */

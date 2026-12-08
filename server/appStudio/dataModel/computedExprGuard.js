// @typecheck strict
/**
 * The token guard of a stored computed expression lives with the data engine
 * (core/dataEngine/dataModel/computedExprGuard.js), where the migration planner
 * and the dialect translation read the same tokens. This is its App Studio path.
 */

'use strict';

module.exports = require('../../core/dataEngine/dataModel/computedExprGuard');

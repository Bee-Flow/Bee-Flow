// @typecheck strict
'use strict';

const { runDdl } = require('../lib/_ddl');

// Use the shared advisory lock and bounded lock wait across replicas.
// The DDL helper reports SQL failures in its result. A required migration
// must reject too, otherwise the init memo would cache a partial schema.
/** @param {string} sql */
async function requiredSchema(sql) {
    const { failures } = await runDdl('automationRequired', [sql]);
    if (failures.length) throw new Error(`Automation schema update failed (${failures[0].code})`);
}

module.exports = { requiredSchema };

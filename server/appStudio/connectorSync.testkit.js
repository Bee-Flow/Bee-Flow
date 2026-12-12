/**
 * Fakes for tests that drive `syncConnector` with their own `_deps`.
 *
 * `fakeUpsertRows` stands in for the set-based upsert of a run: a row whose key is in `existing`
 * is an update of that record, any other row is a new record. The test sees both through the
 * two callbacks, so it asserts on what was written without a database.
 */
'use strict';

/**
 * @param {{ existing?: Map<string, string>, onInsert?: (values: object, table: object) => void, onUpdate?: (recordId: string, values: object, table: object) => void }} [opts]
 */
function fakeUpsertRows({ existing = new Map(), onInsert = () => {}, onUpdate = () => {} } = {}) {
    let made = 0;
    return async (_app, _model, table, rows, { keyFields }) => {
        const inserted = [];
        const keyIds = new Map();
        let updated = 0;
        for (const values of rows) {
            const key = String(values[keyFields[0]]);
            let id = existing.get(key);
            if (id) { updated += 1; onUpdate(id, values, table); }
            else { id = `rec_${made++}`; existing.set(key, id); inserted.push(id); onInsert(values, table); }
            keyIds.set(key, id);
        }
        return { inserted, updated, keyIds };
    };
}

/** The owner check of a run, answered "may sync". */
const ownerMaySync = async () => null;

module.exports = { fakeUpsertRows, ownerMaySync };

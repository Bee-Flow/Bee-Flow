/**
 * The definition version a trigger of kind `dataReady` needs. Beside the kind (kinds/dataReady.mts)
 * as a word of its own. The stored version of a definition with such a trigger is at least this (the
 * rule for every trigger kind, schemaSince.mts), so an installation that reads an older version
 * refuses it with 422 `schema_newer` before anything is written, instead of dropping the trigger it
 * does not know.
 */

export const DATA_READY_SINCE = 5;

// @typecheck strict
/**
 * App Studio v2 — DATA MODEL contract (single source of truth).
 *
 * This is the analog of componentSpecs.js, but for the DATA ENGINE (per-app
 * database) rather than the component tree. A data model is validated JSON
 * describing an app's tables, fields, roles and access rules; from it we derive
 * — without drift — the SQLite DDL that materialises the per-app database
 * (studioAppDbStore.js) and, in a sibling wave, the query compiler + RLS
 * gateway.
 *
 * MODEL SHAPE
 *   {
 *     modelVersion: 1,
 *     tables: [{
 *       id, key, name, icon,
 *       source?: { kind:'datatable', datatableId, mode:'read'|'readwrite' },
 *       fields: [{ id, key, type, subtype?, required, unique, default, options?, relation?, computed? }],
 *       access: { default, roles: {}, rowFilters: {} }
 *     }],
 *     roles: [{ key, label }],
 *     roleMapping: { default, byGroup: {} }
 *   }
 *
 * The `access` / roles / rowFilters shape is CONSUMED by the RLS gateway
 * (sibling wave). We define and canonicalize it here but do NOT enforce it —
 * enforcement is the gateway's job.
 *
 * TABLE SOURCE (`source`) — the second kind of table
 *   Without `source` the app owns its own storage: the kind described under PHYSICAL
 *   SCHEMA below, and the only one there was until now. With
 *   `source = {kind:'datatable', datatableId, mode}` the rows live in a Studio
 *   datatable, outside the app. This layer only fixes the SHAPE — the same arrangement
 *   as with `access`, where the RLS gateway does the enforcing.
 *
 * PHYSICAL SCHEMA
 *   Every table is a SQLite table named by its (mutable) `key`; every field is
 *   a column named by its (mutable) `key`. Stable identity for migration
 *   diffing is the `id` (tbl_… / fld_…), so a key change is a real
 *   RENAME rather than a drop+add. Five system columns lead every table:
 *
 *     id         TEXT PRIMARY KEY   — record id (rec_…)
 *     created_at TEXT
 *     updated_at TEXT
 *     created_by TEXT               — the RLS anchor (row owner)
 *     org_id     TEXT
 *
 *   Unique constraints are expressed as separate CREATE UNIQUE INDEX
 *   statements (never inline UNIQUE) named by stable ids — so a column can be
 *   dropped by first dropping its index (SQLite forbids DROP COLUMN on an
 *   indexed column). Same-db relations get a real FOREIGN KEY.
 *
 * SECURITY
 *   The only free-form SQL a model can carry is a `computed` field's
 *   expression. To keep it out of generated DDL, computed fields are read-time
 *   by default (no physical column). A `computed.stored:true` field is emitted
 *   as a GENERATED … STORED column ONLY at table-create time, and only after
 *   its expression passes a conservative validator (validateDataModel). All
 *   identifiers are constrained by KEY_RE and quoted, so table/field keys can
 *   never inject.
 */

'use strict';

// The contract itself is split by concern under dataModel/ — vocabulary, id
// minting, DDL, migration planning, tolerant replay, validation and
// canonicalization. This file stays the single import path for all of it.
const {
    CONNECTOR_KINDS,
    FIELD_TYPES,
    FILTER_OPS,
    RESERVED_DATASET_IDS,
    AGG_FNS,
    PERCENTILE_FNS,
    DATE_BUCKETS,
    ACCESS_MODES,
    TABLE_SOURCE_KINDS,
    TABLE_SOURCE_MODES,
    WRITABLE_TABLE_SOURCE_MODE,
    TABLE_SOURCE_KEYS,
    DATATABLE_ID_RE,
    PUBLIC_ROLE_KEY,
    DATA_LIMITS,
    SYSTEM_COLUMNS,
    KEY_RE,
    RESERVED_KEY_PREFIX_RE,
    MAX_CHAIN_STEPS,
    CHAIN_MERGE_MODES,
    SYNC_MODES,
    SYNC_INCREMENTAL_FORMATS,
    MIN_SYNC_MINUTES,
    MIN_SYNC_MINUTES_BY_KIND,
    minSyncMinutes,
    SOURCE_PATH_RE,
    MAILBOX_PROVIDERS,
    MAILBOX_MODES,
    MAILBOX_SHARED_MODES,
    MAILBOX_KEY_FIELD,
    MAILBOX_THREAD_KEY_FIELD,
    MAX_MAILBOX_CONNECTORS,
    MAX_MAILBOX_QUERY_LEN,
    MAX_MAILBOX_RETENTION_DAYS,
} = require('./dataModel/vocabulary');
const { newTableId, newFieldId, newConnectorId, newRecordId } = require('../core/dataEngine/dataModel/ids');
const {
    sqliteType,
    pgType,
    uniqueIndexName,
    isCreatePhysical,
    isAlterPhysical,
    ddlForTable,
    addColumnDdl,
} = require('../core/dataEngine/dataModel/ddl');
const { migrationPlan, planMigration } = require('../core/dataEngine/dataModel/migrationPlan');
const { fieldConversion, logicalType, SAFE_CONVERSIONS, unconvertibleWhere } = require('../core/dataEngine/dataModel/fieldConversion.mts');
const { applyPlanTolerantly } = require('../core/dataEngine/dataModel/tolerantDdl');
// Postgres: what a schema needs before a plan runs on it (generated columns become trigger-kept ones, once).
const { convertBeforePlan } = require('../core/dataEngine/storedComputedConvert.mts');
const { validateDataModel } = require('./dataModel/modelValidate');
const { canonicalizeDataModel, emptyDataModel } = require('./dataModel/canonicalize');
const { canonicalizeIndexRefs, unknownIndexRefs } = require('../core/dataEngine/dataModel/indexRefs.mts');
const { isDataModelNewer, dataModelNewerMessage, newerWorkMessage, DATA_MODEL_NEWER } = require('../core/dataEngine/dataModel/modelVersion.mts');

module.exports = {
    // Enums / limits
    FIELD_TYPES,
    FILTER_OPS,
    RESERVED_DATASET_IDS,
    AGG_FNS,
    PERCENTILE_FNS,
    DATE_BUCKETS,
    ACCESS_MODES,
    // Tabelbron — de tweede tabelsoort (model.tables[].source). Zie
    // core/dataEngine/dataModel/vocabulary.js voor waarom `mode` twee waarden
    // kent en een derde een fout is.
    TABLE_SOURCE_KINDS,
    TABLE_SOURCE_MODES,
    WRITABLE_TABLE_SOURCE_MODE,
    TABLE_SOURCE_KEYS,
    DATATABLE_ID_RE,
    PUBLIC_ROLE_KEY,
    DATA_LIMITS,
    SYSTEM_COLUMNS,
    KEY_RE,
    // Ids
    newTableId,
    newFieldId,
    newConnectorId,
    newRecordId,
    // Connector vocabulary (re-exported for sibling wiring / tests)
    CONNECTOR_KINDS,
    MAX_CHAIN_STEPS,
    CHAIN_MERGE_MODES,
    SYNC_MODES,
    SYNC_INCREMENTAL_FORMATS,
    MIN_SYNC_MINUTES,
    MIN_SYNC_MINUTES_BY_KIND,
    minSyncMinutes,
    SOURCE_PATH_RE,
    // Mailbox connector vocabulary
    MAILBOX_PROVIDERS,
    MAILBOX_MODES,
    MAILBOX_SHARED_MODES,
    MAILBOX_KEY_FIELD,
    MAILBOX_THREAD_KEY_FIELD,
    MAX_MAILBOX_CONNECTORS,
    MAX_MAILBOX_QUERY_LEN,
    MAX_MAILBOX_RETENTION_DAYS,
    // Contract
    validateDataModel,
    canonicalizeDataModel,
    emptyDataModel,
    canonicalizeIndexRefs,
    unknownIndexRefs,
    // A model a newer installation wrote (core/dataEngine/dataModel/modelVersion.mts)
    isDataModelNewer,
    dataModelNewerMessage,
    newerWorkMessage,
    DATA_MODEL_NEWER,
    // The model with the version its words need (warehouse words: core/dataEngine/dataModel/warehouseWords.mts;
    // measures: dataModel/measureCanonical.mts).
    withNeededVersion: (/** @type {Record<string, unknown>} */ m) => {
        const model = require('../core/dataEngine/dataModel/warehouseWords.mts').withNeededVersion(m);
        const needed = Math.max(require('./dataModel/measureCanonical.mts').measuresModelVersion(model),
            require('../stores/lib/businessRules/schema.mts').rulesVersion(model));
        return needed > 1 && !(Number(model.modelVersion) >= needed) ? { ...model, modelVersion: needed } : model;
    },
    // A save that adds or changes warehouse words (warehouse/saveGate.mts): the switch, the consent, the engine.
    warehouseSaveRefusal: (/** @type {Parameters<typeof import('./warehouse/saveGate.mts').warehouseSaveRefusal>[0]} */ ctx) => require('./warehouse/saveGate.mts').warehouseSaveRefusal(ctx),
    // A new model table starts with the owner, whatever access it came with (warehouse/modelAccess.mts).
    warehouseLockNew: (/** @type {unknown} */ previous, /** @type {Record<string, unknown>} */ next) => require('./warehouse/modelAccess.mts').lockNewModelAccess(previous, next),
    // The host of every database source, from the owner's saved connection; a host a client sent is replaced (warehouse/databasePin.mts).
    warehousePinHosts: (/** @type {string} */ ownerId, /** @type {Record<string, unknown>} */ next) => require('./warehouse/databasePin.mts').pinDatabaseHosts(ownerId, next),
    // Before the plan of a save on Postgres: a table stored per month whose date the save retypes or removes goes back to plain (warehouse/monthSave.mts).
    warehouseBeforePlan: (/** @type {unknown} */ previous, /** @type {unknown} */ next) => require('./warehouse/monthSave.mts').plainBeforePlan(previous, next),
    // After that save, in its transaction: the sources' schedules onto their rows (warehouse/sourceState.mts).
    warehouseAfterSave: (/** @type {Parameters<typeof import('./warehouse/saveGate.mts').warehouseAfterSave>[0]} */ ctx) => require('./warehouse/saveGate.mts').warehouseAfterSave(ctx),
    // The calendar's part of every save (dataModel/measureCalendarSave.mts), for the store's measure audit wrapper.
    calendarSaveHooks: {
        check: (/** @type {unknown} */ before, /** @type {unknown} */ after, /** @type {unknown} */ opts) => require('./dataModel/measureCalendarSave.mts').checkZoneChange(before, after, opts),
        engine: (/** @type {Parameters<typeof import('./dataModel/measureCalendarSave.mts').checkMeasureEngine>[0]} */ input) => require('./dataModel/measureCalendarSave.mts').checkMeasureEngine(input),
        after: (/** @type {Parameters<typeof import('./dataModel/measureCalendarSave.mts').afterCalendarSave>[0]} */ input) => require('./dataModel/measureCalendarSave.mts').afterCalendarSave(input),
    },
    // DDL
    sqliteType,
    pgType,
    ddlForTable,
    migrationPlan,
    planMigration,
    fieldConversion,
    logicalType,
    SAFE_CONVERSIONS,
    unconvertibleWhere,
    applyPlanTolerantly,
    convertBeforePlan,
    RESERVED_KEY_PREFIX_RE,
    // Internal helpers (exported for tests)
    _uniqueIndexName: uniqueIndexName,
    _isCreatePhysical: isCreatePhysical,
    _isAlterPhysical: isAlterPhysical,
    _addColumnDdl: addColumnDdl,
};

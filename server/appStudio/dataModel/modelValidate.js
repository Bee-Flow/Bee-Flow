// @typecheck
/**
 * App Studio data model — validateDataModel: the whole-model gate (tables,
 * fields, relations, computed expressions, roles and the directory block).
 */

'use strict';

const { isPlainObject } = require('./shared');
const {
    FIELD_TYPES,
    DATA_LIMITS,
    SYSTEM_COLUMNS,
    KEY_RE,
    RESERVED_KEY_PREFIX_RE,
    TABLE_SOURCE_KINDS,
    TABLE_SOURCE_MODES,
    TABLE_SOURCE_KEYS,
    DATATABLE_ID_RE,
} = require('./vocabulary');
const { validateConnectors } = require('./connectorValidate');
const { computedExprShapeError } = require('./computedExprGuard');
const { fieldRuleErrors } = require('../../core/dataEngine/fieldRules.mts');
const { readTimeComputedError } = require('../../core/dataEngine/queryCompilerComputed.mts');
const { fieldAccessErrors, tableColumnRightsFindings } = require('../../core/dataEngine/columnRightsSave.mts');
const { linkedFieldErrors } = require('./linkedFieldsValidate');
const { storedComputedErrors } = require('./storedComputedValidate.mts');
const { fieldIndexErrors } = require('./fieldIndexValidate.mts');
const { isDataModelNewer, dataModelNewerMessage, DATA_MODEL_VERSION } = require('../../core/dataEngine/dataModel/modelVersion.mts');
const { warehouseModelErrors } = require('./warehouseValidate.mts');
// A raw table counts against the warehouse limits (warehouseLimits.mts), not the app's own.
const { isLayerTable } = require('../../core/dataEngine/dataModel/warehouseWords.mts');
const { measureErrors } = require('./measureValidate.mts');
const { measuresModelVersion } = require('./measureCanonical.mts');
const { rulesVersion } = require('../../stores/lib/businessRules/schema.mts');
const { businessRuleErrors } = require('../../stores/lib/businessRules/validate.mts');
const { roleMappingError } = require('../../stores/studioAppData/roleAssignment.mts');

/**
 * The SHAPE of `table.source` — where the rows of this table live.
 *
 * Absent (or null) means: the app owns its own storage. That is the kind that always
 * existed, so that branch stays silent and nothing changes for existing models.
 *
 * Anything that IS there is judged by name. No branch repairs silently: pushing an unknown
 * `mode` to 'read' would change a typo into a permission that nobody asked for, and the
 * author would see a table called "readwrite" that does not write. A MISSING mode is
 * something else — that was never asked for, and canonicalizeDataModel fills in 'read'
 * before this runs.
 *
 * @returns {string[]} error messages (empty = OK)
 * @param {string} where
 */
function tableSourceErrors(source, where) {
    if (source === undefined || source === null) return [];
    if (!isPlainObject(source)) {
        return [`${where}.source must be an object { kind, datatableId, mode }`];
    }
    /** @type {string[]} */
    const errors = [];
    if (!TABLE_SOURCE_KINDS.includes(source.kind)) {
        errors.push(`${where}.source.kind ${JSON.stringify(source.kind)} is not a known table source kind (${TABLE_SOURCE_KINDS.join(', ')})`);
    }
    if (typeof source.datatableId !== 'string' || !DATATABLE_ID_RE.test(source.datatableId)) {
        errors.push(`${where}.source.datatableId ${JSON.stringify(source.datatableId)} must match tbl_<hex>`);
    }
    if (!TABLE_SOURCE_MODES.includes(source.mode)) {
        errors.push(`${where}.source.mode ${JSON.stringify(source.mode)} must be one of: ${TABLE_SOURCE_MODES.join(', ')}`);
    }
    // A key that does not belong here is a key that someone thought did something.
    // Silently ignoring it is how a `readOnly: true` looks switched on and does nothing.
    // Same rule as model.directory.
    const extra = Object.keys(source).filter((k) => !TABLE_SOURCE_KEYS.includes(k));
    if (extra.length) errors.push(`${where}.source has unknown keys: ${extra.join(', ')}`);
    return errors;
}

// The computed expression lands inside `GENERATED ALWAYS AS (…) STORED` (SQLite)
// or in the table's trigger function (Postgres), so it
// is read as the tokens an expression is made of (computedExprGuard.js): a
// string that is bounded, balanced, and holds nothing but literals, column
// names, expression keywords and listed functions.
/**
 * @param {string} expr
 */
function computedExprError(expr) {
    if (typeof expr !== 'string' || !expr.trim()) return 'computed.expr must be a non-empty string';
    if (expr.length > DATA_LIMITS.MAX_COMPUTED_EXPR) return `computed.expr exceeds ${DATA_LIMITS.MAX_COMPUTED_EXPR} chars`;
    const shape = computedExprShapeError(expr);
    return shape ? `computed.expr is not an expression: ${shape}` : null;
}

/**
 * The findings for one computed field. A read-time field (no `stored`) is
 * evaluated in the select list under a stricter guard (queryCompilerComputed.mts);
 * one that guard refuses still saves, as it always did, and reads empty, so
 * that is a warning, not an error.
 * @param {string} fw
 * @param {string[]} errors
 * @param {string[]} warnings
 */
function computedFieldFindings(field, table, fw, errors, warnings) {
    if (!isPlainObject(field.computed)) {
        errors.push(`${fw} (computed) requires a computed descriptor`);
        return;
    }
    const ce = computedExprError(field.computed.expr);
    if (ce) errors.push(`${fw}.${ce}`);
    const re = !ce && field.computed.stored !== true ? readTimeComputedError(field, table) : null;
    if (re) warnings.push(`${fw} (read-time computed) reads empty: ${re}`);
    if (field.computed.stored === true && (field.required || field.unique)) {
        warnings.push(`${fw}: stored computed columns ignore required/unique`);
    }
}

/**
 * The findings of every table's derive rules (appStudio/derive/deriveValidate.mts). A rule may
 * name another table (a link rule) and is checked against the connectors (a mailbox import of
 * the table keeps its key and its file columns for itself), so it runs over the whole model.
 * @param {{ tables: Array<Record<string, unknown>>, connectors?: unknown }} model
 * @returns {string[]}
 */
function deriveErrors(model) {
    const tables = model.tables.filter(isPlainObject);
    const has = (/** @type {unknown} */ v) => v !== undefined && v !== null;
    if (!tables.some((t) => has(t.derive) || has(t.deriveDetails))) return [];
    const { deriveRuleErrors } = require('../derive/deriveValidate.mts');
    const { detailsSetErrors } = require('../derive/deriveDetails.mts');
    /** @typedef {import('../derive/deriveShape.mts').DeriveTable} DeriveTable */
    const tablesById = new Map(tables.filter((t) => typeof t.id === 'string').map((t) => [String(t.id), /** @type {DeriveTable} */ (/** @type {unknown} */ (t))]));
    /** @type {string[]} */
    const out = [];
    model.tables.forEach((t, i) => {
        if (!isPlainObject(t) || !Array.isArray(t.fields)) return;
        const table = /** @type {DeriveTable} */ (/** @type {unknown} */ (t));
        out.push(...deriveRuleErrors(table, `tables[${i}]`, { tablesById, connectors: model.connectors }));
        // Rule sets that write a details table (`table.deriveDetails`).
        out.push(...detailsSetErrors(table, `tables[${i}]`, model, { tablesById, connectors: model.connectors }));
    });
    return out;
}

/**
 * Validate a data model. Returns { errors, warnings } — arrays of message
 * strings. Errors block persistence; warnings are advisory (canonicalize
 * repairs most of them).
 */
function validateDataModel(model) {
    /** @type {string[]} */
    const errors = [];
    /** @type {string[]} */
    const warnings = [];

    if (!isPlainObject(model)) {
        return { errors: ['model must be an object'], warnings };
    }
    // A model a newer installation wrote is never stored here (dataModel/modelVersion.mts).
    if (isDataModelNewer(model)) return { errors: [dataModelNewerMessage(model)], warnings };
    // Any version this installation reads, at least the one the model's words need (measures: 2).
    const needed = Math.max(measuresModelVersion(model), rulesVersion(model));
    if (model.modelVersion !== undefined && !(Number.isInteger(model.modelVersion) && model.modelVersion >= needed && model.modelVersion <= DATA_MODEL_VERSION)) {
        errors.push(`unsupported modelVersion ${model.modelVersion} (expected ${needed}${needed < DATA_MODEL_VERSION ? ` to ${DATA_MODEL_VERSION}` : ''})`);
    }
    if (!Array.isArray(model.tables)) {
        return { errors: [...errors, 'model.tables must be an array'], warnings };
    }
    // The warehouse words (layer, subjectFields, load): silent when absent.
    errors.push(...warehouseModelErrors(model));
    errors.push(...businessRuleErrors(model));
    const appTables = model.tables.filter((t) => !isLayerTable(t)).length;
    if (appTables > DATA_LIMITS.MAX_TABLES_PER_APP) {
        errors.push(`too many tables: ${appTables} > ${DATA_LIMITS.MAX_TABLES_PER_APP}`);
    }

    // Build the id/key catalog up front so relations can resolve targets.
    const tableIds = new Set();
    const tableKeys = new Set();
    const tableIdSet = new Set(model.tables.filter(isPlainObject).map(t => t.id));
    // A LINKED table (source.kind 'datatable') may carry a relation field that
    // still names the Studio datatable it points at — a Nextcloud mirror's
    // relation to the mirror of another table arrives that way. It resolves
    // when THAT datatable is linked into this app too; the model table linking
    // it is the target. The compiler never sees this: reads of a linked table
    // compile against the datatable's own descriptor (dataReadRunner.readPlan).
    const linkedDatatableIds = new Set(model.tables.filter(isPlainObject)
        .map(t => t.source && typeof t.source === 'object' ? t.source.datatableId : null)
        .filter(id => typeof id === 'string' && id));

    for (const [ti, table] of model.tables.entries()) {
        const where = `tables[${ti}]`;
        if (!isPlainObject(table)) { errors.push(`${where} must be an object`); continue; }

        if (typeof table.id !== 'string' || !/^tbl_[a-z0-9]{4,}$/.test(table.id)) {
            errors.push(`${where}.id must match tbl_<hex>`);
        } else if (tableIds.has(table.id)) {
            errors.push(`${where}.id "${table.id}" is duplicated`);
        } else { tableIds.add(table.id); }

        if (typeof table.key !== 'string' || !KEY_RE.test(table.key)) {
            errors.push(`${where}.key "${table.key}" must match ${KEY_RE}`);
        } else if (RESERVED_KEY_PREFIX_RE.test(table.key)) {
            errors.push(`${where}.key "${table.key}" may not start with a reserved engine prefix (pg_, sqlite_, pragma_)`);
        } else if (tableKeys.has(table.key)) {
            errors.push(`${where}.key "${table.key}" is duplicated`);
        } else { tableKeys.add(table.key); }

        if (typeof table.name === 'string' && table.name.length > DATA_LIMITS.MAX_NAME_LEN) {
            errors.push(`${where}.name exceeds ${DATA_LIMITS.MAX_NAME_LEN} chars`);
        }

        // Tabelbron — additief: zonder `source` verandert er niets.
        errors.push(...tableSourceErrors(table.source, where));

        if (!Array.isArray(table.fields)) { errors.push(`${where}.fields must be an array`); continue; }
        if (!isLayerTable(table) && table.fields.length > DATA_LIMITS.MAX_FIELDS_PER_TABLE) {
            errors.push(`${where} has too many fields: ${table.fields.length} > ${DATA_LIMITS.MAX_FIELDS_PER_TABLE}`);
        }

        const fieldIds = new Set();
        const fieldKeys = new Set();
        for (const [fi, field] of table.fields.entries()) {
            const fw = `${where}.fields[${fi}]`;
            if (!isPlainObject(field)) { errors.push(`${fw} must be an object`); continue; }

            if (typeof field.id !== 'string' || !/^fld_[a-z0-9]{4,}$/.test(field.id)) {
                errors.push(`${fw}.id must match fld_<hex>`);
            } else if (fieldIds.has(field.id)) {
                errors.push(`${fw}.id "${field.id}" is duplicated`);
            } else { fieldIds.add(field.id); }

            if (typeof field.key !== 'string' || !KEY_RE.test(field.key)) {
                errors.push(`${fw}.key "${field.key}" must match ${KEY_RE}`);
            } else if (RESERVED_KEY_PREFIX_RE.test(field.key)) {
                errors.push(`${fw}.key "${field.key}" may not start with a reserved engine prefix (pg_, sqlite_, pragma_)`);
            } else if (SYSTEM_COLUMNS.includes(field.key)) {
                errors.push(`${fw}.key "${field.key}" collides with a reserved system column`);
            } else if (fieldKeys.has(field.key)) {
                errors.push(`${fw}.key "${field.key}" is duplicated`);
            } else { fieldKeys.add(field.key); }

            if (!FIELD_TYPES.includes(field.type)) {
                errors.push(`${fw}.type "${field.type}" is not a known field type`);
                continue;
            }

            // Optional field rules (validation, dynamicDefault): silent when absent.
            errors.push(...fieldRuleErrors(field, fw));
            // Optional column rights (access.read / access.write): silent when absent.
            errors.push(...fieldAccessErrors(field, fw));

            if (field.type === 'select' || field.type === 'multiselect') {
                if (!Array.isArray(field.options)) {
                    errors.push(`${fw} (${field.type}) requires an options array`);
                } else if (field.options.length > DATA_LIMITS.MAX_SELECT_OPTIONS) {
                    errors.push(`${fw} has too many options: ${field.options.length} > ${DATA_LIMITS.MAX_SELECT_OPTIONS}`);
                }
            }

            if (field.type === 'relation') {
                if (!isPlainObject(field.relation) || typeof field.relation.table !== 'string') {
                    errors.push(`${fw} (relation) requires relation.table`);
                } else if (!tableIdSet.has(field.relation.table)) {
                    if (table.source && linkedDatatableIds.has(field.relation.table)) {
                        // resolves through the model table that links that datatable
                    } else if (table.source && /^tbl_[a-z0-9]{4,}$/.test(field.relation.table)) {
                        errors.push(`${fw}.relation.table "${field.relation.table}" is a Studio table this app does not link — link it as a table too, or drop the relation field from the copy`);
                    } else {
                        errors.push(`${fw}.relation.table "${field.relation.table}" does not resolve to a table in this model`);
                    }
                }
            }

            if (field.type === 'computed') computedFieldFindings(field, table, fw, errors, warnings);
        }
        // What column rights need of the table as a whole (not on a linked table, no unique
        // field a role writes without reading it), and a role the model does not have.
        const rights = tableColumnRightsFindings(table, where, model.roles);
        errors.push(...rights.errors);
        warnings.push(...rights.warnings);
    }

    // Lookup / rollup fields, many relations, onDelete rules, indexes: silent when absent.
    errors.push(...linkedFieldErrors(model));
    // What stored computed fields read (a column of their own table, no circle): silent without them.
    errors.push(...storedComputedErrors(model));
    errors.push(...fieldIndexErrors(model));

    // Derive rules (`table.derive`): silent when absent.
    errors.push(...deriveErrors(model));
    // Measures (`model.measures`): silent when absent.
    errors.push(...measureErrors(model));

    // A role label may describe the owner. A mapping cannot grant ownership.
    if (model.roles !== undefined) {
        if (!Array.isArray(model.roles)) errors.push('model.roles must be an array');
        else for (const [ri, role] of model.roles.entries()) {
            if (!isPlainObject(role) || typeof role.key !== 'string' || !KEY_RE.test(role.key)) {
                errors.push(`roles[${ri}].key must match ${KEY_RE}`);
            }
        }
    }
    if (model.roleMapping !== undefined && !isPlainObject(model.roleMapping)) {
        errors.push('model.roleMapping must be an object');
    } else {
        const mappingError = roleMappingError(model.roleMapping);
        if (mappingError) errors.push(mappingError);
    }

    validateConnectors(model, errors);

    if (model.directory !== undefined) {
        if (!isPlainObject(model.directory)) {
            errors.push('model.directory must be an object { orgMembers: boolean }');
        } else {
            if (model.directory.orgMembers !== undefined && typeof model.directory.orgMembers !== 'boolean') {
                errors.push('model.directory.orgMembers must be true or false');
            }
            // Anything else here is a key someone expected to mean something.
            // Silently ignoring it is how a `orgMembers: "yes"` or a hopeful
            // `includeEmail: true` ends up looking enabled and doing nothing.
            const extra = Object.keys(model.directory).filter((k) => k !== 'orgMembers');
            if (extra.length) errors.push(`model.directory has unknown keys: ${extra.join(', ')}`);
        }
    }

    return { errors, warnings };
}

module.exports = { validateDataModel, _tableSourceErrors: tableSourceErrors };

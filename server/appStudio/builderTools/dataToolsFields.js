// @typecheck strict
/**
 * The field half of app_upsert_table: one authored field spec read, checked
 * and turned into the stored field, inheriting from the field it evolves.
 * Pure: nothing here touches its inputs or the data model.
 */

'use strict';

const { FIELD_TYPES, SYSTEM_COLUMNS, KEY_RE: DATA_KEY_RE, newFieldId } = require('../dataModel');
const { keyFromTitle } = require('../../core/dataEngine/sources/mirror/keys');
const { pickClosestId, tableIdHint } = require('./dataToolsShared');
const { hasOwnColumn } = require('../../core/dataEngine/dataModel/computedDeps.mts');
const { FULLTEXT_FIELD_TYPES } = require('../dataModel/fieldIndexValidate.mts');

/**
 * A field's `default` as the column will hold it, or an error.
 *
 * The tool schema types `default` as a string — the one shape every
 * provider's template renders cleanly (since 2026-09-17; untyped before), so
 * a model that follows it writes "false" on a bool and "0" on a number. The
 * DDL reads a bool default by truthiness (`value ? TRUE : FALSE`), and the
 * string "false" is truthy: `default:"false"` on a bool became `DEFAULT
 * TRUE`, the opposite of what was asked, silently (caught in review
 * 2026-09-18). So the value is read by the field's type here, once, and one
 * that cannot be read is refused rather than stored. Dates and text keep
 * the string as written.
 */
/**
 * @param {unknown} value
 * @param {string} type  the field's type
 * @param {string} at  the field's path in the call
 * @returns {{ value?: unknown, error?: string }}
 */
function coerceFieldDefault(value, type, at) {
    if (value === null || value === undefined) return { value };
    if (type === 'bool') {
        if (typeof value === 'boolean') return { value };
        const s = String(value).trim().toLowerCase();
        if (s === 'true' || s === '1') return { value: true };
        if (s === 'false' || s === '0' || s === '') return { value: false };
        return { error: `${at}.default ${JSON.stringify(value)} is not a boolean — a bool field's default is "true" or "false".` };
    }
    if (type === 'number') {
        const n = typeof value === 'number' ? value : (String(value).trim() === '' ? NaN : Number(String(value).trim()));
        if (!Number.isFinite(n)) return { error: `${at}.default ${JSON.stringify(value)} is not a number — a number field's default is a numeric literal such as "0".` };
        return { value: n };
    }
    return { value };
}

/**
 * One authored field spec with the tolerated spellings read: `label` is what a
 * form-minded model calls `name`, and a field with a name but no key gets the
 * slug of its name (unique within this call, recorded in derivedFieldKeys). An
 * explicit key always wins. Never touches the input.
 * @param {FieldSpec} given
 * @param {number} i  the field's position in the call
 * @param {Set<string>} seenKeys  the keys of the fields before it
 * @param {string[]} derivedFieldKeys
 * @returns {FieldSpec}
 */
function normaliseFieldSpec(given, i, seenKeys, derivedFieldKeys) {
    const raw = { ...given };
    if (raw.name === undefined && typeof raw.label === 'string') { raw.name = raw.label; delete raw.label; }
    if ((raw.key === undefined || raw.key === null) && typeof raw.name === 'string' && raw.name.trim()) {
        raw.key = keyFromTitle(raw.name, i, new Set([...seenKeys, ...SYSTEM_COLUMNS]));
        derivedFieldKeys.push(`${JSON.stringify(raw.name)} → ${raw.key}`);
    }
    return raw;
}

/**
 * A field spec whose key and type can stand, or the error for one that cannot;
 * a usable key is added to seenKeys.
 * @param {FieldSpec} raw
 * @param {string} at  the field's path in the call, e.g. "fields[2]"
 * @param {Set<string>} seenKeys
 * @returns {{ spec?: CheckedFieldSpec, error?: string, _fixHint?: string }}
 */
function checkFieldSpec(raw, at, seenKeys) {
    if (typeof raw.key !== 'string' || !DATA_KEY_RE.test(raw.key)) { // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- DATA_KEY_RE is an anchored key pattern without nested quantifiers
        return { error: `${at}.key ${JSON.stringify(raw.key)} must be lowercase snake_case starting with a letter (max 63 chars).` };
    }
    if (SYSTEM_COLUMNS.includes(raw.key)) {
        return {
            error: `${at}.key "${raw.key}" collides with a reserved system column (${SYSTEM_COLUMNS.join(', ')}).`,
            _fixHint: 'System columns exist on every table automatically — bind to them, never declare them.',
        };
    }
    if (seenKeys.has(raw.key)) return { error: `${at}.key "${raw.key}" is duplicated in this call.` };
    seenKeys.add(raw.key);
    // The authored type is whatever the caller sent; FIELD_TYPES decides.
    const type = /** @type {string} */ (raw.type);
    if (!FIELD_TYPES.includes(type)) {
        const suggestion = pickClosestId(type, FIELD_TYPES);
        return { error: `${at}.type ${JSON.stringify(raw.type)} is not a field type.${suggestion ? ` Did you mean "${suggestion}"?` : ''} Legal types: ${FIELD_TYPES.join(', ')}.` };
    }
    return { spec: /** @type {CheckedFieldSpec} */ (raw) };
}

/**
 * The existing field a spec evolves: the one its fieldId names (an unknown id
 * is an error), else the one with the same key (stable id — no drop+add), else
 * none.
 * @param {CheckedFieldSpec} raw
 * @param {string} at
 * @param {{ byId: Map<string, DataField>, byKey: Map<string, DataField>, oldFields: DataField[], tableId: string }} table
 * @returns {{ old?: DataField|null, error?: string, _fixHint?: string }}  the old field, or the error
 */
function priorField(raw, at, { byId, byKey, oldFields, tableId }) {
    if (raw.fieldId !== undefined && raw.fieldId !== null) {
        const old = byId.get(raw.fieldId) || null;
        if (!old) {
            return {
                error: `${at}.fieldId ${JSON.stringify(raw.fieldId)} does not exist on ${tableId}.`,
                _fixHint: `Field ids on the table: ${oldFields.map((f) => f.id).join(', ') || '(none)'} — omit fieldId for a new field.`,
            };
        }
        return { old };
    }
    return { old: byKey.get(raw.key) || null };
}

/**
 * The stored field for a checked spec: what the spec says, and for everything
 * it leaves out what the existing field already was.
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @param {DataModel} model
 * @returns {{ field?: DataField, error?: string, _fixHint?: string }}  the field, or the error
 */
function buildField(raw, old, at, model) {
    /** @type {DataField} */
    const field = {
        id: old ? old.id : newFieldId(),
        key: raw.key,
        name: (typeof raw.name === 'string' && raw.name) ? raw.name : (old ? old.name : raw.key),
        type: raw.type,
        required: raw.required === true,
        unique: raw.unique === true,
    };
    // A field whose type changes (a conversion) inherits neither: the old
    // subtype and default belong to the old type. subtype null clears it.
    const sameType = !!old && old.type === raw.type;
    const subtype = raw.subtype !== undefined ? raw.subtype : (sameType ? old.subtype : undefined);
    if (subtype) field.subtype = subtype;
    const dflt = fieldDefault(raw, sameType ? old : null, at);
    if (dflt.error) return { error: dflt.error };
    if ('value' in dflt) field.default = dflt.value;
    applyFieldRules(field, raw, sameType ? old : null, old);
    const typed = applyTypedProps(field, raw, old, at, model);
    if (typed) return typed;
    applyIndexOptions(field, raw, old);
    return { field };
}

/**
 * The index options `indexed` and `fulltext` (schema 3): the spec's value wins,
 * null (or false) clears it, absent keeps what the field had, as long as the
 * field can still carry it: an index needs a stored column, word search a text
 * or richtext field. A field that changes into something that cannot simply
 * loses the option the call did not mention; an option the spec itself gives is
 * stored as given, and the model validator refuses one that does not fit.
 * @param {DataField} field  written in place, after its type-specific part
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 */
function applyIndexOptions(field, raw, old) {
    const indexed = raw.indexed !== undefined ? raw.indexed : (old && old.indexed === true && hasOwnColumn(field) ? true : undefined);
    if (indexed !== undefined && indexed !== null && indexed !== false) field.indexed = indexed;
    const fulltext = raw.fulltext !== undefined ? raw.fulltext : (old && old.fulltext === true && FULLTEXT_FIELD_TYPES.includes(field.type) ? true : undefined);
    if (fulltext !== undefined && fulltext !== null && fulltext !== false) field.fulltext = fulltext;
}

/**
 * A field's `default`: the spec's (read by type), else the same-type field's it
 * evolves, unless the spec gives a dynamicDefault instead. No `value` key: none.
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} sameTypeOld
 * @param {string} at
 * @returns {{ value?: unknown, error?: string }}
 */
function fieldDefault(raw, sameTypeOld, at) {
    if (raw.default !== undefined) return coerceFieldDefault(raw.default, raw.type, at);
    if (sameTypeOld && sameTypeOld.default !== undefined && !raw.dynamicDefault) return { value: sameTypeOld.default };
    return {};
}

/**
 * A key that stays through a type change: the spec's value (null included), else the old field's.
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null|undefined} old
 * @param {'access' | 'description'} key
 */
function keptThroughTypes(raw, old, key) {
    return raw[key] !== undefined ? raw[key] : old?.[key];
}

/**
 * The optional field rules (validation, dynamicDefault): the spec's value, null
 * clears it, absent inherits the field it evolves (same type only: a rule of the
 * old type does not apply to the new one). The model validator judges the shape.
 * A `default` in the spec drops an inherited dynamicDefault (one of the two).
 * @param {DataField} field  written in place
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} sameTypeOld
 * @param {DataField|null|undefined} old  the field it evolves, whatever its type
 */
function applyFieldRules(field, raw, sameTypeOld, old) {
    const pick = (/** @type {'validation' | 'dynamicDefault' | 'format' | 'display'} */ key) => (raw[key] !== undefined ? raw[key] : sameTypeOld?.[key]);
    // Column rights (columnRights.mts) are about who, and the description about what the field
    // MEANS, not about the type: they stay through a type change too. The spec's value, null
    // clears them, absent keeps what the field had.
    const access = keptThroughTypes(raw, old, 'access');
    if (access !== undefined && access !== null) field.access = access;
    const description = keptThroughTypes(raw, old, 'description');
    if (description !== undefined && description !== null) field.description = description;
    // validation, and the schema-3 text format and display (fieldFormats.mts): same rule.
    for (const key of /** @type {const} */ (['validation', 'format', 'display'])) {
        const value = pick(key);
        if (value !== undefined && value !== null) field[key] = value;
    }
    const dynamicDefault = raw.default !== undefined && raw.default !== null && raw.dynamicDefault === undefined ? undefined : pick('dynamicDefault');
    if (dynamicDefault !== undefined && dynamicDefault !== null) field.dynamicDefault = dynamicDefault;
}

/**
 * The per-type part of a field (select options, relation target, computed
 * expression), written onto it in place; the error when the spec lacks it.
 * @param {DataField} field
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @param {DataModel} model
 * @returns {{ error: string, _fixHint?: string } | null}
 */
function applyTypedProps(field, raw, old, at, model) {
    if (raw.type === 'select' || raw.type === 'multiselect') return applySelectOptions(field, raw, old, at);
    if (raw.type === 'relation') return applyRelation(field, raw, old, at, model);
    if (raw.type === 'computed') return applyComputed(field, raw, old, at);
    if (raw.type === 'lookup' || raw.type === 'rollup') return applyLinkSpec(field, raw, old, at);
    return null;
}

/**
 * A lookup's { relation, field } or a rollup's { table, relation, fn, field?, filter? }: the spec's,
 * else the field it evolves (same type). The model validator judges the shape.
 * @param {DataField} field  written in place
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @returns {{ error: string } | null}
 */
function applyLinkSpec(field, raw, old, at) {
    const key = /** @type {'lookup' | 'rollup'} */ (raw.type);
    const spec = raw[key] !== undefined ? raw[key] : (old && old.type === key ? old[key] : undefined);
    if (!spec || typeof spec !== 'object') {
        return { error: key === 'lookup' ? `${at} (lookup) requires lookup: { relation, field }.` : `${at} (rollup) requires rollup: { table, relation, fn, field?, filter? }.` };
    }
    field[key] = spec;
    return null;
}

/**
 * The spec's options, where a plain value names an option the field already has as an object
 * (`{ value, label, … }`): that option as stored, so its label and colour stay and an unchanged
 * list is no change.
 * @param {unknown[]} options
 * @param {DataField|null} old
 * @returns {unknown[]}
 */
function keepStoredOptions(options, old) {
    const stored = new Map();
    for (const o of (old && Array.isArray(old.options) ? old.options : [])) {
        const value = o && typeof o === 'object' && !Array.isArray(o) ? /** @type {{ value?: unknown }} */ (o).value : undefined;
        if (typeof value === 'string') stored.set(value, o);
    }
    return options.map((o) => (typeof o === 'string' && stored.has(o) ? stored.get(o) : o));
}

/**
 * A select field's options: the spec's, else the existing field's; none is an error.
 * @param {DataField} field  written in place
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @returns {{ error: string } | null}
 */
function applySelectOptions(field, raw, old, at) {
    const options = Array.isArray(raw.options) ? keepStoredOptions(raw.options, old)
        : (old && Array.isArray(old.options) ? old.options : []);
    if (!options.length) return { error: `${at} (${raw.type}) requires a non-empty options array (strings or {value,label}).` };
    field.options = options;
    return null;
}

/**
 * A relation field's target table and display field: the spec's, else the
 * existing field's; a missing target is an error.
 * @param {DataField} field  written in place
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @param {DataModel} model
 * @returns {{ error: string, _fixHint: string } | null}
 */
function applyRelation(field, raw, old, at, model) {
    const rel = (raw.relation && typeof raw.relation === 'object') ? raw.relation : null;
    const target = rel ? (rel.tableId || rel.table) : (old && old.relation ? old.relation.table : null);
    if (typeof target !== 'string' || !target) {
        return { error: `${at} (relation) requires relation: { tableId } — the tbl_… id of the table it points at.`, _fixHint: tableIdHint(model) };
    }
    field.relation = { table: target };
    const display = rel ? (rel.displayFieldKey || rel.displayField) : (old && old.relation ? old.relation.displayField : null);
    if (typeof display === 'string' && display) field.relation.displayField = display;
    Object.assign(field.relation, relationOptions(rel, old));
    return null;
}

/**
 * A relation's many and onDelete (schema 3): the spec's (null clears it), else what the relation already was.
 * @param {FieldSpec['relation'] | null} rel
 * @param {DataField|null} old
 * @returns {{ many?: unknown, onDelete?: unknown }}
 */
function relationOptions(rel, old) {
    /** @type {{ many?: unknown, onDelete?: unknown }} */
    const out = {};
    for (const opt of /** @type {const} */ (['many', 'onDelete'])) {
        const value = rel && rel[opt] !== undefined ? rel[opt] : old?.relation?.[opt];
        if (value !== undefined && value !== null) out[opt] = value;
    }
    return out;
}

/**
 * A computed field's expression, result type and storage; a missing expression
 * is an error.
 * @param {DataField} field  written in place
 * @param {CheckedFieldSpec} raw
 * @param {DataField|null} old
 * @param {string} at
 * @returns {{ error: string } | null}
 */
function applyComputed(field, raw, old, at) {
    const comp = (raw.computed && typeof raw.computed === 'object') ? raw.computed : (old ? old.computed : null);
    if (!comp || typeof comp.expr !== 'string' || !comp.expr.trim()) {
        return { error: `${at} (computed) requires computed: { expr, type? }.` };
    }
    // `stored` decides whether this is a real column (filterable,
    // sortable, aggregatable) or a read-time expression, and it used
    // to be dropped here — rebuilt from expr and type alone. Two ways
    // that bit: a stored column could not be authored through this
    // tool at all, and re-sending an existing table (to edit some
    // OTHER field) silently DOWNGRADED one to read-time. Every filter
    // and aggregate on it then failed with "is a read-time computed
    // field and cannot be queried", from a call that never mentioned
    // it. So: an explicit value wins, otherwise inherit what the field
    // already was — a caller who says nothing changes nothing.
    const stored = typeof comp.stored === 'boolean'
        ? comp.stored
        : Boolean(old && old.computed && old.computed.stored);
    field.computed = { expr: comp.expr, ...(comp.type ? { type: comp.type } : {}), ...(stored ? { stored: true } : {}) };
    return null;
}

/**
 * @typedef {import('./dataTools').DataField} DataField
 * @typedef {import('./dataTools').DataModel} DataModel
 * @typedef {{
 *   key?: string, name?: unknown, label?: unknown, type?: string, fieldId?: string, required?: unknown, unique?: unknown,
 *   subtype?: string, default?: unknown, options?: unknown,
 *   relation?: { tableId?: string, table?: string, displayFieldKey?: string, displayField?: string, many?: unknown, onDelete?: unknown },
 *   computed?: { expr?: unknown, type?: string, stored?: unknown },
 *   validation?: unknown, dynamicDefault?: unknown, format?: unknown, display?: unknown, access?: unknown, lookup?: unknown, rollup?: unknown,
 *   indexed?: unknown, fulltext?: unknown, description?: unknown,
 * }} FieldSpec  one entry of app_upsert_table's fields[] as authored
 * @typedef {FieldSpec & { key: string, type: string }} CheckedFieldSpec  a spec past checkFieldSpec: a valid key and type
 */

module.exports = { coerceFieldDefault, normaliseFieldSpec, checkFieldSpec, priorField, buildField };

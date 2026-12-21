// @typecheck strict
/**
 * Data engine — which words of the data vocabulary (vocabulary.js) were added after the
 * frozen base, and what each one means.
 *
 * vocabulary.js keeps the lists themselves (FIELD_TYPES, FILTER_OPS, AGG_FNS, DATE_BUCKETS,
 * ROW_RULE_WORDS): a new word is appended there, AFTER the base words, so every enum built from a list keeps
 * its base prefix. The word is then marked here, in the table of its family:
 *
 *   fieldTypes    a field type                       autonumber: { since: 3, description }
 *   fieldOptions  a key of a field declaration       validation: { since: 3, shape, description }
 *                 (`access`, the column rights of a field, is one of them: columnRights.mts)
 *   tableOptions  a key of a table declaration       indexes:    { since: 3, shape, description }
 *   filterOps     a filter operator                  search:     { since: 3, description }
 *   aggFns        an aggregate function              median:     { since: 3, description }
 *   dateBuckets   a date bucket of a group           fortnight:  { since: 3, description }
 *   rowRule       a word of a row rule               viewer.email: { since: 3, description }
 *
 * `description` is one sentence or more on what the word does; `shape` (field options only)
 * is the value's shape as catalogue text (field and table options only). A word without a mark is base vocabulary.
 *
 * What a mark does:
 *   - The App Studio builder's pinned prompt and the wording of its tool schemas name the BASE
 *     words only (BASE_FIELD_TYPES …), so they do not move when a word is added. The marked
 *     words are listed in the prompt's extension index under the `data` family and served in
 *     full by app_inspect_catalog (appStudio/catalogTiers.mts); the schemas' enums accept them.
 *   - A filter operator, aggregate function or date bucket used in a binding or a step of an
 *     app definition stores that definition with at least the mark's schemaVersion
 *     (appStudio/schemaSince.mts). Field types, field and table options and row rules live in the data
 *     model, which carries its own version (DATA_MODEL_VERSION below).
 *
 * THE DATA MODEL'S OWN VERSION. `model.modelVersion` says which data model vocabulary a model
 * needs. This installation reads models up to DATA_MODEL_VERSION; a model that says more was
 * written by a newer installation, and every way in (a save, an import, a template, a Solution)
 * refuses it with 422 `data_model_newer` before anything is written (modelVersion.mts). It is
 * never lowered to a version this installation knows: that would store the newer words as if
 * they were understood. A word added to the data model later raises DATA_MODEL_VERSION and is
 * marked here with that version.
 *
 * LAYER: core/, literals and vocabulary.js only (see the note there).
 */

'use strict';

const vocabulary = require('./vocabulary');
const linkedFields = require('./linkedFields');

/**
 * The newest data model version this installation reads (`model.modelVersion`). A model is stored
 * with the lowest version its words need: 1 without the words below, 2 with the warehouse words
 * `layer`, `subjectFields` (tables) and `load` (connectors), which warehouseWords.mts marks, or
 * with `measures` (a mark's `modelVersion`).
 */
const DATA_MODEL_VERSION = 3;

/**
 * @typedef {{ since: number, description: string, shape?: string, modelVersion?: number }} VocabularyMark
 * @typedef {'fieldTypes' | 'fieldOptions' | 'tableOptions' | 'modelOptions' | 'filterOps' | 'aggFns' | 'dateBuckets' | 'rowRule'} VocabularyFamily
 */

/** @type {Readonly<Record<VocabularyFamily, Readonly<Record<string, VocabularyMark>>>>} */
const DATA_VOCABULARY_MARKS = Object.freeze({
    fieldTypes: Object.freeze({
        autonumber: Object.freeze({
            since: 3,
            description: 'A whole number the server assigns on create: 1, 2, 3 and on per table. '
                + 'Read-only and always unique: never write, seed or default it. App tables only (not in an automation datatable).',
        }),
        json: Object.freeze({
            since: 3,
            description: 'A JSON value: an object, an array, a number, a string or a boolean. '
                + 'Stored as JSON text. A written string must itself be JSON text. App tables only.',
        }),
        user: Object.freeze({
            since: 3,
            description: 'The user id of a member of the organisation. '
                + 'dynamicDefault "currentUser.id" fills it with the signed-in user on create. App tables only.',
        }),
        lookup: Object.freeze({
            since: 3,
            description: 'Shows one field of the record a relation field points at. '
                + 'Read-only, no column: give it lookup { relation, field }. It reads null when the viewer may not read that record, '
                + 'and it cannot be filtered or sorted on (filter on "<relation>.<field>" instead). App tables only.',
        }),
        rollup: Object.freeze({
            since: 3,
            description: 'A count, sum, min, max or average over the records pointing here. '
                + 'Read-only, no column: give it rollup { table, relation, fn, field?, filter? }. Only the child records the viewer may read are counted, '
                + 'an empty count reads 0 and an empty sum/min/max/avg reads null. It cannot be filtered, sorted or aggregated on. App tables only.',
        }),
    }),
    fieldOptions: Object.freeze({
        validation: Object.freeze({
            since: 3,
            shape: '{ min?, max?, minLength?, maxLength?, pattern?, enforceOptions?, message? } | null',
            description: 'Rules every write of this field must pass, checked by the server. '
                + 'number: min, max. text: minLength, maxLength, pattern (a case-sensitive regular expression, e.g. "^[0-9]{4}[A-Z]{2}$"). '
                + 'select/multiselect: enforceOptions true accepts only the listed options. message replaces the generated error sentence. '
                + 'An empty value always passes (use required for that), and rows already stored are not re-checked. null removes the rules.',
        }),
        dynamicDefault: Object.freeze({
            since: 3,
            shape: `${Object.keys(vocabulary.DYNAMIC_DEFAULTS.types).map((v) => JSON.stringify(v)).join(' | ')} | null`,
            description: 'A value filled in when a record is created without one. '
                + '"now" on a datetime field, "today" (UTC date) on a date field, "currentUser.id" (the signed-in user\'s id) on a text or user field. '
                + 'Not together with default. null removes it.',
        }),
        format: Object.freeze({
            since: 3,
            shape: `${vocabulary.TEXT_FORMATS.values.map((v) => JSON.stringify(v)).join(' | ')} | null`,
            description: 'The kind of text a text field holds, checked on every write. '
                + 'email: an e-mail address. url: a web address (https:// or http://). phone: a phone number. '
                + 'The column stays text, so adding or removing it migrates nothing. null removes it.',
        }),
        display: Object.freeze({
            since: 3,
            shape: `{ currency?, decimals?, unit?, dateStyle?: ${vocabulary.FIELD_DISPLAY.dateStyles.join('|')} } | null`,
            description: 'How the value is shown, never how it is stored. '
                + `number/computed: currency (an ISO code like "EUR"), decimals (0-${vocabulary.FIELD_DISPLAY.MAX_DECIMALS}), unit (a short suffix like "kg", not with currency). `
                + 'date/datetime: dateStyle. null removes it.',
        }),
        access: Object.freeze({
            since: 3,
            shape: '{ read?: [roleKey, …], write?: [roleKey, …] } | null',
            description: 'Column rights: which roles may read the field and which may write it. '
                + 'read: only these roles (and the owner) get the field. For every other role it is left out of each record and cannot be used in a filter, sort, search, group or aggregate (such a read is refused), '
                + 'so do not bind a chart, a filter or a sort that other roles see to it. A computed field over a hidden field is hidden too. '
                + 'write: only these roles may set the field. Left out, write follows read. An empty list means the owner only, and "public" has the field only when a list names it. '
                + 'Not on a linked table. A unique field cannot be writable by a role that may not read it, and a relation with onDelete takes no read list. '
                + 'A lookup through a hidden relation is hidden too; a lookup or rollup that reads a field the role may not read on the other table reads null. null removes the rights.',
        }),
        lookup: Object.freeze({
            since: 3,
            shape: '{ relation: <relation field key of this table>, field: <field key of the related table> }',
            description: 'What a lookup field shows: a field of the record its relation points at. '
                + 'relation is a single relation field of the same table, field a stored field (or created_at, updated_at) of the table it points at, '
                + 'not another lookup or rollup.',
        }),
        rollup: Object.freeze({
            since: 3,
            shape: `{ table: <child table id or key>, relation: <relation field key of the child pointing here>, fn: ${linkedFields.ROLLUP_FNS.join('|')}, field?: <number field of the child>, filter?: [{ field, op, value }] }`,
            description: 'What a rollup field computes over the child records pointing here. '
                + 'field is required for every fn but count. filter (at most '
                + `${linkedFields.LINKED_FIELD_LIMITS.MAX_ROLLUP_FILTERS} clauses) keeps only the child records whose own fields match, e.g. [{ "field": "status", "op": "eq", "value": "open" }].`,
        }),
        'relation.many': Object.freeze({
            since: 3,
            shape: 'true',
            description: 'A relation that holds several records: its value is a list of record ids. '
                + 'Write the whole list ([] clears it), read it as that list, expand it to the records, and filter with op "contains" / "notContains" and one id. '
                + 'Ids of records the viewer may not read are left out of the list and are kept when the viewer writes it. Not with unique, required or onDelete. '
                + 'App tables only, pointing at an app table.',
        }),
        'relation.onDelete': Object.freeze({
            since: 3,
            shape: `${linkedFields.ON_DELETE_RULES.map((v) => JSON.stringify(v)).join(' | ')} | null`,
            description: 'What deleting a record does to the records whose relation points at it. '
                + '"restrict": the delete is refused while any points at it. "setNull": their relation is emptied. "cascade": they are deleted too, and so on down. '
                + 'The person deleting must be allowed to change (setNull) or delete (cascade) every one of them, or nothing is deleted. '
                + `At most ${linkedFields.DEFAULT_CASCADE_MAX_ROWS} records per delete by default. Leave it out for the plain behaviour. Single relations between app tables only.`,
        }),
        indexed: Object.freeze({
            since: 3,
            shape: 'true | null',
            description: 'An index on this column, so filters and sorts on it stay fast. '
                + 'Only on a field with a stored column: not a lookup, rollup, many relation or read-time computed field; a stored computed field can have one. '
                + 'It is the same index as a table `indexes` entry on this field alone. Adding or removing it changes no row; adding it reads every row once. '
                + 'App tables only. null removes it.',
        }),
        fulltext: Object.freeze({
            since: 3,
            shape: 'true | null',
            description: 'Word search on this field, through an index of its words. '
                + 'Searching it then stays fast on a big table: a search finds the rows that hold every word, by the start of a word and whatever the case ("red bik" finds "Red Bike"). '
                + 'text and richtext fields only. Turning it on builds the index over the rows the table holds, and every later write keeps it current. '
                + 'App tables only. null removes it.',
        }),
        description: Object.freeze({
            since: 3,
            shape: `<text, at most ${vocabulary.MAX_FIELD_DESCRIPTION_LEN} characters> | null`,
            description: 'One line on what the field means, for the assistant that reads rows. '
                + 'The assistant that looks up rows in the table reads it beside the name. Say what a value stands for and how it is written ("Frame size in cm as printed on the tube"), not what the name already says. '
                + 'Any field type; it stays through a type change. null removes it.',
        }),
    }),
    // Keys of a table declaration (`model.tables[]`) beside id, key, name, icon, fields, access and source.
    tableOptions: Object.freeze({
        indexes: Object.freeze({
            since: 3,
            shape: `[{ fields: [<field key>, …] }] (at most ${linkedFields.LINKED_FIELD_LIMITS.MAX_INDEXES}, each 1-${linkedFields.LINKED_FIELD_LIMITS.MAX_INDEX_FIELDS} fields)`,
            description: 'Indexes that make filters and sorts on these columns fast on big tables. '
                + 'Each lists stored columns in order (no lookup, rollup, many relation or read-time computed field). '
                + 'Adding or removing one never rebuilds the table or changes a row. App tables only. '
                + 'For one column the field option indexed says the same; an entry that names a removed field is dropped with the field.',
        }),
        derive: Object.freeze({
            since: 3,
            shape: '[{ id: "dr_<6-12 a-z0-9>", kind: regex|keywords|split|map|expr|code|link|formula, target, from?, when?: { field, op, value? }, …the kind\'s own keys }] (at most 40) | null',
            description: 'Rules that fill fields of a row from its other fields, in order. '
                + 'They run on every write of a row that sets a field they read (a form, an action, an import, a connector sync) and in a backfill over the stored rows (app_run_derive). '
                + 'regex { patterns: [first that matches wins], group?: 1, flags?: "i", pick?: first|max|min|sum|count|join, range?: [min, max], otherwise? }; '
                + 'keywords { cases: [{ value, patterns: […] }], otherwise? }; split { separator, position, trim? }; '
                + 'map { values: { code: label }, splitBy?, join?, otherwise? }; expr { expr: "<formula over the row\'s field keys>" }; '
                + 'code { code: "function derive(row) { return { <target>: value } }", targets: [<field key>, …] } (no target); '
                + 'link { table: <table id>, matchField: <text field of that table>, create?: true } with a single relation field as target. '
                + 'formula { from, formula: "{ <target>: word(value, 1), … }", targets: [<field key>, …] } (no target): value is the text of from, row the row; scan functions words, word, before, after, between, unit, numbers, pick, pickAll, hasDigit. '
                + 'Patterns are regular expressions without look-ahead, look-behind or back-references, and without a repeat or | inside a repeated group. '
                + 'A target is an ordinary stored field (text, number, date, datetime, bool, select, multiselect), not required or unique, and not a field the table\'s mailbox import matches on or fills from the file. '
                + 'On a multiselect target regex gives every match, keywords every case that matches, map with splitBy every label. '
                + 'A rule that fails on a row leaves its target empty and is counted. null removes the rules. App tables only.',
        }),
        deriveDetails: Object.freeze({
            since: 3,
            shape: '[{ id: "ds_<6-12 a-z0-9>", destination: { kind: "details", table: <table id>, link: <field id> }, rules: [<derive rules>] }] (at most 5) | null',
            description: 'Rule sets that fill a DETAILS TABLE instead of this table\'s own fields. One row of that table per row of this one. '
                + 'A details table is an app table with a single relation field to this table that is unique and has onDelete "cascade" (that field is `link`); '
                + 'make it with app_upsert_table first. The rules read the fields of this table (as in derive) and their targets are fields of the details table. '
                + 'The details row is made on the first derive, kept up to date on every write after it, and deleted with its row. '
                + 'At most one set per details table. null removes the sets. App tables only.',
        }),
    }),
    filterOps: Object.freeze({
        search: Object.freeze({
            since: 3,
            description: 'Rows whose text field holds every word of the value. '
                + 'Each word matches at the start of a word, without regard to case: '
                + '{ "field": "description", "op": "search", "value": "cable 3x2.5" }. Fast on a field with "fulltext": true (it reads the word index); '
                + 'on any other field it works as a contains per word, which reads every row. A value without a word filters nothing.',
        }),
    }),
    aggFns: Object.freeze({
        countDistinct: Object.freeze({
            since: 3,
            description: 'Counts the different non-empty values of a field. Needs a field: { "fn": "countDistinct", "field": "<field>", "as": "<alias>" }.',
        }),
    }),
    dateBuckets: Object.freeze({}),
    // Keys of the data model itself beside tables, roles, roleMapping, connectors and directory.
    // `modelVersion` is the data model version a model that holds the key needs.
    modelOptions: Object.freeze({
        businessRules: Object.freeze({
            since: 9, modelVersion: 3,
            shape: '{ active: Rule[], draft?: Rule[], activeVersion?, activatedBy?, activatedAt? }',
            description: 'Server rules. Inspect and test with app_list_business_rules. Propose a change with app_business_rules. The owner activates the saved draft in Data.',
        }),
        measures: Object.freeze({
            since: 4,
            modelVersion: 2,
            shape: '[{ id: "msr_<hex>", key, name?, table, agg: { fn, field? | expr?, orderBy?, per? }, where?: [{ field | path, op, value }], dateField?, grain?, format?: { style, currency?, decimals? }, variants?: ["lastYear" | "monthToDate" | "yearToDate" | "changeLastYearPct" | "last12Months"], versionOf? } '
                + '| { id, key, name?, calc: "<expression over measure keys>", params?: [{ name, type: "number", default }], format? }]',
            description: 'A number defined once that every chart, stat and AI answer reads alike. '
                + 'Revenue, open orders, a balance: one measure per idea, never a dataset per level of detail. '
                + 'A base measure folds one table: agg.fn is an aggregate (count, sum, avg, min, max, p50, p90, countDistinct) over a field or a row expression (expr: "price * quantity"), '
                + 'or last/first: the value of the latest (earliest) row by orderBy per key in per, summed over the keys (a balance). where narrows the rows the measure counts; '
                + 'dateField is the date it is read over; grain the finest date level it may be split by. '
                + 'A calculation (calc) combines measures, its params and numbers with + - * /, comparisons, CASE WHEN, coalesce, abs, round, greatest and least; a division by zero is empty. '
                + 'A path (customer.region) follows single relations. A measure never reads a raw or linked table, and it is hidden from a role that may not read any field it reads. '
                + 'variants are time switches on the measure (they need the calendar and a dateField); each makes a figure read as the entry { measure, time: <switch> } ("Revenue, last year"). '
                + 'versionOf names the measure this one is a version of (the same with an extra condition): it follows that measure\'s variants and holds none of its own. '
                + 'Read them with a binding { kind: "measures", measures: [<key> | { measure, time } | { measure, variant?, share?, ignore?, as? }, …], by?: [{ path } | { date, level }], filters?, range?, topN? }.',
        }),
        calendar: Object.freeze({
            since: 4,
            modelVersion: 2,
            shape: '{ timeZone, fiscalYearStartMonth?: 1-12, weekStart?: "monday" | "sunday" | "saturday", firstYear?, lastYear? }',
            description: 'The app\'s calendar: its time zone and the first month of its fiscal year. '
                + 'With it a split by date gives every period (an empty month is 0) and the fiscal levels fiscalYear, fiscalQuarter and fiscalPeriod; '
                + 'variants compare periods ({ measure, variant: { accumulate: ytd | qtd | mtd | running | { rolling: { n, level } }, compare: previousPeriod | previousYear, as: value | change | changePct, toDate } }), '
                + 'and range takes thisMonth, lastFiscalYear, last12Months and the like, or { from, to }. '
                + 'A share ({ measure, share: total | parent | all, ignore?: [<filter path>] }) and topN ({ n, by, others? }) need no calendar. '
                + 'Set it with app_set_calendar; a change of timeZone moves days, so it asks for a confirmation and rebuilds the calendar.',
        }),
    }),
    // Row rules (`access.rowFilters[role]` of a table): what a rule can know about the viewer
    // beyond id, role and organizationId, the membership test and the rule per operation.
    rowRule: Object.freeze({
        'viewer.orgId': Object.freeze({
            since: 3,
            description: 'The organisation of the viewer\'s own account. The same on every path, and null for an anonymous visitor of a public page: use it in a new rule where viewer.organizationId stood.',
        }),
        'viewer.email': Object.freeze({
            since: 3,
            description: 'The address of the viewer\'s account. Compared like any value: record.assignee == viewer.email.',
        }),
        'viewer.groups': Object.freeze({
            since: 3,
            description: 'The ids of the groups the viewer is in, a list for the right of `in`. Never compared as one value: write record.team in viewer.groups.',
        }),
        in: Object.freeze({
            since: 3,
            description: 'Membership of a list of the viewer: record.team in viewer.groups. The left side is a text or select field (or id, created_by, org_id), and a viewer in no group matches no row.',
        }),
        perOperation: Object.freeze({
            since: 3,
            description: 'A row rule per operation in place of one rule for all three. rowFilters[role] is then { read, update, delete } with a formula each, every key optional: an operation left out follows the read formula (never broader than read), and the formula `true` gives that operation every row.',
        }),
    }),
});

/** The list each family marks words of (field and table options are keys, not a list). */
const FAMILY_LISTS = Object.freeze({
    fieldTypes: vocabulary.FIELD_TYPES,
    filterOps: vocabulary.FILTER_OPS,
    aggFns: vocabulary.AGG_FNS,
    dateBuckets: vocabulary.DATE_BUCKETS,
    rowRule: vocabulary.ROW_RULE_WORDS,
});

/**
 * True for a `since` above the base schema version (2).
 * @param {unknown} since
 */
function isAboveBase(since) {
    return typeof since === 'number' && Number.isInteger(since) && since > 2;
}

/**
 * `list` without the words `marks` marks above the base. The same array when nothing is
 * marked, so a caller can tell by identity that the two tiers are one.
 * @template {readonly string[]} L
 * @param {L} list
 * @param {Readonly<Record<string, { since?: unknown }>>} marks
 * @returns {readonly string[]}
 */
function baseWords(list, marks) {
    const out = list.filter((word) => !(Object.hasOwn(marks, word) && isAboveBase(marks[word].since)));
    return out.length === list.length ? list : Object.freeze(out);
}

/**
 * word → since, for the marked words of one family.
 * @param {Readonly<Record<string, { since?: unknown }>>} marks
 * @returns {Record<string, number>}
 */
function sinceMap(marks) {
    /** @type {Record<string, number>} */
    const out = {};
    for (const [word, mark] of Object.entries(marks)) {
        if (isAboveBase(mark.since)) out[word] = /** @type {number} */ (mark.since);
    }
    return out;
}

/**
 * The base tier of the four lists, for a given mark table (the shipped one by default).
 * @param {Readonly<Record<string, Readonly<Record<string, { since?: unknown }>>>>} [marks]
 */
function baseVocabulary(marks = DATA_VOCABULARY_MARKS) {
    return {
        FIELD_TYPES: baseWords(vocabulary.FIELD_TYPES, marks.fieldTypes || {}),
        FILTER_OPS: baseWords(vocabulary.FILTER_OPS, marks.filterOps || {}),
        AGG_FNS: baseWords(vocabulary.AGG_FNS, marks.aggFns || {}),
        DATE_BUCKETS: baseWords(vocabulary.DATE_BUCKETS, marks.dateBuckets || {}),
    };
}

/**
 * The marks of the query vocabulary as an app definition spells it: the key a clause holds
 * the word under (`op` of a filter clause, `fn` of an aggregate, `bucket` of a group) → word → since.
 * @param {Readonly<Record<string, Readonly<Record<string, { since?: unknown }>>>>} [marks]
 */
function queryValuesSince(marks = DATA_VOCABULARY_MARKS) {
    return { op: sinceMap(marks.filterOps || {}), fn: sinceMap(marks.aggFns || {}), bucket: sinceMap(marks.dateBuckets || {}) };
}

const BASE = baseVocabulary();

module.exports = {
    DATA_MODEL_VERSION,
    DATA_VOCABULARY_MARKS,
    FAMILY_LISTS,
    BASE_FIELD_TYPES: BASE.FIELD_TYPES,
    BASE_FILTER_OPS: BASE.FILTER_OPS,
    BASE_AGG_FNS: BASE.AGG_FNS,
    BASE_DATE_BUCKETS: BASE.DATE_BUCKETS,
    QUERY_VALUES_SINCE: queryValuesSince(),
    baseVocabulary,
    queryValuesSince,
    isAboveBase,
};

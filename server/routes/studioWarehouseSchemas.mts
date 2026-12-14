/** Request validation for Studio warehouse sources, loads and model tables. */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { z, bodyOf, queryOf, closedObject, worded, flag, wholeNumber, idList } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const MAX_ERASE_KEYS = 10_000;
const ID_TEXT = 'id is the app id.';
const SOURCE_TEXT = 'sourceId is the id of a source (a connector with a load block) of the app.';
const TABLE_TEXT = 'tableId is the id of a raw table of the app.';
export const idOf = (message: string) => worded(message).min(1, message).max(200, message);
export const AppParams = closedObject({ id: idOf(ID_TEXT) }, 'An app address');
export const SourceParams = closedObject({ id: idOf(ID_TEXT), sourceId: idOf(SOURCE_TEXT) }, 'A source address');
export const TableParams = closedObject({ id: idOf(ID_TEXT), tableId: idOf(TABLE_TEXT) }, 'A table address');

export const NoBody = bodyOf({}, 'This request');
export const RunsQuery = queryOf({
    sourceId: idOf(SOURCE_TEXT).optional(),
    limit: wholeNumber('limit is a whole number from 1 to 200.', { min: 1, max: 200 }).optional(),
}, 'The run log');
export const ConfirmBody = bodyOf({ sourceIds: idList('sourceIds lists at most 100 source ids.', 100).optional() }, 'Confirming sources');
export const PauseBody = bodyOf({ paused: flag('paused is true (pause the source) or false (resume it).') }, 'Pausing a source');
const KEYS_TEXT = `keys lists at most ${MAX_ERASE_KEYS} source keys, each at most 500 characters.`;
const SUBJECT_TEXT = 'subject is the value that identifies the person (an e-mail address, a customer number), at most 500 characters.';
/** Also the body of erasing from a removed raw table's restore point (studio/appDataRestore.mts). */
export const EraseBody = bodyOf({
    keys: z.array(worded(KEYS_TEXT).min(1, KEYS_TEXT).max(500, KEYS_TEXT), { error: KEYS_TEXT }).min(1, KEYS_TEXT).max(MAX_ERASE_KEYS, KEYS_TEXT).optional(),
    subject: worded(SUBJECT_TEXT).trim().min(1, SUBJECT_TEXT).max(500, SUBJECT_TEXT).optional(),
}, 'Erasing rows').refine((b) => (b.keys === undefined) !== (b.subject === undefined), { message: 'Send either keys or subject, not both.' });

export const AiValuesBody = bodyOf({
    objectId: idOf('objectId is the id of a source or a raw table of the app.'),
    enabled: flag('enabled is true (the AI may read the values of its person columns) or false (only their profile).'),
}, 'The AI values switch');
const REASON_TEXT = 'reason says why the table of a source that was part of the published app goes, at most 500 characters.';
export const RemoveBody = bodyOf({ reason: worded(REASON_TEXT).trim().max(500, REASON_TEXT).optional() }, 'Removing a source');
const NAME_TEXT = 'name is the name of the source, 1 to 200 characters.';
const EVERY_TEXT = 'everyMinutes is a whole number of minutes from 1 to 10080, or null to load only by hand.';
const FRESH_TEXT = 'freshnessMinutes is a whole number of minutes from 1 to 525600, or null for no goal.';
const FIELD_TEXT = 'fields lists { key, type } for columns of the raw table, at most 1000.';
const FORMATS_TEXT = 'formats names per column { date?: "dmy" | "mdy" | "ymd", decimal?: "," | "." }.';
const SUBJECT_FIELDS_TEXT = 'subjectFields lists at most 20 column keys the owner marks as personal.';
const NOT_PERSONAL_TEXT = 'notPersonal lists at most 200 column keys the owner decided hold no personal data.';
const FILE_NAME = 'fileName is the name of the uploaded file, at most 255 characters.';
const FILE_FORMAT = 'format names the file format.';
export const FileUpdateBody = bodyOf({
    action: z.enum(['review', 'save']),
    attachmentId: idOf('attachmentId identifies a file of this app.').max(100),
    format: z.enum(['csv', 'xlsx', 'xls', 'ods', 'json'], { error: FILE_FORMAT }),
    fileName: worded(FILE_NAME).trim().min(1, FILE_NAME).max(255, FILE_NAME),
    expectedVersion: wholeNumber('expectedVersion is the version that was reviewed.', { min: 0 }).optional(),
}, 'A new file for a source');
export const SettingsBody = bodyOf({
    name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(200, NAME_TEXT).optional(),
    everyMinutes: wholeNumber(EVERY_TEXT, { min: 1, max: 10080 }).nullable().optional(),
    freshnessMinutes: wholeNumber(FRESH_TEXT, { min: 1, max: 525_600 }).nullable().optional(),
    fields: z.array(closedObject({ key: idOf(FIELD_TEXT), type: worded(FIELD_TEXT).min(1, FIELD_TEXT).max(20, FIELD_TEXT) }, 'A column'), { error: FIELD_TEXT }).max(1000, FIELD_TEXT).optional(),
    formats: z.record(z.string().max(200), closedObject({
        date: z.enum(['dmy', 'mdy', 'ymd'], { error: FORMATS_TEXT }).optional(),
        decimal: z.enum([',', '.'], { error: FORMATS_TEXT }).optional(),
    }, 'A column format'), { error: FORMATS_TEXT }).optional(),
    subjectFields: idList(SUBJECT_FIELDS_TEXT, 20).optional(),
    notPersonal: idList(NOT_PERSONAL_TEXT, 200).optional(),
}, 'The settings of a source');
const CONN_TEXT = 'A database connection is { engine?, label?, host, port?, database, user, password, sslmode?, charset? }, each a short text.';
const connText = (max: number) => worded(CONN_TEXT).max(max, CONN_TEXT);
export const ConnectionBody = bodyOf({
    engine: z.enum(['postgres', 'firebird'], { error: CONN_TEXT }).optional(), charset: connText(31).optional(),
    label: connText(100).optional(), host: connText(253).min(1, CONN_TEXT), port: wholeNumber('port is a number from 1 to 65535.', { min: 1, max: 65535 }).optional(),
    database: connText(128).min(1, CONN_TEXT), user: connText(128).min(1, CONN_TEXT), password: z.string({ error: CONN_TEXT }).min(1, CONN_TEXT).max(255, CONN_TEXT),
    sslmode: z.enum(['disable', 'require', 'verify-full'], { error: 'sslmode is disable, require or verify-full.' }).optional(),
}, 'A database connection');
const BROWSE_TEXT = 'browse takes { engine: "postgres" | "firebird", connection?, schema?, relation? }.';
export const BrowseBody = bodyOf({
    engine: z.enum(['postgres', 'firebird'], { error: BROWSE_TEXT }), connection: worded(BROWSE_TEXT).max(100, BROWSE_TEXT).optional(),
    schema: worded(BROWSE_TEXT).max(128, BROWSE_TEXT).optional(), relation: worded(BROWSE_TEXT).max(128, BROWSE_TEXT).optional(),
}, 'Browsing a database');
const PLAN_TEXT ='step is "inspect" (read the first page), "trial" (map it onto the proposed raw table) or "save" (store the source as a draft).';
const SOURCE_ARGS_TEXT = 'source holds what app_upsert_source takes: { name?, kind, connection, table, load }.';
export const PlanBody = bodyOf({
    step: z.enum(['inspect', 'trial', 'save'], { error: PLAN_TEXT }),
    source: z.record(z.string(), z.unknown(), { error: SOURCE_ARGS_TEXT }),
}, 'Planning a source');

const MODEL_TEXT = 'tableId is the id of a model table of the app.';
export const ModelParams = closedObject({ id: idOf(ID_TEXT), tableId: idOf(MODEL_TEXT) }, 'A model table address');
const FROM_TEXT = 'from is the id of a raw table of the app.';
const MODEL_NAME_TEXT = 'name is the name of the model table, 1 to 120 characters.';
export const CreateModelBody = bodyOf({
    from: idOf(FROM_TEXT),
    name: worded(MODEL_NAME_TEXT).trim().min(1, MODEL_NAME_TEXT).max(120, MODEL_NAME_TEXT).optional(),
}, 'A new model table');
const STEPS_TEXT = 'steps lists the steps of the recipe, 1 to 100, each an object with one key: its kind.';
export const steps = z.array(z.record(z.string().max(40), z.unknown(), { error: STEPS_TEXT }), { error: STEPS_TEXT }).min(1, STEPS_TEXT).max(100, STEPS_TEXT);
const KEEP_TEXT = 'keep lists the columns of the recipe the model table keeps, at most 400.';
const RECIPE_CONFIRM_TEXT = 'confirm is true when the owner saw what dropping or renaming fields breaks and saves anyway.';
const RECIPE_PUBLISH_TEXT = 'publish is true when the owner saw the summary of what the steps change and publishes them.';
const MODEL_VERSION = wholeNumber('expectedVersion identifies the model as it was reviewed.', { min: 0 });
const CHECK_COLUMN = idOf('A column of the model table.');
export const CheckBody = bodyOf({
    action: z.enum(['review', 'add', 'edit', 'remove']),
    expectedVersion: MODEL_VERSION,
    index: wholeNumber('index identifies the rule to edit or remove.', { min: 0, max: 49 }).optional(),
    check: closedObject({
        kind: z.enum(['not_null', 'unique', 'allowed_values', 'row_count', 'expression', 'relationship']),
        severity: z.enum(['warn', 'block']),
        name: z.string().trim().min(1).max(120).optional(),
        field: CHECK_COLUMN.optional(),
        fields: z.array(CHECK_COLUMN).min(1).max(8).optional(),
        values: z.array(z.union([z.string().max(500), z.number(), z.boolean()])).min(1).max(100).optional(),
        min: z.number().int().nonnegative().optional(),
        max: z.number().int().nonnegative().optional(),
        expr: z.string().trim().min(1).max(4000).optional(),
        table: idOf('The linked table.').optional(),
        toField: CHECK_COLUMN.optional(),
    }, 'A model table check').optional(),
}, 'A change to the quality checks');
export const RecipeBody = bodyOf({ steps, expectedVersion: MODEL_VERSION.optional(), keep: idList(KEEP_TEXT, 400).optional(), confirm: flag(RECIPE_CONFIRM_TEXT).optional(), publish: flag(RECIPE_PUBLISH_TEXT).optional() }, 'The recipe of a model table');
export const CompareBody = bodyOf({ steps }, 'Draft steps of a model table');
const HELD_TEXT = 'decision is "approve" (the held rows take the table\'s place) or "reject" (they go).';
export const HeldBody = bodyOf({ decision: z.enum(['approve', 'reject'], { error: HELD_TEXT }) }, 'Held rows of a model table');
const IMPACT_TABLE_TEXT = 'tableId is the id of a table of the app.';
const IMPACT_FIELD_TEXT = 'field is the key of a field of that table (without it: the whole table).';
const IMPACT_TO_TEXT = 'to is the new key of the field when it is renamed (without it: the field goes).';
export const ImpactBody = bodyOf({
    tableId: idOf(IMPACT_TABLE_TEXT),
    field: idOf(IMPACT_FIELD_TEXT).optional(),
    to: idOf(IMPACT_TO_TEXT).optional(),
}, 'What a change breaks');
const LINK_TEXT = 'A link names field (a column of this model table), toTable (the id of a table of the app) and toField (its column).';
export const LinkCheckBody = bodyOf({ field: idOf(LINK_TEXT), toTable: idOf(LINK_TEXT), toField: idOf(LINK_TEXT) }, 'A link to check');
export const LinkBody = bodyOf({ field: idOf(LINK_TEXT), toTable: idOf(LINK_TEXT).optional(), toField: idOf(LINK_TEXT).optional(), remove: flag('remove is true to take the link away.').optional() }, 'A link of a model table');
const UPTO_TEXT = 'upTo is the number of the step (from 0) the rows are shown after.';
export const PreviewBody = bodyOf({ tableId: idOf(MODEL_TEXT).optional(), steps, upTo: wholeNumber(UPTO_TEXT, { min: 0, max: 99 }).optional() }, 'A preview of a recipe');
const ROLES_TEXT = 'roles lists the app roles that read the model table, at most 50.';
const RULE_TEXT = 'rowFilters gives a row rule per role, each at most 2000 characters.';
const FIELD_READ_TEXT = 'fieldRead names per field the roles that still read it, or null for every role that reads the table.';
const CONFIRM_TEXT = 'confirmed is true: the owner confirmed who gets to read this table.';
const ACKS_TEXT = 'goLiveAcks lists what the owner acknowledged of the check of the live app, at most 1000 items of at most 300 characters.';
export const AccessBody = bodyOf({
    roles: idList(ROLES_TEXT, 50),
    rowFilters: z.record(z.string().max(100), worded(RULE_TEXT).max(2000, RULE_TEXT), { error: RULE_TEXT }).optional(),
    fieldRead: z.record(z.string().max(100), idList(FIELD_READ_TEXT, 50).nullable(), { error: FIELD_READ_TEXT }).optional(),
    confirmed: z.literal(true, { error: CONFIRM_TEXT }),
    goLiveAcks: z.array(worded(ACKS_TEXT).max(300, ACKS_TEXT), { error: ACKS_TEXT }).max(1000, ACKS_TEXT).optional(),
}, 'Who reads a model table');

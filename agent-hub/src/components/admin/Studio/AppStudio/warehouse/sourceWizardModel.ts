// "Add a source", the pure part: the wizard's state, what each step still needs, and the
// arguments the server plans the source with (app_upsert_source's, so the wizard and the
// builder's tool make the same source from the same input).

import type { InspectColumn, SourceArgs, SourceLoad, TrialResult, ValueFormat } from '@/api/studioWarehouse';

export type SourceKind = 'rest' | 'integration_tool' | 'file' | 'database' | 'push';
export type Strategy = 'full' | 'incremental' | 'append' | 'push';
export type DatabaseEngine = 'postgres' | 'firebird';
type VersionKind = 'number' | 'timestamp' | 'text';
export type WizardStep = 1 | 2 | 3 | 4;
export type PagingKind = '' | 'offset' | 'page' | 'cursor' | 'link';
export type FileFormat = 'csv' | 'xlsx' | 'xls' | 'ods' | 'json';

/**
 * A column of the source as the wizard keeps it. `personal`: the kind the scan or the column's name
 * found (`found`: the owner cannot unmark it); `marked`: the owner's answer to "is this personal
 * data" (a column the scan could not check starts marked). `format`: how its dates and numbers are
 * written; `askFormat`: the values fit more than one way, so the owner chooses.
 */
export interface WizardField {
    key: string; type: string; include: boolean; personal?: string;
    marked?: boolean; found?: boolean; format?: ValueFormat; askFormat?: boolean;
}

export interface WizardState {
    kind: SourceKind;
    name: string;
    rest: { url: string; rowsPath: string; credentialProvider: string };
    /** How a REST source answers in pages: the placeholder of its address that takes the page. */
    paging: { kind: PagingKind; param: string; path: string; pageSize: string };
    integration: { integrationId: string; tool: string; rowsPath: string };
    file: { attachmentId: string; fileName: string; format: FileFormat; headerRow: 0 | 1; skipRows: number; sheet: string };
    /** A database source: the engine, the owner's saved connection (a PostgreSQL one), and what to read; never a query. */
    database: { engine: DatabaseEngine; connection: string; /** The host the connection points at, kept in the source so a move of the connection stops it. */ server: string; schema: string; relation: string; columns: string[]; timezone: string };
    /** Local only. Each remaining relation still needs its own mapping, test and explicit save. */
    pendingTables: Array<{ schema: string; relation: string }>;
    /** A push source: an example of what the other system sends, and the column that says which copy of a row is newer. */
    push: { sample: string; versionField: string };
    tableKey: string;
    fields: WizardField[];
    /** Columns of the inspection the raw table cannot hold under their name (shown, not dropped silently). */
    skipped: string[];
    key: string[];
    cursor: string;
    strategy: Strategy;
    /** Mark the rows a full load no longer sees as deleted. */
    reconcile: boolean;
    /** Minutes between scheduled loads ('' for none). */
    everyMinutes: string;
    /** How many minutes behind its source the table may be ('' for no goal). */
    freshnessMinutes: string;
}

export type Problem = 'url' | 'integration' | 'file' | 'database' | 'push_sample' | 'version' | 'freshness' | 'table_key' | 'fields' | 'key' | 'cursor' | 'paging' | 'schedule' | 'format' | 'personal_many' | 'nothing_loads';

/** At most this many columns can be marked personal (server: MAX_SUBJECT_FIELDS). */
export const MAX_PERSONAL = 20;

/**
 * The field types the wizard offers: the server's raw field types (RAW_FIELD_TYPES in
 * core/dataEngine/dataModel/warehouseWords.mts) a column of a source maps onto directly.
 */
export const WIZARD_FIELD_TYPES: readonly string[] = ['text', 'number', 'date', 'datetime', 'bool', 'json'];
/** Raw table and column keys start with a lowercase ASCII letter and fit in 63 bytes. */
function isWarehouseKey(key: string): boolean {
    if (typeof key !== 'string' || key.length === 0 || key.length > 63) return false;
    for (let i = 0; i < key.length; i++) {
        const c = key[i];
        if (c >= 'a' && c <= 'z') continue;
        if (i === 0 || (c !== '_' && (c < '0' || c > '9'))) return false;
    }
    return true;
}

const PARAM_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
/** The schedule's bounds (server: MIN_LOAD_MINUTES and MAX_LOAD_MINUTES). */
export const SCHEDULE_MINUTES = { min: 1, max: 7 * 24 * 60 } as const;
/** The longest freshness goal: a year in minutes (server: freshnessErrors). */
export const FRESHNESS_MAX_MINUTES = 525_600;
const FORMATS: Record<string, FileFormat> = { csv: 'csv', xlsx: 'xlsx', xls: 'xls', ods: 'ods', json: 'json' };

export function initialWizard(): WizardState {
    return {
        kind: 'rest', name: '',
        rest: { url: '', rowsPath: '', credentialProvider: '' },
        paging: { kind: '', param: '', path: '', pageSize: '' },
        integration: { integrationId: '', tool: '', rowsPath: '' },
        file: { attachmentId: '', fileName: '', format: 'csv', headerRow: 1, skipRows: 0, sheet: '' },
        database: { engine: 'postgres', connection: '', server: '', schema: '', relation: '', columns: [], timezone: '' },
        pendingTables: [],
        push: { sample: '', versionField: '' },
        tableKey: '', fields: [], skipped: [], key: [], cursor: '', strategy: 'full', reconcile: false, everyMinutes: '', freshnessMinutes: '',
    };
}

/** Origin-specific choices stay in their own form. Never carry a push version, schedule or
 * destructive reconciliation setting to another source. */
export function chooseSource(s: WizardState, kind: SourceKind): WizardState {
    if (s.kind === kind) return s;
    const { fields, skipped, key, cursor, tableKey, strategy, reconcile, everyMinutes, freshnessMinutes } = initialWizard();
    const name = s.kind === 'file' && s.name === fileLabel(s.file.fileName) ? '' : s.name;
    return {
        ...s, kind, name: name || (kind === 'file' ? fileLabel(s.file.fileName) : ''),
        fields, skipped, key, cursor, tableKey, strategy, reconcile, everyMinutes, freshnessMinutes, pendingTables: [],
    };
}

export const fileLabel = (name: string) => name.replace(/\.[^.]+$/, '');

/** A replacement that fails to upload must not allow Next to inspect the previous file. */
export function replaceFile(s: WizardState): WizardState {
    const name = s.name === fileLabel(s.file.fileName) ? '' : s.name;
    return {
        ...s, name, tableKey: '', key: [], cursor: '', fields: [], strategy: 'full', reconcile: false,
        file: { ...s.file, attachmentId: '', fileName: '', sheet: '' },
    };
}

/** A file's format by its name, or null for a file the source cannot read. */
export function fileFormatOf(name: string): FileFormat | null {
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
    return Object.hasOwn(FORMATS, ext) ? FORMATS[ext] : null;
}

const clean = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));

/** The placeholders a paged REST address declares: the page's (and the page size's). */
function pagingParams(s: WizardState): Array<{ key: string }> {
    if (s.kind !== 'rest' || !s.paging.kind || !s.paging.param.trim()) return [];
    return [{ key: s.paging.param.trim() }];
}

/** The connection block of the chosen kind, without empty values. */
export function connectionOf(s: WizardState): Record<string, unknown> {
    if (s.kind === 'rest') {
        const params = pagingParams(s);
        return clean({ ...s.rest, ...(params.length ? { params } : {}) });
    }
    if (s.kind === 'integration_tool') return clean({ ...s.integration });
    if (s.kind === 'push') return {};
    if (s.kind === 'database') {
        const { engine, connection, server, schema, relation, columns } = s.database;
        const named = connection && connection !== 'firebird' ? { connection, ...(server ? { server } : {}) } : {};
        const namespace = engine === 'postgres' && schema.trim() ? { schema: schema.trim() } : {};
        return clean({ engine, ...named, ...namespace, relation, columns });
    }
    const { sheet, ...file } = s.file;
    const bySheet = sheet.trim() ? (/^\d+$/.test(sheet.trim()) ? Number(sheet.trim()) : sheet.trim()) : undefined;
    return clean({ ...file, sheet: bySheet });
}

/** A table key from a name: lower case, underscores, ending in _raw. */
export function tableKeyOf(name: string): string {
    const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
    const key = /^[a-z]/.test(base) ? base : `src_${base}`.replace(/_+$/, '');
    return key.endsWith('_raw') ? key : `${key}_raw`;
}

/**
 * The fields the inspection proposes: every column, its type and format as read, the person columns
 * marked. A column the scan could not check (`unchecked`) starts marked, and the owner may unmark it.
 */
function fieldsFromColumns(columns: readonly InspectColumn[], unchecked: readonly string[] = []): WizardField[] {
    return columns.filter((c) => isWarehouseKey(c.key)).map((c) => ({
        key: c.key, type: WIZARD_FIELD_TYPES.includes(c.type) ? c.type : 'text', include: true,
        ...(c.personal ? { personal: c.personal, marked: true, found: !unchecked.includes(c.key) } : {}),
        ...(c.format ? { format: { ...c.format } } : {}), ...(c.formatAmbiguous ? { askFormat: true } : {}),
    }));
}

/** After an inspection: the fields, and the first key candidate among them as the key when none was chosen. */
export function withInspection(s: WizardState, columns: readonly InspectColumn[], keyCandidates: readonly string[][], unchecked: readonly string[] = []): WizardState {
    const fields = fieldsFromColumns(columns, unchecked);
    const keys = new Set(fields.map((f) => f.key));
    const has = (k: string) => keys.has(k);
    const keep = s.key.filter(has);
    const candidate = keyCandidates.find((c) => c.length > 0 && c.every(has)) ?? [];
    const key = keep.length ? keep : [...candidate];
    const skipped = columns.filter((c) => !has(c.key)).map((c) => c.key);
    return { ...s, fields, skipped, key, cursor: has(s.cursor) ? s.cursor : '', tableKey: s.tableKey || tableKeyOf(s.name || 'source') };
}

export function toggleKey(s: WizardState, key: string): WizardState {
    return { ...s, key: s.key.includes(key) ? s.key.filter((k) => k !== key) : [...s.key, key] };
}

/** The owner marks a column personal or not; a column the scan or its name found stays marked. */
export function togglePersonal(s: WizardState, key: string): WizardState {
    return { ...s, fields: s.fields.map((f) => (f.key === key && !f.found ? { ...f, marked: !f.marked } : f)) };
}

/** Change one column: its type, or how it writes dates and numbers. */
export function setField(s: WizardState, key: string, patch: Partial<Pick<WizardField, 'type' | 'format'>>): WizardState {
    return { ...s, fields: s.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)) };
}

/** A column that still needs the owner's choice: a date that fits day and month first, a number that fits both signs. */
export function needsFormat(f: WizardField): boolean {
    if (!f.include || !f.askFormat) return false;
    if (f.type === 'date' || f.type === 'datetime') return !f.format?.date;
    return f.type === 'number' ? !f.format?.decimal : false;
}

/** What the test load says against adding the source: rows were read, and none of them would load. */
export function trialProblems(trial: Pick<TrialResult, 'trial'> | null): Problem[] {
    return trial && trial.trial.read > 0 && trial.trial.rows === 0 ? ['nothing_loads'] : [];
}

export function toggleField(s: WizardState, key: string): WizardState {
    const fields = s.fields.map((f) => (f.key === key ? { ...f, include: !f.include } : f));
    const off = fields.find((f) => f.key === key && !f.include);
    return { ...s, fields, key: off ? s.key.filter((k) => k !== key) : s.key, cursor: off && s.cursor === key ? '' : s.cursor };
}

/**
 * What a step still needs before Next (the keys of its sentences). The identifying columns and the
 * change column are chosen on step 2, so that step asks for them; step 3 asks again, because
 * leaving out a column there can drop one.
 */
export function stepProblems(s: WizardState, step: WizardStep, minimum: number = SCHEDULE_MINUTES.min): Problem[] {
    if (step === 1) return connectionProblems(s);
    if (step === 2) return keyProblems(s);
    return step === 3 ? mappingProblems(s, minimum) : [];
}

function keyProblems(s: WizardState): Problem[] {
    const included = s.fields.filter((f) => f.include);
    const out: Problem[] = [];
    if (!s.key.length || s.key.some((k) => !included.some((f) => f.key === k))) out.push('key');
    if (s.strategy === 'incremental' && !included.some((f) => f.key === s.cursor)) out.push('cursor');
    return out;
}

function connectionProblems(s: WizardState): Problem[] {
    if (s.kind === 'rest') {
        const out: Problem[] = /^https:\/\//.test(s.rest.url.trim()) ? [] : ['url'];
        if (s.paging.kind && !PARAM_RE.test(s.paging.param.trim())) out.push('paging');
        return out;
    }
    if (s.kind === 'integration_tool') return s.integration.integrationId.trim() && s.integration.tool.trim() ? [] : ['integration'];
    return sourceProblems(s);
}

/** What a database source, a source that is sent rows and a file still need on the first step. */
function sourceProblems(s: WizardState): Problem[] {
    if (s.kind === 'database') return s.database.relation && s.database.columns.length && (s.database.engine === 'firebird' || s.database.connection) ? [] : ['database'];
    if (s.kind === 'push') return sampleEvent(s.push.sample) ? [] : ['push_sample'];
    return s.file.attachmentId ? [] : ['file'];
}

export function invalidInterval(value: string, minimum: number) {
    const minutes = Number(value);
    return value.trim() !== '' && !(Number.isInteger(minutes) && minutes >= minimum && minutes <= SCHEDULE_MINUTES.max);
}

/** The schedule (for a source that polls) and the freshness goal, when they are not whole minutes in range. */
function timingProblems(s: WizardState, minimum: number): Problem[] {
    const out: Problem[] = [];
    if (polls(s) && invalidInterval(s.everyMinutes, minimum)) out.push('schedule');
    const goal = Number(s.freshnessMinutes);
    if (s.freshnessMinutes !== '' && !(Number.isInteger(goal) && goal >= 1 && goal <= FRESHNESS_MAX_MINUTES)) out.push('freshness');
    return out;
}

function mappingProblems(s: WizardState, minimum: number): Problem[] {
    const out: Problem[] = [];
    const included = s.fields.filter((f) => f.include);
    if (!isWarehouseKey(s.tableKey)) out.push('table_key');
    if (!included.length) out.push('fields');
    out.push(...keyProblems(s));
    out.push(...timingProblems(s, minimum));
    if (s.kind === 'push' && !included.some((f) => f.key === s.push.versionField)) out.push('version');
    if (included.some(needsFormat)) out.push('format');
    if (included.filter((f) => f.marked).length > MAX_PERSONAL) out.push('personal_many');
    return out;
}

/** The formats of the kept columns, by key: a date's order on a date column, a decimal sign on a number column. */
function formatsOf(fields: readonly WizardField[]): Record<string, ValueFormat> {
    const out: Record<string, ValueFormat> = {};
    for (const f of fields) {
        if (!f.include || !f.format) continue;
        if ((f.type === 'date' || f.type === 'datetime') && f.format.date) out[f.key] = { date: f.format.date };
        if (f.type === 'number' && f.format.decimal) out[f.key] = { decimal: f.format.decimal };
    }
    return out;
}

/** What a cursor field holds, by its type: a time, a number, or text. */
function cursorKindOf(type: string | undefined): 'timestamp' | 'number' | 'text' {
    if (type === 'date' || type === 'datetime') return 'timestamp';
    return type === 'number' ? 'number' : 'text';
}

function pagingOf(s: WizardState): SourceLoad['paging'] | undefined {
    if (s.kind !== 'rest' || !s.paging.kind) return undefined;
    const size = Number(s.paging.pageSize);
    return {
        kind: s.paging.kind, param: s.paging.param.trim(),
        ...(s.paging.path.trim() ? { path: s.paging.path.trim() } : {}),
        ...(Number.isInteger(size) && size > 0 ? { pageSize: size } : {}),
    };
}

/** Does the source load by a schedule? Not an uploaded file, which never changes, and not a push source, which loads when it is sent rows. */
export const polls = (s: { kind: string }): boolean => s.kind !== 'file' && s.kind !== 'push';

/** The column a push source most likely compares copies of a row by: one named like a version or a change time, else the first number or time that is not the key. */
export function defaultVersionField(fields: readonly WizardField[], key: readonly string[]): string {
    const open = fields.filter((f) => !key.includes(f.key));
    const named = open.find((f) => /version|revision|seq|updated|modified|changed/.test(f.key));
    return (named ?? open.find((f) => f.type === 'number' || f.type === 'datetime' || f.type === 'date'))?.key ?? '';
}

/** What a version column holds, by its type: a number, a time, or text. */
function versionKindOf(type: string | undefined): VersionKind {
    if (type === 'date' || type === 'datetime') return 'timestamp';
    return type === 'number' ? 'number' : 'text';
}

/** The goal as the load block holds it, or nothing. */
function freshnessOf(s: WizardState): { freshness?: { targetMinutes: number } } {
    const goal = Number(s.freshnessMinutes);
    return Number.isInteger(goal) && goal > 0 && s.freshnessMinutes !== '' ? { freshness: { targetMinutes: goal } } : {};
}

/** The load block of a source that is sent rows: its key, the version column and the goal; no schedule, cursor or paging. */
function pushLoadOf(s: WizardState, freshness: { freshness?: { targetMinutes: number } }, formats: Record<string, ValueFormat>): SourceLoad {
    const version = s.fields.find((f) => f.key === s.push.versionField);
    return { strategy: 'push', key: [...s.key], version: { field: s.push.versionField, kind: versionKindOf(version?.type) }, ...freshness, ...(Object.keys(formats).length ? { formats } : {}) };
}

/** The load block: key, strategy, and the cursor, paging, deletes, schedule, version, goal and formats when set. */
function loadOf(s: WizardState): SourceLoad {
    const cursorType = s.fields.find((f) => f.key === s.cursor)?.type;
    const paging = pagingOf(s);
    const every = Number(s.everyMinutes);
    const formats = formatsOf(s.fields);
    const freshness = freshnessOf(s);
    if (s.kind === 'push') return pushLoadOf(s, freshness, formats);
    const zone = s.kind === 'database' && cursorKindOf(cursorType) === 'timestamp' && s.database.timezone.trim() ? { timezone: s.database.timezone.trim() } : {};
    return {
        strategy: s.strategy, key: [...s.key],
        ...(s.strategy === 'incremental' && s.cursor ? { cursor: { field: s.cursor, kind: cursorKindOf(cursorType), ...zone } } : {}),
        ...(paging ? { paging } : {}),
        ...(s.reconcile && s.strategy === 'full' ? { deletes: 'reconcile' as const } : {}),
        ...(polls(s) && s.everyMinutes !== '' && Number.isInteger(every) ? { schedule: { everyMinutes: every } } : {}),
        ...freshness,
        ...(Object.keys(formats).length ? { formats } : {}),
    };
}

/** The first event of what a person pasted as an example: an object, a list of them, or { events }; null when it is none. */
export function sampleEvent(text: string): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(text);
        const events = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as { events?: unknown }).events : undefined;
        const first = Array.isArray(parsed) ? parsed[0] : Array.isArray(events) ? events[0] : parsed;
        return first && typeof first === 'object' && !Array.isArray(first) && Object.keys(first).length ? first as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ID_LIKE = /(^|_)id$|^id(_|$)|^key$|number$|nr$/;

/** The columns an example event proposes, as an inspection would: the type its values suggest, and the id-like columns as key candidates. */
export function inspectionOfSample(text: string): { columns: InspectColumn[]; keyCandidates: string[][] } {
    const event = sampleEvent(text) ?? {};
    const columns = Object.entries(event).filter(([name]) => isWarehouseKey(name)).map(([name, value]): InspectColumn => {
        const type = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'bool' : value && typeof value === 'object' ? 'json' : typeof value === 'string' && ISO_TIME.test(value) ? 'datetime' : 'text';
        return { key: name, type, filled: 1, distinct: 1, keyCandidate: ID_LIKE.test(name), cursorCandidate: false };
    });
    const ids = columns.filter((c) => c.keyCandidate).map((c) => [c.key]);
    return { columns, keyCandidates: ids.length ? ids : columns.slice(0, 1).map((c) => [c.key]) };
}

/** The arguments of the server's plan: only the connection while inspecting, the whole source after. */
export function sourceArgs(s: WizardState, whole: boolean): SourceArgs {
    const base: SourceArgs = { kind: s.kind, connection: connectionOf(s), ...(s.name.trim() ? { name: s.name.trim() } : {}) };
    // An inspection of a paged address asks for its first page: the paging goes along.
    const paging = pagingOf(s);
    if (!whole) return paging ? { ...base, load: { strategy: 'full', key: [], paging } } : base;
    const fields = s.fields.filter((f) => f.include);
    // One answer to "is this personal data": every column marked personal is a subject field, so
    // "Erase a person" finds a person by it and the AI gets it as a profile.
    const subjectFields = fields.filter((f) => f.marked).map((f) => f.key);
    return {
        ...base,
        table: { key: s.tableKey, ...(s.name.trim() ? { name: s.name.trim() } : {}), fields: fields.map((f) => ({ key: f.key, type: f.type })), ...(subjectFields.length ? { subjectFields } : {}) },
        load: loadOf(s),
    };
}

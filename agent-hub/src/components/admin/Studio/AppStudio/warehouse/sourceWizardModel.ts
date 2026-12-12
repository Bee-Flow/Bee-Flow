// "Add a source", the pure part: the wizard's state, what each step still needs, and the
// arguments the server plans the source with (app_upsert_source's, so the wizard and the
// builder's tool make the same source from the same input).

import type { InspectColumn, SourceArgs, SourceLoad, TrialResult, ValueFormat } from '@/api/studioWarehouse';

export type SourceKind = 'rest' | 'integration_tool' | 'file';
export type Strategy = 'full' | 'incremental' | 'append';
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
}

export type Problem = 'url' | 'integration' | 'file' | 'table_key' | 'fields' | 'key' | 'cursor' | 'paging' | 'schedule' | 'format' | 'personal_many' | 'nothing_loads';

/** At most this many columns can be marked personal (server: MAX_SUBJECT_FIELDS). */
export const MAX_PERSONAL = 20;

/**
 * The field types the wizard offers: the server's raw field types (RAW_FIELD_TYPES in
 * core/dataEngine/dataModel/warehouseWords.mts) a column of a source maps onto directly.
 */
export const WIZARD_FIELD_TYPES: readonly string[] = ['text', 'number', 'date', 'datetime', 'bool', 'json'];
const KEY_RE = /^[a-z][a-z0-9_]{0,62}$/;
const PARAM_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
/** The schedule's bounds (server: MIN_LOAD_MINUTES and MAX_LOAD_MINUTES). */
export const SCHEDULE_MINUTES = { min: 5, max: 7 * 24 * 60 } as const;
const FORMATS: Record<string, FileFormat> = { csv: 'csv', xlsx: 'xlsx', xls: 'xls', ods: 'ods', json: 'json' };

export function initialWizard(): WizardState {
    return {
        kind: 'rest', name: '',
        rest: { url: '', rowsPath: '', credentialProvider: '' },
        paging: { kind: '', param: '', path: '', pageSize: '' },
        integration: { integrationId: '', tool: '', rowsPath: '' },
        file: { attachmentId: '', fileName: '', format: 'csv', headerRow: 1, skipRows: 0, sheet: '' },
        tableKey: '', fields: [], skipped: [], key: [], cursor: '', strategy: 'full', reconcile: false, everyMinutes: '',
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
    return columns.filter((c) => KEY_RE.test(c.key)).map((c) => ({
        key: c.key, type: WIZARD_FIELD_TYPES.includes(c.type) ? c.type : 'text', include: true,
        ...(c.personal ? { personal: c.personal, marked: true, found: !unchecked.includes(c.key) } : {}),
        ...(c.format ? { format: { ...c.format } } : {}), ...(c.formatAmbiguous ? { askFormat: true } : {}),
    }));
}

/** After an inspection: the fields, and the first key candidate among them as the key when none was chosen. */
export function withInspection(s: WizardState, columns: readonly InspectColumn[], keyCandidates: readonly string[][], unchecked: readonly string[] = []): WizardState {
    const fields = fieldsFromColumns(columns, unchecked);
    const has = (k: string) => fields.some((f) => f.key === k);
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
export function stepProblems(s: WizardState, step: WizardStep): Problem[] {
    if (step === 1) return connectionProblems(s);
    if (step === 2) return keyProblems(s);
    return step === 3 ? mappingProblems(s) : [];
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
    return s.file.attachmentId ? [] : ['file'];
}

function mappingProblems(s: WizardState): Problem[] {
    const out: Problem[] = [];
    const included = s.fields.filter((f) => f.include);
    if (!KEY_RE.test(s.tableKey)) out.push('table_key');
    if (!included.length) out.push('fields');
    out.push(...keyProblems(s));
    const every = Number(s.everyMinutes);
    if (s.kind !== 'file' && s.everyMinutes !== '' && !(Number.isInteger(every) && every >= SCHEDULE_MINUTES.min && every <= SCHEDULE_MINUTES.max)) out.push('schedule');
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

/** The load block: key, strategy, and the cursor, paging, deletes, schedule and formats when set. An uploaded file never changes: it has no schedule. */
function loadOf(s: WizardState): SourceLoad {
    const cursorType = s.fields.find((f) => f.key === s.cursor)?.type;
    const paging = pagingOf(s);
    const every = Number(s.everyMinutes);
    const formats = formatsOf(s.fields);
    return {
        strategy: s.strategy, key: [...s.key],
        ...(s.strategy === 'incremental' && s.cursor ? { cursor: { field: s.cursor, kind: cursorKindOf(cursorType) } } : {}),
        ...(paging ? { paging } : {}),
        ...(s.reconcile && s.strategy === 'full' ? { deletes: 'reconcile' as const } : {}),
        ...(s.kind !== 'file' && s.everyMinutes !== '' && Number.isInteger(every) ? { schedule: { everyMinutes: every } } : {}),
        ...(Object.keys(formats).length ? { formats } : {}),
    };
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

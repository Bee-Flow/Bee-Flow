/**
 * The pure rules of a FILE SOURCE (fileSource.mts reads the file): the shape of its `file` block,
 * the row number a load writes to `_bf_row`, and the tombstone test of `deletes: "tombstoneField"`.
 * They import nothing, so the validator (dataModel/connectorValidate.js) and the load
 * (loadRun.mts) ask them without reaching the stores.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The property of a source row that holds its position among the file's data rows. */
export const FILE_ROW_NUMBER = '_bf_row';
export const FILE_FORMATS: readonly string[] = Object.freeze(['csv', 'xlsx', 'xls', 'ods', 'json']);
const YES = new Set(['true', '1', 'yes', 'y', 'x', 'deleted']);

export type FileConfig = { attachmentId: string; format: string; sheet?: string | number; headerRow: number; skipRows: number };

/** The file block of a source, with its defaults; null when it has none. */
export function fileConfigOf(connector: Obj): FileConfig | null {
    const f = isObject(connector.file) ? connector.file : null;
    if (!f || typeof f.attachmentId !== 'string') return null;
    return {
        attachmentId: f.attachmentId, format: String(f.format ?? 'csv'),
        ...(typeof f.sheet === 'string' || typeof f.sheet === 'number' ? { sheet: f.sheet } : {}),
        headerRow: f.headerRow === 0 ? 0 : 1, skipRows: Number.isInteger(f.skipRows) ? Math.max(0, f.skipRows as number) : 0,
    };
}

const wholeIn = (v: unknown, min: number, max: number): boolean => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Per key of the file block: is its value right, and the sentence when it is not. */
const FILE_RULES: Readonly<Record<string, { ok: (v: unknown) => boolean; says: string }>> = Object.freeze({
    attachmentId: { ok: (v) => typeof v === 'string' && v.length > 0 && v.length <= 100, says: 'attachmentId must be the id of a file of this app' },
    format: { ok: (v) => v === undefined || FILE_FORMATS.includes(String(v)), says: `format must be one of ${FILE_FORMATS.join(', ')}` },
    headerRow: { ok: (v) => v === undefined || v === 0 || v === 1, says: 'headerRow is 1 (the first row names the columns) or 0 (it does not)' },
    skipRows: { ok: (v) => v === undefined || wholeIn(v, 0, 1000), says: 'skipRows must be a whole number from 0 to 1000' },
    sheet: { ok: (v) => v === undefined || typeof v === 'string' || wholeIn(v, 1, 1000), says: 'sheet is a sheet name or its position from 1' },
    fileName: { ok: (v) => v === undefined || (typeof v === 'string' && v.length > 0 && v.length <= 255), says: 'fileName is the name the file was uploaded with, at most 255 characters' },
});

/** The errors of a file source's block (connectorValidate.js asks for them). */
export function fileSourceErrors(connector: Obj, where: string): string[] {
    const f = connector.file;
    if (!isObject(f)) return [`${where} (file) needs file: { attachmentId, format, sheet?, headerRow, skipRows, fileName? }`];
    const out: string[] = [];
    const extra = Object.keys(f).filter((k) => !Object.hasOwn(FILE_RULES, k));
    if (extra.length) out.push(`${where}.file has unknown keys: ${extra.join(', ')}`);
    for (const [key, rule] of Object.entries(FILE_RULES)) if (!rule.ok(f[key])) out.push(`${where}.file.${rule.says}`);
    if (!isObject(connector.load)) out.push(`${where} is a file source: it needs a load block (a file only loads a raw table)`);
    return out;
}

/** The keys a file source has: it reads a file of the app and signs in nowhere. */
const FILE_CONNECTOR_KEYS: ReadonlySet<string> = new Set(['id', 'kind', 'name', 'file', 'load']);

/**
 * A whole `file` source: the checks every connector gets (name length, no inline secret, which
 * connectorValidate.js passes in as `secrets` so this file keeps importing nothing) and its file
 * block. It signs in nowhere, so it carries no `auth`, and no key of another kind of connector.
 */
export function fileConnectorErrors(connector: Obj, where: string, maxNameLen: number, secrets: (c: Obj, where: string, errors: string[]) => void): string[] {
    const out: string[] = [];
    if (typeof connector.name === 'string' && connector.name.length > maxNameLen) out.push(`${where}.name exceeds ${maxNameLen} chars`);
    secrets(connector, where, out);
    if (connector.auth !== undefined) out.push(`${where}.auth is not allowed: a file source reads a file of the app and signs in nowhere`);
    const extra = Object.keys(connector).filter((k) => k !== 'auth' && !FILE_CONNECTOR_KEYS.has(k));
    if (extra.length) out.push(`${where} (file) has keys a file source does not take: ${extra.join(', ')}`);
    return [...out, ...fileSourceErrors(connector, where)];
}

/** The test a load runs on each row: did the source mark it as deleted? Never, without a tombstone. */
export function tombstoneTest(load: Obj): (row: Obj) => boolean {
    const t = load.deletes === 'tombstoneField' && isObject(load.tombstone) ? load.tombstone : null;
    if (!t || typeof t.field !== 'string') return () => false;
    const field = t.field;
    const values = Array.isArray(t.values) ? new Set(t.values.map((v) => String(v).trim().toLowerCase())) : YES;
    return (row) => {
        const v = row[field];
        if (v === null || v === undefined || v === '' || v === false) return false;
        return values.has(String(v).trim().toLowerCase());
    };
}

type Row = Record<string, unknown>;
type Shape = { kind: 'list'; count: number; noun: string } | { kind: 'record'; fields: string[] }
    | { kind: 'file'; name: string | null } | { kind: 'none' | 'text' };

const MAX_TEXT = 80;
const MAX_WHERE = 120;
const MAX_FIELDS = 2;

/**
 * One line, trimmed, capped. Null for anything that is not a usable scalar.
 */
export function clip(value: unknown, max = MAX_TEXT): string | null {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
    if (typeof value !== 'string') return null;
    const s = value.replace(/\s+/g, ' ').trim();
    if (!s) return null;
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const LIST_KEYS = ['files', 'items', 'rows', 'results', 'records', 'entries', 'messages', 'emails', 'mails', 'events', 'cards', 'tasks', 'contacts', 'documents', 'list', 'data'];
const FIELD_KEYS = ['title', 'name', 'subject', 'filename', 'fileName', 'number', 'invoiceNumber', 'reference', 'total', 'amount', 'status'];
const FILE_NAME_KEYS = ['filename', 'fileName', 'name', 'basename'];
const FILE_HINT_KEYS = ['mimeType', 'mimetype', 'mime', 'size', 'path', 'fileId', 'url', 'downloadUrl', 'contentType'];
const WHERE_KEYS = ['path', 'folder', 'folderPath', 'dir', 'directory', 'targetFolder', 'destination'];

export const isPlainObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const isTruncated = (v: unknown) => isPlainObject(v) && v.__truncated__ === true;

function looksLikeFile(o: Row) {
    const name = FILE_NAME_KEYS.map(k => o[k]).find(v => typeof v === 'string' && v.trim());
    return !!name && FILE_HINT_KEYS.some(k => o[k] != null);
}

function fileNameOf(o: Row) {
    const name = FILE_NAME_KEYS.map(k => o[k]).find(v => typeof v === 'string' && v.trim());
    return clip(String(name).split('/').filter(Boolean).pop() || name);
}

/** What the items of a list are, in one plural English word. */
function nounForItems(items: unknown[], key?: string) {
    const sample = items.find(x => x != null);
    if (isPlainObject(sample)) {
        if (looksLikeFile(sample) || sample.type === 'file' || sample.type === 'folder') return 'files';
        if (sample.subject != null && (sample.from != null || sample.sender != null)) return 'emails';
    }
    if (key && /^[a-z][a-z_]*s$/i.test(key) && key !== 'results' && key !== 'data') return key.toLowerCase();
    return 'items';
}

/**
 * The shape of one step's recorded output, reduced to what a sentence can say.
 *   { kind: 'list', count, noun } | { kind: 'file', name } | { kind: 'record', fields }
 *   | { kind: 'text' } | { kind: 'none' }
 * Only counts, a file name and at most two short title-like values travel; a
 * free-text answer (an AI reply) is 'text' and its content never does.
 */
export function describeOutput(output: unknown): Shape {
    if (output == null || isTruncated(output)) return { kind: 'none' };
    if (typeof output === 'string') return output.trim() ? { kind: 'text' } : { kind: 'none' };
    if (Array.isArray(output)) return { kind: 'list', count: output.length, noun: nounForItems(output) };
    if (!isPlainObject(output)) return { kind: 'none' };
    if (output.disabled === true) return { kind: 'none' };

    if (looksLikeFile(output)) return { kind: 'file', name: fileNameOf(output) };
    if (isPlainObject(output.file) && looksLikeFile(output.file)) return { kind: 'file', name: fileNameOf(output.file) };

    return describeRecord(output);
}

// Most outputs have a named collection. Inspect only that field for wide rows.
// An unfamiliar single list is still unambiguous. Never guess between two.
function listIn(output: Row): [string, unknown[]] | null {
    for (const key of LIST_KEYS) {
        const items = output[key];
        if (Array.isArray(items)) return [key, items];
    }
    let single: [string, unknown[]] | null = null;
    for (const [key, items] of Object.entries(output)) {
        if (!Array.isArray(items)) continue;
        if (single) return null;
        single = [key, items];
    }
    return single;
}

function describeRecord(output: Row): Shape {
    const listEntry = listIn(output);
    if (listEntry) {
        const [key, items] = listEntry;
        const declared = [output.total, output.count].find((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= items.length);
        return { kind: 'list', count: declared ?? items.length, noun: nounForItems(items, key) };
    }

    const fields: string[] = [];
    for (const k of FIELD_KEYS) {
        if (fields.length >= MAX_FIELDS) break;
        const v = clip(output[k], 60);
        if (v && !fields.includes(v)) fields.push(v);
    }
    if (fields.length) return { kind: 'record', fields };
    return { kind: 'none' };
}

/** A folder or path the step worked in, read off its recorded input. */
export function whereOf(row?: { input?: unknown }): string | null {
    const input = row?.input;
    if (!isPlainObject(input)) return null;
    for (const k of WHERE_KEYS) {
        const v = input[k];
        if (typeof v === 'string' && v.trim()) return clip(v, MAX_WHERE);
        // A binding recorded before it resolved: { kind:'literal', value }.
        if (isPlainObject(v) && typeof v.value === 'string' && v.value.trim()) return clip(v.value, MAX_WHERE);
    }
    return null;
}

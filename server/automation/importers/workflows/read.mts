/** JSON exports and Power Automate packages. Never unpack to disk, read a
 * connection file or reflect a source path or JSON parse error to the caller. */
import { createRequire } from 'node:module';
import { normalisePath } from '../windmill/paths.mts';
import { isRow, obj } from './review.mts';
import type { Format, Row } from './review.mts';

const nodeRequire = createRequire(import.meta.url);
type Entry = { name: string; unsafeOriginalName?: string };
const { openZipGuarded, readEntryCapped, createByteBudget } = nodeRequire('../../../core/documents/zipGuard') as {
    openZipGuarded(buf: Buffer, limits: { maxEntries: number; maxTotalBytes: number }): Promise<{ entries: Entry[] }>;
    readEntryCapped(entry: Entry, opts: { maxBytes: number; budget: unknown }): Promise<Buffer>;
    createByteBudget(max: number): unknown;
};

const MiB = 1024 * 1024;
export const MAX_UPLOAD = 10 * MiB;
export const MAX_FLOWS = 20;
export const MAX_ITEMS = 200;
const MAX_FILE = 8 * MiB;
const MAX_TOTAL = 32 * MiB;

export class InputError extends Error {
    constructor() {
        super('Choose an n8n workflow JSON file or a Power Automate flow JSON or ZIP. Check the file size and number of flows.');
    }
}

function definition(name: string) {
    const parts = name.toLowerCase().split('/');
    const last = parts.at(-1);
    if (parts.at(-2) === 'workflows') return last?.endsWith('.json');
    return last === 'definition.json' && parts.at(-3) === 'flows' && parts.at(-4) === 'microsoft.flow';
}

async function powerFiles(buffer: Buffer): Promise<Buffer[]> {
    const zip = await openZipGuarded(buffer, { maxEntries: 1000, maxTotalBytes: MAX_TOTAL });
    const budget = createByteBudget(MAX_TOTAL);
    const result = [];
    for (const entry of zip.entries) {
        const path = normalisePath(entry.unsafeOriginalName ?? entry.name);
        if (!definition(path)) continue;
        if (result.length >= MAX_FLOWS) throw new InputError();
        result.push(await readEntryCapped(entry, { maxBytes: MAX_FILE, budget }));
    }
    return result;
}

function powerDefinition(value: unknown): Row {
    const root = obj(value);
    const doc = obj(obj(root.properties).definition ?? root.definition ?? root);
    if (!isRow(doc.triggers) || !isRow(doc.actions)) throw new InputError();
    return doc;
}

const parse = (buffer: Buffer): unknown => JSON.parse(buffer.toString('utf8').trimStart());

export async function readWorkflows(buffer: Buffer): Promise<{ kind: Format; flows: Row[] }> {
    try {
        if (buffer.length > MAX_UPLOAD) throw new InputError();
        if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
            const entries = await powerFiles(buffer);
            if (!entries.length) throw new InputError();
            return { kind: 'power_automate', flows: entries.map(entry => powerDefinition(parse(entry))) };
        }
        if (buffer.length > MAX_FILE) throw new InputError();
        const value = parse(buffer);
        const flows: unknown[] = Array.isArray(value) ? value : [value];
        if (!flows.length || flows.length > MAX_FLOWS) throw new InputError();
        if (flows.every((item): item is Row => isRow(item) && Array.isArray(item.nodes) && isRow(item.connections))) {
            return { kind: 'n8n', flows };
        }
        return { kind: 'power_automate', flows: flows.map(powerDefinition) };
    } catch { throw new InputError(); }
}

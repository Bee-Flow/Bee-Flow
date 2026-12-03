/**
 * A Word template filled in: a .docx with {{tags}} (stores/templateStore.js keeps the row, the file stays where it
 * was uploaded), rendered by docxtemplater, so the result keeps every bit of the file's own styling.
 *
 *   wordTemplateFields(parameters)   the template's tags as a form asks for them: a plain {{tag}} is one text field;
 *                                    {{#list}}…{{/list}} with tags inside is a list (a row per item, a column per
 *                                    inner tag); {{#flag}}…{{/flag}} without tags inside is a yes/no choice, and
 *                                    {{^flag}}…{{/flag}} is its "when not" side
 *   renderWordTemplate(template, values)   the filled file as bytes, and the name it is saved under
 *
 * The parameters are the template's tags in document order, each once (usecases/templateAi.js extractParameters), so
 * the grouping reads the opening and closing tags from that order. A value that is not given prints nothing.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** One tag as the store keeps it: a bare name, or a name with the explanation written after a colon. */
export type WordParameter = string | { name?: unknown; description?: unknown };

export interface WordTemplate {
    id: string;
    name?: string;
    fileName: string;
    storageKey: string;
    parameters?: WordParameter[];
    description?: string;
    instructions?: string;
    updatedAt?: string | null;
    createdAt?: string | null;
}

export interface WordColumn { key: string; help: string }
export type WordField =
    | { kind: 'text'; key: string; help: string }
    | { kind: 'list'; key: string; help: string; columns: WordColumn[] }
    | { kind: 'yesno'; key: string; help: string };

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function parameterOf(p: WordParameter): { name: string; help: string } {
    if (typeof p === 'string') return { name: p.trim(), help: '' };
    return { name: typeof p?.name === 'string' ? p.name.trim() : '', help: typeof p?.description === 'string' ? p.description.trim() : '' };
}

interface Frame { key: string; help: string; columns: WordColumn[]; inverted: boolean }
interface Reading { fields: WordField[]; seen: Set<string>; stack: Frame[] }

/** A section that ended: a list when it held tags, else a yes/no choice ("when not" is always one). */
function closeSection(r: Reading, frame: Frame): void {
    if (r.seen.has(frame.key)) return;
    r.seen.add(frame.key);
    r.fields.push(frame.columns.length && !frame.inverted
        ? { kind: 'list', key: frame.key, help: frame.help, columns: frame.columns }
        : { kind: 'yesno', key: frame.key, help: frame.help });
}

/** One tag read in document order. */
function readTag(r: Reading, name: string, help: string): void {
    const sign = name[0];
    const key = name.slice(1).trim();
    if ((sign === '#' || sign === '^') && key) {
        // The same section a second time ({{^flag}} after {{#flag}}…{{/flag}}): its closing tag was stored only
        // once, so it is not tracked again and the tags inside it read as top-level ones.
        if (!r.seen.has(key)) r.stack.push({ key, help, columns: [], inverted: sign === '^' });
        return;
    }
    if (sign === '/' && key) {
        const at = r.stack.map((f) => f.key).lastIndexOf(key);
        if (at >= 0) for (const frame of r.stack.splice(at).reverse()) closeSection(r, frame);
        return;
    }
    const open = r.stack[r.stack.length - 1];
    if (open) {
        if (!open.columns.some((c) => c.key === name)) open.columns.push({ key: name, help });
    } else if (!r.seen.has(name)) {
        r.seen.add(name);
        r.fields.push({ kind: 'text', key: name, help });
    }
}

/** The tags grouped into text fields, lists and yes/no choices, in the order the document has them. */
export function wordTemplateFields(parameters: readonly WordParameter[] | null | undefined): WordField[] {
    const r: Reading = { fields: [], seen: new Set<string>(), stack: [] };
    for (const raw of Array.isArray(parameters) ? parameters : []) {
        const { name, help } = parameterOf(raw);
        if (name) readTag(r, name, help);
    }
    for (const frame of r.stack.reverse()) closeSection(r, frame);
    return r.fields;
}

/**
 * The file behind a `local:` storage key (a template stored without object storage), and only if it lies under
 * data/templates: the key comes from the database, so a row edited to point elsewhere is refused rather than read.
 */
export function localTemplateFile(storageKey: string): string {
    const nodePath = nodeRequire('path') as typeof import('path');
    const { badRequest } = nodeRequire('../http/errors') as { badRequest: (code: string, message: string) => Error };
    const root = nodePath.resolve(import.meta.dirname, '..', '..', 'data', 'templates');
    const file = nodePath.resolve(String(storageKey).slice('local:'.length));
    if (!file.startsWith(root + nodePath.sep)) throw badRequest('invalid_storage_key', 'Template file is outside template storage');
    return file;
}

/** The template's .docx as it was uploaded (or as the assistant marked its fields). */
export async function readTemplateFile(template: Pick<WordTemplate, 'storageKey'>): Promise<Buffer> {
    if (template.storageKey.startsWith('local:')) {
        const fs = nodeRequire('fs') as typeof import('fs');
        // localTemplateFile refuses any path outside data/templates.
        return fs.promises.readFile(localTemplateFile(template.storageKey)); // nosemgrep: ajinabraham.njsscan.traversal.path_traversal.generic_path_traversal
    }
    const storageStore = nodeRequire('../../stores/storageStore') as { streamFile: (key: string) => Promise<{ stream: AsyncIterable<Buffer> }> };
    const { stream } = await storageStore.streamFile(template.storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

/** The bytes of `buffer` with `values` rendered into its tags. A tag the template does not close is a 422 naming it. */
export function fillWordFile(buffer: Buffer, values: Record<string, unknown>): Buffer {
    const Docxtemplater = nodeRequire('docxtemplater');
    const PizZip = nodeRequire('pizzip');
    const zip = new PizZip(buffer);
    // {{Name: explanation}} becomes {{Name}} in every part, so the tags match the values, which use names only.
    for (const part of Object.keys(zip.files).filter((f: string) => f.endsWith('.xml') || f.endsWith('.xml.rels'))) {
        const file = zip.files[part];
        if (file && !file.dir) zip.file(part, zip.file(part).asText().replace(/\{\{([^}:]+):[^}]*\}\}/g, '{{$1}}'));
    }
    let doc;
    try {
        doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, delimiters: { start: '{{', end: '}}' }, nullGetter: () => '' });
        doc.render(values);
    } catch (e) {
        const { HttpError } = nodeRequire('../http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
        const first = (e as { properties?: { errors?: Array<{ properties?: { explanation?: string } }> } }).properties?.errors?.[0]?.properties?.explanation;
        throw new HttpError(422, 'template_invalid', `This Word template cannot be filled in: ${first || (e as Error).message}`);
    }
    return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}

/** "Offer.docx" filled in is "Offer_filled.docx". */
export const filledFileName = (template: Pick<WordTemplate, 'fileName'>): string => String(template.fileName || 'template.docx').replace(/\.docx$/i, '') + '_filled.docx';

/** The template filled in with `values`: its bytes, the name to save them under and their type. */
export async function renderWordTemplate(template: WordTemplate, values: Record<string, unknown>): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    return { buffer: fillWordFile(await readTemplateFile(template), values), fileName: filledFileName(template), contentType: DOCX_TYPE };
}

export { DOCX_TYPE };

/**
 * The person's Word templates (a .docx with {{tags}}, stores/templateStore.js) in the chat's template tools, next to
 * the designed templates and the built-in ones (templateFillTools.mts), under the same tool names.
 *
 * A Word template is no document of the library: its id in the tools is `word:<id>`. template_fill_start answers
 * its fields (core/documents/wordTemplateFill.mts: text, lists, yes/no choices) and its instructions; the assistant
 * collects the values in the conversation, and template_fill_finish with templateId and values fills the file. The
 * result is a real .docx under the person's own storage prefix, handed back as a file card like any Office file the
 * chat builds, version 1 of a file of this conversation (builtFileGuard.mts registerFileOfFamily), so office_edit,
 * the file panel and its versions work on it at once.
 *
 * ACCESS. Word templates are behind the templates beta feature (as /api/templates is) and the ENABLE_TEMPLATES
 * switch: without them nothing is listed and a word: id is the same "not found" as an unknown one. The store reads
 * only the caller's own templates. Values still masked by the Privacy Shield are refused, never written into the file.
 */

import { settingValue } from '../config/serverSettings/current.mts';
import { createRequire } from 'node:module';
import { findMaskedToken } from '../core/privacy/maskedTokens.mts';
import { renderWordTemplate, wordTemplateFields, type WordTemplate } from '../core/documents/wordTemplateFill.mts';
import { registerFileOfFamily, type BuilderCtx } from './builtFileGuard.mts';
import { filesOfTurn } from '../core/documents/officeFileVersions.mts';

const nodeRequire = createRequire(import.meta.url);

export const WORD_PREFIX = 'word:';
export const isWordId = (id: string): boolean => id.startsWith(WORD_PREFIX);

const MAX_VALUES = 200;
const NOT_FOUND = 'Template not found. Call document_templates_list to see the templates this user can fill in.';

/** Where the Word templates come from and where a filled one is kept: injectable, so the tools are tested without storage. */
export interface WordSource {
    /** Whether this person may use Word templates at all. */
    allowed: (userId: string) => Promise<boolean>;
    list: (userId: string) => Promise<WordTemplate[]>;
    get: (id: string, userId: string) => Promise<WordTemplate | null>;
    render: (template: WordTemplate, values: Record<string, unknown>) => Promise<{ buffer: Buffer; fileName: string; contentType: string }>;
    /** Keeps the bytes under the person's own prefix; the storage proxy address, or why it could not. */
    keep: (userId: string, buffer: Buffer, fileName: string, contentType: string) => Promise<{ url: string } | { error: string }>;
}

type TemplateStore = { getTemplates: (userId: string, o?: { limit?: number }) => Promise<WordTemplate[]>; getTemplate: (id: string, userId: string) => Promise<WordTemplate | null> };
type Storage = { isAvailable: () => boolean; buildKey: (u: string, c: string, f: string) => string; uploadFile: (k: string, b: Buffer, t: string) => Promise<unknown>; buildProxyUrl: (k: string) => string };

export const realWordSource: WordSource = {
    allowed: async (userId) => {
        if (settingValue('ENABLE_TEMPLATES') === 'false') return false;
        const beta = nodeRequire('../core/entitlements/betaFeatures') as { userHasBetaFeature: (u: string, f: string) => Promise<boolean> };
        return beta.userHasBetaFeature(userId, 'templates');
    },
    list: (userId) => (nodeRequire('../stores/templateStore') as TemplateStore).getTemplates(userId, { limit: 50 }),
    get: (id, userId) => (nodeRequire('../stores/templateStore') as TemplateStore).getTemplate(id, userId),
    render: renderWordTemplate,
    keep: async (userId, buffer, fileName, contentType) => {
        const storage = nodeRequire('../stores/storageStore') as Storage;
        if (!storage.isAvailable()) return { error: 'File storage is not available on this server, so the filled-in Word file cannot be kept. The user can fill the template in under Documents → Templates and download it there.' };
        const { safeFileName } = nodeRequire('../core/http/contentDisposition') as { safeFileName: (n: string) => string };
        const stamp = `${Date.now()}_${nodeRequire('crypto').randomBytes(3).toString('hex')}`;
        const key = storage.buildKey(userId, 'documents', `${stamp}_${safeFileName(fileName)}`);
        await storage.uploadFile(key, buffer, contentType);
        return { url: storage.buildProxyUrl(key) };
    },
};

/** A Word template as document_templates_list names it. */
function listed(t: WordTemplate): Record<string, unknown> {
    const fields = wordTemplateFields(t.parameters);
    return { templateId: `${WORD_PREFIX}${t.id}`, name: t.name || t.fileName, docType: 'word', fieldCount: fields.length, requiredCount: 0, description: String(t.description || '').slice(0, 300) };
}

/** The person's Word templates whose name or description holds `query` (all of them without one). */
export async function listWordTemplates(source: WordSource, userId: string, query: string): Promise<Record<string, unknown>[]> {
    if (!(await source.allowed(userId))) return [];
    const q = query.trim().toLowerCase();
    const all = await source.list(userId);
    return all.filter((t) => !q || `${t.name || ''} ${t.description || ''}`.toLowerCase().includes(q)).map(listed);
}

const templateOf = async (source: WordSource, templateId: string, userId: string): Promise<WordTemplate | null> =>
    ((await source.allowed(userId)) ? source.get(templateId.slice(WORD_PREFIX.length), userId) : null);

/** template_fill_start for a Word template: its fields and instructions; nothing is made until finish. */
export async function startWordFill(source: WordSource, templateId: string, userId: string): Promise<Record<string, unknown>> {
    const template = await templateOf(source, templateId, userId);
    if (!template) return { error: NOT_FOUND };
    return {
        templateId, name: template.name || template.fileName, docType: 'word', output: 'docx', fields: wordTemplateFields(template.parameters),
        ...(template.instructions ? { instructions: String(template.instructions).slice(0, 4000) } : {}),
        message: 'A Word template: use every value the conversation already states and ask the user in the chat only for the ones still missing (a few at a time, never invent one), then call template_fill_finish with templateId and values: text as text, a list as an array of objects with its columns, yes/no as true or false. It fills the file in; no form is shown.',
    };
}

/**
 * A name no file of this conversation goes by yet: "Offer_filled.docx", else "Offer_filled (2).docx", and so on. Every
 * fill is a file of its own (a letter for another client), never a rebuild that takes an earlier fill's place under the
 * reply nor a new version of it; a correction goes through office_edit on the name.
 */
function freeName(base: string, ctx: BuilderCtx, userId: string): string {
    const taken = new Set<string>();
    for (const f of filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId)) {
        if (typeof f.name === 'string') taken.add(f.name.toLowerCase());
        if (typeof f.line === 'string') taken.add(f.line.toLowerCase());
    }
    if (!taken.has(base.toLowerCase())) return base;
    const stem = base.toLowerCase().endsWith('.docx') ? base.slice(0, -'.docx'.length) : base;
    for (let n = 2; ; n++) {
        const name = `${stem} (${n}).docx`;
        if (!taken.has(name.toLowerCase())) return name;
    }
}

/** template_fill_finish for a Word template: the filled .docx as a file card, version 1 of a file of this chat. */
export async function finishWordFill(source: WordSource, args: { templateId?: unknown; values?: unknown }, ctx: BuilderCtx, userId: string): Promise<Record<string, unknown>> {
    const templateId = String(args.templateId);
    const template = await templateOf(source, templateId, userId);
    if (!template) return { error: NOT_FOUND };
    const values = args.values;
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length > MAX_VALUES) {
        return { templateId, error: `Pass values as an object of at most ${MAX_VALUES} fields by key, e.g. { "klant": "Van Dijk" }.` };
    }
    const masked = findMaskedToken(values);
    if (masked) return { templateId, error: `A value is masked by the Privacy Shield (${masked}) and its real value is unknown in this conversation, so nothing was filled in. Ask the user for it.` };
    let made;
    try {
        made = await source.render(template, values as Record<string, unknown>);
    } catch (e) {
        const status = (e as { status?: number }).status;
        if (status && status < 500) return { templateId, error: (e as Error).message };
        throw e;
    }
    const fileName = freeName(made.fileName, ctx, userId);
    const kept = await source.keep(userId, made.buffer, fileName, made.contentType);
    if ('error' in kept) return { templateId, error: kept.error };
    const result = {
        templateId, success: true, filename: fileName, downloadUrl: kept.url, size: made.buffer.length,
        file: { kind: 'word', name: fileName, url: kept.url, mimeType: made.contentType, size: made.buffer.length, source: 'template_fill_finish' },
        message: `Word file "${fileName}" filled in from the template. A chat shows it as a card with Open and Download, so write no link there; change it later with office_edit on its name.`,
    };
    return registerFileOfFamily(result, 'docx', ctx);
}

/**
 * A Word or Excel file the chat built, also kept in the person's Documents: the card under the reply then has Open,
 * a preview in Bee Flow without a download, the way a deck has (./deckDocument.js keepDeckInLibrary).
 *
 *   - a Word file becomes a page with the file's own headings, lists and tables (./documentParser.parseAsPage);
 *   - a workbook becomes a spreadsheet with its formulas calculated (./sheetImport.js), for people who have
 *     spreadsheets at all (the module and the licence feature that the sheet routes ask for).
 *
 * Never fails the file: whatever goes wrong here, the download stays and the card simply has no Open.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface KeptFile { documentId: string; name: string; url: string }
interface Session { isAuthenticated?: boolean; user?: unknown }
export interface KeepInput { kind: string; userId: string; session?: Session | null; buffer: Buffer; filename: string; contentType: string; title?: string }

export interface KeepDeps {
    parseAsPage: (buffer: Buffer, mimeType: string, filename: string, limits: { maxBytes: number }) => Promise<{ html: string } | { problem: string }>;
    createDocument: (input: Record<string, unknown>) => Promise<{ id: string; name: string }>;
    maxHtmlBytes: number;
    importWorkbook: (input: { userId: string; buffer: Buffer; fileName: string; mimeType?: string }) => Promise<{ documentId: string; name: string }>;
    sheetsAvailable: (session: Session) => Promise<boolean>;
    warn: (message: string) => void;
}

/** Spreadsheets keep their cells in datatables: the same two gates as the sheet routes, as a yes or no. */
async function sheetsAvailable(session: Session): Promise<boolean> {
    const { isModuleActive } = nodeRequire('../../modules') as { isModuleActive: (id: string) => Promise<boolean> };
    if (!await isModuleActive('automation')) return false;
    const { featureAllowedForRequest } = nodeRequire('../../license/middleware') as { featureAllowedForRequest: (req: { session: Session }, feature: string) => Promise<{ allowed: boolean }> };
    return (await featureAllowedForRequest({ session }, 'automations')).allowed === true;
}

const realDeps = (): KeepDeps => {
    const store = nodeRequire('../../stores/documentStore') as { createDocument: KeepDeps['createDocument']; MAX_HTML_BYTES: number };
    return {
        parseAsPage: (nodeRequire('./documentParser') as { parseAsPage: KeepDeps['parseAsPage'] }).parseAsPage,
        createDocument: store.createDocument,
        maxHtmlBytes: store.MAX_HTML_BYTES,
        importWorkbook: (input) => (nodeRequire('./sheetImport') as { importWorkbook: KeepDeps['importWorkbook'] }).importWorkbook(input),
        sheetsAvailable,
        warn: (message) => (nodeRequire('../../telemetry/log') as { warn: (m: string) => void }).warn(message),
    };
};

const urlOf = (id: string): string => `/app/studio/documents/${id}`;

/** The file's name without its extension. */
function baseName(filename: string): string {
    const dot = filename.lastIndexOf('.');
    return (dot > 0 ? filename.slice(0, dot) : filename).trim();
}

async function keepWord(input: KeepInput, deps: KeepDeps): Promise<KeptFile | null> {
    const page = await deps.parseAsPage(input.buffer, input.contentType, input.filename, { maxBytes: deps.maxHtmlBytes });
    if (!('html' in page)) return null;
    const name = (input.title || baseName(input.filename) || 'Document').trim().slice(0, 200);
    const doc = await deps.createDocument({
        userId: input.userId, name, docType: 'page', kind: 'document', visibility: 'private', bodyHtml: page.html,
        settings: { generatedFrom: { source: 'create_word_document', at: new Date().toISOString() } },
    });
    return { documentId: doc.id, name: doc.name, url: urlOf(doc.id) };
}

async function keepWorkbook(input: KeepInput, deps: KeepDeps): Promise<KeptFile | null> {
    if (!input.session || !await deps.sheetsAvailable(input.session)) return null;
    const made = await deps.importWorkbook({ userId: input.userId, buffer: input.buffer, fileName: input.filename, mimeType: input.contentType });
    return { documentId: made.documentId, name: made.name, url: urlOf(made.documentId) };
}

/** Keep the built file in Documents. Answers the document, or null when it is not kept (and says why in the log). */
export async function keepOfficeFileInLibrary(input: KeepInput, over: Partial<KeepDeps> = {}): Promise<KeptFile | null> {
    const deps = { ...realDeps(), ...over };
    try {
        if (input.kind === 'word') return await keepWord(input, deps);
        if (input.kind === 'spreadsheet') return await keepWorkbook(input, deps);
        return null;
    } catch (e) {
        deps.warn(`[officeFileLibrary] the ${input.kind} file could not be kept in Documents: ${(e as Error)?.message}`);
        return null;
    }
}

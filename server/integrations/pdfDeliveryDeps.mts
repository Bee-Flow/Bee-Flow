/**
 * The real dependencies of document_download pdf (./documentPdfDelivery.mts): the Chromium render, the PDF readers,
 * the original's text, the person's language, the document store (settings, putting a revision back) and storage.
 *
 *   bodyText(html, toText)   the text of a document body as plain lines, cells and sections apart
 */
import { createRequire } from 'node:module';
import { withoutRepeatedLines } from '../core/documents/factsCheck.mts';
import { readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import { recogniseBasedOn } from './documentSourceGuess.mts';
import { designHeaderPresence, readSourcePages } from './pdfHeaderFacts.mts';
import { languageOfText } from './pdfDeliveryName.mts';
import type { BasedOn, PdfDeliveryDeps, PdfDeliveryStorage } from './pdfDeliveryTypes.mts';

const nodeRequire = createRequire(import.meta.url);

/** Closing tags after which the plain text needs a break, so table cells and sections do not run together. */
const CELL_ENDS = ['</td>', '</th>', '</dt>', '</dd>'];
const BLOCK_ENDS = ['</section>', '</header>', '</footer>', '</article>', '</address>', '</aside>', '</figcaption>', '</caption>', '</ul>', '</ol>'];

/** The text of a document body, as plain lines (plain string replacement, no regular expression). */
export function bodyText(html: string, toText: (h: string) => string): string {
    let out = html;
    for (const tag of CELL_ENDS) out = out.split(tag).join(` ${tag}`).split(tag.toUpperCase()).join(` ${tag.toUpperCase()}`);
    for (const tag of BLOCK_ENDS) out = out.split(tag).join(`${tag}<br>`).split(tag.toUpperCase()).join(`${tag.toUpperCase()}<br>`);
    return toText(out);
}

/** The text of a kept chat file: a PDF from its lines (a footer on every page once), anything else through the parser. */
async function readSourceText(basedOn: BasedOn, userId: string): Promise<string | null> {
    const storage = nodeRequire('../stores/storageStore.js') as OfficeStorage;
    const { officeEditLimits } = nodeRequire('../core/documents/ooxml/limits.mts') as { officeEditLimits(): { maxFileBytes: number } };
    const bytes = await readOwnFile(basedOn.storageKey, userId, storage, officeEditLimits().maxFileBytes);
    if (basedOn.name.toLowerCase().endsWith('.pdf') || basedOn.storageKey.toLowerCase().endsWith('.pdf')) {
        const { readPdf, cellText } = nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts');
        return withoutRepeatedLines((await readPdf(bytes)).map((page) => page.lines.map(cellText)));
    }
    const { parseDocument } = nodeRequire('../core/documents/documentParser.js') as { parseDocument(b: Buffer, mime: string, name: string): Promise<string> };
    const text = await parseDocument(bytes, 'application/octet-stream', basedOn.name);
    return text && !text.startsWith('[Document:') && !text.startsWith('[Presentation:') ? text : null;
}

export function defaultPdfDeliveryDeps(): PdfDeliveryDeps {
    const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt(name: string, fallback: number, o?: { min?: number }): number };
    return {
        render: async (doc, orgId, inspectPage) => {
            const { renderFilledDocument } = nodeRequire('../core/documents/renderFilledDocument.js') as {
                renderFilledDocument(a: Record<string, unknown>): Promise<{ buffer: Buffer; inspected?: unknown }>;
            };
            return renderFilledDocument({ document: doc, orgId, format: 'pdf', inspectPage });
        },
        pdfFacts: async (pdf) => {
            const { extractTextFromPDFWithStats } = nodeRequire('../core/documents/pdfExtractor.js') as {
                extractTextFromPDFWithStats(b: Buffer): Promise<{ numPages: number; pageCharCounts: number[] }>;
            };
            const stats = await extractTextFromPDFWithStats(pdf);
            return stats.numPages > 0 ? { pages: stats.numPages, pageChars: stats.pageCharCounts } : null;
        },
        recognise: (docText, ctx) => recogniseBasedOn(docText, ctx, { readText: (file, userId) => readSourceText({ name: file.name, storageKey: file.storageKey }, userId) }),
        saveSettings: (doc, settings, userId) => (nodeRequire('../stores/documentStore.js') as { updateDocument(id: string, actor: string, u: Record<string, unknown>): Promise<unknown> })
            .updateDocument(doc.id, userId, { settings, source: 'ai' }),
        restore: async (doc, versionId, userId) => {
            const store = nodeRequire('../stores/documentStore.js') as { restoreVersion(id: string, actor: string, ref: string, o: { expectedVersionId?: string }): Promise<{ current?: unknown } | null> };
            const done = await store.restoreVersion(doc.id, userId, versionId, typeof doc.versionId === 'string' ? { expectedVersionId: doc.versionId } : {});
            return !!done?.current;
        },
        pages: async (pdf) => (nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts')).readPdf(pdf),
        sourcePages: readSourcePages,
        language: async (userId, text) => {
            const user = await (nodeRequire('../stores/userStore.js') as { getUser(id: string): Promise<{ preferredLocale?: string | null } | null> }).getUser(userId).catch(() => null);
            return user?.preferredLocale ? user.preferredLocale.slice(0, 2).toLowerCase() : languageOfText(text);
        },
        headerPresence: designHeaderPresence,
        sourceText: readSourceText,
        documentText: (doc) => bodyText(String(doc.bodyHtml || ''), (nodeRequire('../utils/htmlSanitizer.js') as { htmlToPlainText(h: string): string }).htmlToPlainText),
        fingerprint: (doc) => (nodeRequire('../core/documents/chatFileVersion.mts') as typeof import('../core/documents/chatFileVersion.mts')).documentFingerprint(doc),
        fileName: (raw, fallback) => (nodeRequire('../core/documents/renderFilledDocument.js') as { documentFileName(r: unknown, f: string, e: string): string }).documentFileName(raw, fallback, 'pdf'),
        storage: nodeRequire('../stores/storageStore.js') as PdfDeliveryStorage,
        writeVersion: async (input) => (await import('../core/documents/fileVersionWriter.mts')).writeFileVersion(input, nodeRequire('../stores/storageStore.js') as OfficeStorage),
        limits: () => ({
            maxRenders: envInt('DOCUMENT_REVIEW_MAX_RENDERS', 3, { min: 0 }),
            maxFactChars: envInt('DOCUMENT_FACTS_CHECK_MAX_CHARS', 200_000, { min: 1 }),
            maxVersions: (nodeRequire('../core/documents/ooxml/limits.mts') as typeof import('../core/documents/ooxml/limits.mts')).officeEditLimits().maxVersions,
        }),
        stamp: () => `${Date.now()}_${(nodeRequire('node:crypto') as typeof import('node:crypto')).randomBytes(3).toString('hex')}`,
    };
}
